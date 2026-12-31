//! Opens password-protected PDFs so the rest of Sign It (pdf.js for display,
//! pdf-lib for export) can work on them. Everything runs on the device.
//!
//! Many PDFs are encrypted with an empty "user" password and an "owner"
//! password that only restricts printing or editing; those open without
//! asking. PDFs that need a password to open are decrypted with the password
//! the person types. The output is the same document, unencrypted.

use lopdf::{Document, LoadOptions};

#[derive(Debug, PartialEq, Eq)]
pub enum DecryptError {
    /// The file isn't encrypted; use it as it is.
    NotEncrypted,
    /// A password is needed to open it, or the one given is wrong.
    Password,
    /// The file couldn't be read or uses an unsupported security handler.
    Unreadable,
}

impl DecryptError {
    pub fn code(&self) -> u32 {
        match self {
            DecryptError::NotEncrypted => 1,
            DecryptError::Password => 2,
            DecryptError::Unreadable => 3,
        }
    }
}

/// Returns the document decrypted with `password` ("" for owner-only protection).
pub fn decrypt_pdf(bytes: &[u8], password: &str) -> Result<Vec<u8>, DecryptError> {
    let mut doc = match Document::load_mem_with_options(bytes, LoadOptions::with_password(password)) {
        Ok(doc) => doc,
        Err(err) => return Err(classify(&err)),
    };
    if doc.is_encrypted() {
        // The reader leaves the document encrypted when it couldn't decrypt it.
        if let Err(err) = doc.decrypt(password) {
            return Err(classify(&err));
        }
    } else if !doc.was_encrypted() {
        return Err(DecryptError::NotEncrypted);
    }
    doc.trailer.remove(b"Encrypt");
    let mut out = Vec::with_capacity(bytes.len() + bytes.len() / 4);
    doc.save_to(&mut out).map_err(|_| DecryptError::Unreadable)?;
    Ok(out)
}

fn classify(err: &lopdf::Error) -> DecryptError {
    let text = format!("{err:?}").to_ascii_lowercase();
    if text.contains("password") {
        DecryptError::Password
    } else if text.contains("notencrypted") {
        DecryptError::NotEncrypted
    } else {
        DecryptError::Unreadable
    }
}

// ── WebAssembly interface ────────────────────────────────────────────────
// Plain exports (no wasm-bindgen): JS copies bytes in with `alloc`, calls
// `decrypt`, then reads the result from `result_ptr` / `result_len`.

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    use std::cell::RefCell;

    thread_local! {
        static RESULT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    /// Keeps the message of a panic (the module traps right after) so JS can
    /// log it via `result_ptr` / `result_len`.
    fn install_panic_hook() {
        std::panic::set_hook(Box::new(|info| {
            let msg = info.to_string().into_bytes();
            let _ = RESULT.try_with(|r| r.try_borrow_mut().map(|mut r| *r = msg));
        }));
    }

    #[link(wasm_import_module = "env")]
    extern "C" {
        /// Fills `len` bytes at `ptr` with crypto.getRandomValues.
        fn fill_random(ptr: *mut u8, len: usize);
    }

    /// Randomness for getrandom (lopdf pads password hashes with random bytes).
    ///
    /// # Safety
    /// `dest` must address `len` writable bytes.
    #[no_mangle]
    unsafe extern "Rust" fn __getrandom_v03_custom(dest: *mut u8, len: usize) -> Result<(), getrandom::Error> {
        fill_random(dest, len);
        Ok(())
    }

    #[no_mangle]
    pub extern "C" fn alloc(len: usize) -> *mut u8 {
        let mut buf = Vec::<u8>::with_capacity(len.max(1));
        let ptr = buf.as_mut_ptr();
        std::mem::forget(buf);
        ptr
    }

    /// # Safety
    /// `ptr` must come from `alloc(len)` and not be freed twice.
    #[no_mangle]
    pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }

    /// Returns 0 on success (the PDF is in the result buffer), otherwise a
    /// `DecryptError` code.
    ///
    /// # Safety
    /// Both pointers must address `len` readable bytes in this module's memory.
    #[no_mangle]
    pub unsafe extern "C" fn decrypt(pdf: *const u8, pdf_len: usize, pwd: *const u8, pwd_len: usize) -> u32 {
        install_panic_hook();
        let bytes = std::slice::from_raw_parts(pdf, pdf_len);
        let password = std::str::from_utf8(std::slice::from_raw_parts(pwd, pwd_len)).unwrap_or("");
        match decrypt_pdf(bytes, password) {
            Ok(out) => {
                RESULT.with(|r| *r.borrow_mut() = out);
                0
            }
            Err(e) => e.code(),
        }
    }

    #[no_mangle]
    pub extern "C" fn result_ptr() -> *const u8 {
        RESULT.with(|r| r.borrow().as_ptr())
    }

    #[no_mangle]
    pub extern "C" fn result_len() -> usize {
        RESULT.with(|r| r.borrow().len())
    }

    #[no_mangle]
    pub extern "C" fn result_free() {
        RESULT.with(|r| *r.borrow_mut() = Vec::new());
    }
}
