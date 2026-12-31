// pdf.js is loaded from its "legacy" build, which is transpiled and
// polyfilled for older browsers. The modern build relies on very recent
// JavaScript (e.g. Map.prototype.getOrInsertComputed) and renders blank
// pages on browsers that are only a few months old.
// The worker and the assets below are copied from the installed package by
// scripts/copy-pdfjs-assets.mjs, so their versions always match.

import { assetUrl } from "./assetUrl";

type PdfJs = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfJs> | null = null;

export function getPdfjs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs").then(mod => {
    const lib = mod as unknown as PdfJs;
    lib.GlobalWorkerOptions.workerSrc = assetUrl("/pdf.worker.min.mjs");
    return lib;
  });
  return pdfjsPromise;
}

/** Options every getDocument() call should pass so all PDFs render faithfully. */
export const PDFJS_DOCUMENT_OPTIONS = {
  // Glyphs for PDFs that use the 14 base fonts without embedding them
  standardFontDataUrl: assetUrl("/pdfjs/standard_fonts/"),
  // Character maps for CJK and other CID-keyed fonts
  cMapUrl: assetUrl("/pdfjs/cmaps/"),
  cMapPacked: true,
  // WebAssembly decoders for JPEG 2000 / JBIG2 images
  wasmUrl: assetUrl("/pdfjs/wasm/"),
} as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PdfWorker = any;
let workerPromise: Promise<PdfWorker> | null = null;

/**
 * One pdf.js worker shared by every document, started once. Starting it
 * means downloading and parsing ~1.3 MB of script, so the upload page starts
 * it early (see warmUpPdfjs) instead of the editor waiting for it.
 */
export function getPdfWorker(): Promise<PdfWorker> {
  workerPromise ??= getPdfjs().then(async lib => {
    const worker = new lib.PDFWorker();
    await worker.promise;
    return worker;
  });
  workerPromise.catch(() => { workerPromise = null; });
  return workerPromise;
}

/** Opens a PDF with pdf.js on the shared worker. Destroying the document leaves the worker running. */
export async function openPdfjsDocument(data: Uint8Array) {
  const [lib, worker] = await Promise.all([getPdfjs(), getPdfWorker()]);
  return lib.getDocument({ ...PDFJS_DOCUMENT_OPTIONS, data, worker }).promise;
}

/** Loads pdf.js and boots its worker ahead of time; failures are retried on real use. */
export function warmUpPdfjs(): void {
  getPdfWorker().catch(() => undefined);
}
