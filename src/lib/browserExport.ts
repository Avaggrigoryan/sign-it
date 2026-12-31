"use client";

import { PDFDocument } from "pdf-lib";
import { assetUrl } from "@/lib/assetUrl";
import { buildPdf, ExportError } from "@/lib/exportPdf";
import { FONT_FILES, type FontKey } from "@/lib/fonts";
import { openPdfjsDocument } from "@/lib/pdfjs";
import { getPixelKernels } from "@/lib/pixels";
import type { SignPayload } from "@/lib/types";

/**
 * Everything here runs in the browser: the PDF, signatures and text never
 * leave the user's device.
 */

export const MAX_SCAN_PAGES = 100;
const MAX_SIGNATURE_SIDE = 3000;

const fontBytes = new Map<FontKey, Promise<Uint8Array>>();

export function loadFont(key: FontKey): Promise<Uint8Array> {
  let entry = fontBytes.get(key);
  if (!entry) {
    entry = fetch(assetUrl(`/fonts/${FONT_FILES[key]}`)).then(async res => {
      if (!res.ok) throw new Error(`Font ${key} failed to load (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    });
    entry.catch(() => fontBytes.delete(key));
    fontBytes.set(key, entry);
  }
  return entry;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error("Canvas encoding failed"))), type, quality),
  );
}

/**
 * Decodes a PNG/JPEG signature (respecting EXIF orientation), caps its size
 * and re-encodes it as PNG with transparency preserved.
 */
export async function imageToPng(blob: Blob): Promise<Uint8Array> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    throw new ExportError("A signature image could not be read. Please use a PNG or JPEG.");
  }
  const scale = Math.min(1, MAX_SIGNATURE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const png = await canvasToBlob(canvas, "image/png");
  return new Uint8Array(await png.arrayBuffer());
}

/**
 * Makes the PDF look physically scanned: each page is rasterised, turned by
 * a random ±0.1–0.3° (cream fills the exposed corners), slightly darkened
 * and desaturated, then JPEG-encoded, whose artefacts mimic scanner output.
 */
export async function simulateScan(pdfBytes: Uint8Array, onProgress?: (page: number, total: number) => void): Promise<Uint8Array> {
  const src = await openPdfjsDocument(pdfBytes.slice());
  try {
    if (src.numPages > MAX_SCAN_PAGES) {
      throw new ExportError(`Scan simulation is limited to ${MAX_SCAN_PAGES} pages.`);
    }
    const out = await PDFDocument.create();
    const kernels = await getPixelKernels();
    const scale = src.numPages > 10 ? 1.8 : 2.2;

    for (let n = 1; n <= src.numPages; n++) {
      onProgress?.(n, src.numPages);
      const page = await src.getPage(n);
      const viewport = page.getViewport({ scale });

      const flat = document.createElement("canvas");
      flat.width = Math.round(viewport.width);
      flat.height = Math.round(viewport.height);
      const fctx = flat.getContext("2d")!;
      fctx.fillStyle = "#ffffff";
      fctx.fillRect(0, 0, flat.width, flat.height);
      await page.render({ canvas: flat, canvasContext: fctx, viewport }).promise;

      const sign = Math.random() > 0.5 ? 1 : -1;
      const angle = (sign * (0.1 + Math.random() * 0.2) * Math.PI) / 180;
      const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
      const scanned = document.createElement("canvas");
      scanned.width = Math.ceil(flat.width * cos + flat.height * sin);
      scanned.height = Math.ceil(flat.width * sin + flat.height * cos);
      const sctx = scanned.getContext("2d")!;
      sctx.fillStyle = "rgb(246, 243, 235)";
      sctx.fillRect(0, 0, scanned.width, scanned.height);
      sctx.translate(scanned.width / 2, scanned.height / 2);
      sctx.rotate(angle);
      sctx.drawImage(flat, -flat.width / 2, -flat.height / 2);

      // Brightness ×0.98, saturation ×0.95 (done by hand: ctx.filter isn't
      // universal), in Rust/WebAssembly when available.
      const img = sctx.getImageData(0, 0, scanned.width, scanned.height);
      kernels.scanTone(img.data, 0.95, 0.98);
      sctx.putImageData(img, 0, 0);

      const jpeg = new Uint8Array(await (await canvasToBlob(scanned, "image/jpeg", 0.92)).arrayBuffer());
      const embedded = await out.embedJpg(jpeg);
      const w = scanned.width / scale, h = scanned.height / scale;
      out.addPage([w, h]).drawImage(embedded, { x: 0, y: 0, width: w, height: h });

      page.cleanup();
      flat.width = flat.height = scanned.width = scanned.height = 0;
      // Let the browser breathe (and repaint the progress text) between pages.
      await new Promise(r => setTimeout(r, 0));
    }
    return await out.save();
  } finally {
    await src.loadingTask.destroy();
  }
}

export type ExportProgress = { stage: "building" } | { stage: "scanning"; page: number; total: number };

export async function exportPdf({
  sources,
  signatures,
  payload,
  onProgress,
}: {
  sources: Blob[];
  signatures: Blob[];
  payload: SignPayload;
  onProgress?: (p: ExportProgress) => void;
}): Promise<Uint8Array> {
  onProgress?.({ stage: "building" });
  const [sourceBytes, signaturePngs] = await Promise.all([
    Promise.all(sources.map(async s => new Uint8Array(await s.arrayBuffer()))),
    Promise.all(signatures.map(imageToPng)),
  ]);
  const built = await buildPdf({ sources: sourceBytes, signaturePngs, payload, loadFont });
  if (!payload.simulateScan) return built;
  return simulateScan(built, (page, total) => onProgress?.({ stage: "scanning", page, total }));
}

export function downloadPdf(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
