// Copies pdf.js runtime assets into public/ so the browser can load them:
// the worker (must match the installed pdfjs-dist version exactly), the
// standard fonts, character maps and WebAssembly image decoders.
// Runs on postinstall, predev and prebuild; the output is gitignored.
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = dirname(require.resolve("pdfjs-dist/package.json"));
const pub = join(process.cwd(), "public");

mkdirSync(join(pub, "pdfjs"), { recursive: true });
cpSync(join(root, "legacy/build/pdf.worker.min.mjs"), join(pub, "pdf.worker.min.mjs"));
for (const dir of ["standard_fonts", "cmaps", "wasm"]) {
  cpSync(join(root, dir), join(pub, "pdfjs", dir), { recursive: true });
}
console.log("Copied pdf.js assets to public/");
