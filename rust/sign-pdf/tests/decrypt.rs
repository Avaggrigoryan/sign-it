use lopdf::Document;
use sign_pdf::{decrypt_pdf, DecryptError};

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/tests/fixtures/{name}.pdf", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

/// The decrypted file must be a plain PDF whose page text and metadata read back.
fn assert_readable(out: &[u8]) {
    let doc = Document::load_mem(out).expect("decrypted PDF loads");
    assert!(!doc.is_encrypted());
    assert!(doc.trailer.get(b"Encrypt").is_err());
    let page = *doc.get_pages().get(&1).unwrap();
    let content = doc.get_page_content(page);
    assert!(String::from_utf8_lossy(&content).contains("Hello secret"), "page text survives");
    let info = doc.trailer.get(b"Info").and_then(|o| o.as_reference()).and_then(|id| doc.get_dictionary(id)).unwrap();
    assert_eq!(info.get(b"Title").unwrap().as_str().unwrap(), b"Secret title");
}

#[test]
fn opens_owner_password_only_files_without_asking() {
    for name in ["rc4-40", "owner-rc4", "owner-aes128", "owner-aes256"] {
        let out = decrypt_pdf(&fixture(name), "").unwrap_or_else(|e| panic!("{name}: {e:?}"));
        assert_readable(&out);
    }
}

#[test]
fn needs_the_user_password_when_one_is_set() {
    assert_eq!(decrypt_pdf(&fixture("user-rc4"), ""), Err(DecryptError::Password));
    assert_eq!(decrypt_pdf(&fixture("user-rc4"), "wrong"), Err(DecryptError::Password));
    assert_readable(&decrypt_pdf(&fixture("user-rc4"), "hunter2").unwrap());

    assert_eq!(decrypt_pdf(&fixture("user-aes256"), ""), Err(DecryptError::Password));
    assert_readable(&decrypt_pdf(&fixture("user-aes256"), "pässwörd").unwrap());
}

#[test]
fn the_owner_password_also_opens_it() {
    assert_readable(&decrypt_pdf(&fixture("user-rc4"), "owner-secret").unwrap());
}

#[test]
fn leaves_plain_files_alone() {
    assert_eq!(decrypt_pdf(&fixture("plain"), ""), Err(DecryptError::NotEncrypted));
}

#[test]
fn rejects_garbage() {
    assert_eq!(decrypt_pdf(b"not a pdf at all", ""), Err(DecryptError::Unreadable));
}
