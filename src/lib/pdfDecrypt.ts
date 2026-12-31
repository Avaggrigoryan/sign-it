import { assetUrl } from "./assetUrl";

/**
 * Opening password-protected PDFs, on the device.
 *
 * pdf-lib (used to build the export) can't read encrypted PDFs, so they are
 * decrypted once, when opened, by the Rust crate in rust/sign-pdf compiled
 * to WebAssembly (public/wasm/sign_pdf.wasm, downloaded only when needed).
 * Files that only restrict printing or editing open without a password;
 * files that need one to open ask for it.
 */

export type DecryptResult =
  | { status: "ok"; bytes: Uint8Array }
  | { status: "not-encrypted" }
  | { status: "password" }
  | { status: "unreadable" };

const STATUS: Record<number, DecryptResult["status"]> = { 1: "not-encrypted", 2: "password", 3: "unreadable" };

type PdfExports = {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
  decrypt(pdf: number, pdfLen: number, pwd: number, pwdLen: number): number;
  result_ptr(): number;
  result_len(): number;
  result_free(): void;
};

export type Decryptor = (pdf: Uint8Array, password: string) => DecryptResult;

/**
 * Instantiates sign_pdf. Its one import supplies random bytes (lopdf pads
 * password hashes with them) from crypto.getRandomValues.
 */
export async function instantiateDecryptor(bytes: BufferSource): Promise<Decryptor> {
  let memory: WebAssembly.Memory | null = null;
  const imports = {
    env: {
      fill_random(ptr: number, len: number) {
        if (memory && len > 0) crypto.getRandomValues(new Uint8Array(memory.buffer, ptr, len));
      },
    },
  };
  const { instance } = await WebAssembly.instantiate(bytes, imports);
  memory = (instance.exports as unknown as PdfExports).memory;
  return wasmDecryptor(instance);
}

/** Wraps an instantiated sign_pdf module. */
export function wasmDecryptor(instance: WebAssembly.Instance): Decryptor {
  const x = instance.exports as unknown as PdfExports;
  return (pdf, password) => {
    const pwd = new TextEncoder().encode(password);
    const pdfPtr = x.alloc(pdf.length);
    const pwdPtr = x.alloc(pwd.length);
    try {
      new Uint8Array(x.memory.buffer, pdfPtr, pdf.length).set(pdf);
      new Uint8Array(x.memory.buffer, pwdPtr, pwd.length).set(pwd);
      const code = x.decrypt(pdfPtr, pdf.length, pwdPtr, pwd.length);
      if (code !== 0) return { status: STATUS[code] ?? "unreadable" } as DecryptResult;
      // On success the result buffer holds the decrypted PDF.
      const bytes = new Uint8Array(x.memory.buffer, x.result_ptr(), x.result_len()).slice();
      x.result_free();
      return { status: "ok", bytes };
    } catch (err) {
      // A trap (a panic or running out of memory) leaves the instance
      // unusable; the panic message, if any, is in the result buffer.
      let message = "";
      try { message = new TextDecoder().decode(new Uint8Array(x.memory.buffer, x.result_ptr(), x.result_len())); } catch { /* ignore */ }
      console.error("[decrypt]", err, message);
      instancePromise = null;
      return { status: "unreadable" };
    } finally {
      try { x.dealloc(pdfPtr, pdf.length); x.dealloc(pwdPtr, pwd.length); } catch { /* instance gone */ }
    }
  };
}

const ENCRYPT = new TextEncoder().encode("/Encrypt");

/**
 * Cheap check for an /Encrypt entry. The trailer (or cross-reference stream
 * dictionary) holding it is never compressed, so it shows up as plain bytes.
 * A false positive only costs a decrypt attempt that reports "not-encrypted".
 */
export function looksEncrypted(pdf: Uint8Array): boolean {
  outer: for (let i = pdf.length - ENCRYPT.length; i >= 0; i--) {
    for (let j = 0; j < ENCRYPT.length; j++) {
      if (pdf[i + j] !== ENCRYPT[j]) continue outer;
    }
    return true;
  }
  return false;
}

let instancePromise: Promise<Decryptor> | null = null;

function getDecryptor(): Promise<Decryptor> {
  instancePromise ??= (async () => {
    const res = await fetch(assetUrl("/wasm/sign_pdf.wasm"));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return instantiateDecryptor(await res.arrayBuffer());
  })();
  instancePromise.catch(() => { instancePromise = null; });
  return instancePromise;
}

/** Decrypts `pdf` in the browser; "not-encrypted" means use it as it is. */
export async function decryptPdf(pdf: Uint8Array, password: string): Promise<DecryptResult> {
  if (!looksEncrypted(pdf)) return { status: "not-encrypted" };
  try {
    return (await getDecryptor())(pdf, password);
  } catch (err) {
    console.error("[decrypt] could not load the decryption module", err);
    return { status: "unreadable" };
  }
}
