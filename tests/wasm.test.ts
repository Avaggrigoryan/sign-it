import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { instantiatePixels, jsKernels, type PixelKernels } from "../src/lib/pixels";
import { instantiateDecryptor, looksEncrypted, type Decryptor } from "../src/lib/pdfDecrypt";

const root = path.join(__dirname, "../..");
const wasm = (name: string) => readFileSync(path.join(root, "public/wasm", `${name}.wasm`));
const fixture = (name: string) => new Uint8Array(readFileSync(path.join(root, "rust/sign-pdf/tests/fixtures", `${name}.pdf`)));

/** Deterministic pseudo-random pixels. */
function noise(n: number, seed = 1): Uint8ClampedArray {
  const d = new Uint8ClampedArray(n * 4);
  let s = seed;
  for (let i = 0; i < d.length; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    d[i] = s >>> 24;
  }
  return d;
}

function maxDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

let rust: PixelKernels;
let decrypt: Decryptor;
test.before(async () => {
  rust = await instantiatePixels(wasm("sign_pixels"));
  decrypt = await instantiateDecryptor(wasm("sign_pdf"));
});

test("the Rust scan tone matches the JavaScript one", () => {
  const a = noise(50_000), b = a.slice();
  jsKernels.scanTone(a, 0.95, 0.98);
  rust.scanTone(b, 0.95, 0.98);
  assert.equal(rust.engine, "wasm");
  assert.ok(maxDiff(a, b) <= 1, `differs by ${maxDiff(a, b)}`);
});

test("the Rust background removal matches the JavaScript one", () => {
  const a = noise(50_000, 7), b = a.slice();
  jsKernels.whiteToTransparent(a, 225, 160);
  rust.whiteToTransparent(b, 225, 160);
  assert.ok(maxDiff(a, b) <= 1, `differs by ${maxDiff(a, b)}`);
});

test("the Rust ink bounds match the JavaScript ones", () => {
  const w = 300, h = 120;
  const d = new Uint8ClampedArray(w * h * 4);
  assert.equal(rust.alphaBounds(d, w, h, 8), null);
  for (const [x, y] of [[40, 30], [250, 31], [120, 99], [41, 64]]) d[(y * w + x) * 4 + 3] = 200;
  assert.deepEqual(rust.alphaBounds(d, w, h, 8), { minX: 40, minY: 30, maxX: 250, maxY: 99 });
  assert.deepEqual(rust.alphaBounds(d, w, h, 8), jsKernels.alphaBounds(d, w, h, 8));
  const random = noise(w * h, 3);
  assert.deepEqual(rust.alphaBounds(random, w, h, 250), jsKernels.alphaBounds(random, w, h, 250));
});

test("large images survive memory growth", () => {
  // 3000×3000 RGBA is 36 MB, far more than the module starts with.
  const a = noise(3000 * 3000, 11), b = a.slice();
  rust.scanTone(a, 0.95, 0.98);
  jsKernels.scanTone(b, 0.95, 0.98);
  assert.ok(maxDiff(a, b) <= 1);
});

test("timing: Rust vs JavaScript", () => {
  // Reported, not asserted: timings vary between machines.
  const bench = (label: string, px: Uint8ClampedArray, run: (k: PixelKernels, d: Uint8ClampedArray) => void) => {
    const time = (k: PixelKernels) => {
      const d = px.slice();
      run(k, d); // warm up
      const t = performance.now();
      for (let i = 0; i < 5; i++) {
        d.set(px);
        run(k, d);
      }
      return (performance.now() - t) / 5;
    };
    const js = time(jsKernels), wasmMs = time(rust);
    console.log(`  ${label}: JavaScript ${js.toFixed(1)} ms, Rust/WebAssembly ${wasmMs.toFixed(1)} ms (${(js / wasmMs).toFixed(1)}×)`);
  };
  // About what scan simulation produces per page (A4 at scale 2.2).
  bench("scan tone, 2.4 MP page", noise(1310 * 1853, 5), (k, d) => k.scanTone(d, 0.95, 0.98));
  // A phone photo of a signature, capped at 2400 px.
  bench("background removal, 2.4 MP photo", noise(2400 * 1000, 6), (k, d) => k.whiteToTransparent(d, 225, 160));
  // The drawing pad (1200×600) with a small signature in the middle.
  const pad = new Uint8ClampedArray(1200 * 600 * 4);
  for (let y = 250; y < 330; y++) for (let x = 400; x < 760; x += 3) pad[(y * 1200 + x) * 4 + 3] = 255;
  bench("ink bounds, drawing pad", pad, (k, d) => { k.alphaBounds(d, 1200, 600, 8); });
});

// ── Decryption ───────────────────────────────────────────────────────────

async function assertOpens(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes); // throws on encrypted input
  assert.equal(doc.getPageCount(), 1);
  assert.equal(doc.getTitle(), "Secret title");
}

test("PDFs that only restrict editing open without a password", async () => {
  for (const name of ["rc4-40", "owner-rc4", "owner-aes128", "owner-aes256"]) {
    const input = fixture(name);
    assert.ok(looksEncrypted(input), name);
    await assert.rejects(PDFDocument.load(input), `${name} is unreadable to pdf-lib as it is`);
    const result = decrypt(input, "");
    assert.equal(result.status, "ok", name);
    if (result.status === "ok") await assertOpens(result.bytes);
  }
});

test("PDFs that need a password ask for it", async () => {
  assert.deepEqual(decrypt(fixture("user-aes256"), ""), { status: "password" });
  assert.deepEqual(decrypt(fixture("user-aes256"), "nope"), { status: "password" });
  const result = decrypt(fixture("user-aes256"), "pässwörd");
  assert.equal(result.status, "ok");
  if (result.status === "ok") await assertOpens(result.bytes);
});

test("plain and broken files are reported as such", () => {
  assert.equal(looksEncrypted(fixture("plain")), false);
  assert.deepEqual(decrypt(fixture("plain"), ""), { status: "not-encrypted" });
  assert.deepEqual(decrypt(new TextEncoder().encode("%PDF-1.7 /Encrypt nonsense"), ""), { status: "unreadable" });
});
