import {
  BlendMode,
  LineCapStyle,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  degrees,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  placementToPdfRect,
  shapeToPdf,
  textPlacementToPdfLines,
  toPdfPageIndex,
  validateSignPayload,
  type FontMetrics,
} from "./pdfPlacement";
import { fontKeyFor, type FontKey } from "./fonts";
import { isIdentityPageOrder } from "./pageModel";
import { HIGHLIGHT_OPACITY } from "./shapes";
import type { FormValue, PageRef, ShapePlacement, SignPayload } from "@/lib/types";

export type LoadFont = (key: FontKey) => Promise<Uint8Array>;

export type ExportInput = {
  /** Source PDFs; index 0 is the main document */
  sources: Uint8Array[];
  /** Signature images, already normalised to PNG, indexed by sigIndex */
  signaturePngs: Uint8Array[];
  payload: SignPayload;
  loadFont: LoadFont;
};

export class ExportError extends Error {}

function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 0xff) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255);
}

function fontMetrics(bytes: Uint8Array): FontMetrics {
  const font = fontkit.create(bytes);
  const upm = font.unitsPerEm;
  return {
    ascent: font.ascent / upm,
    descent: font.descent / upm,
    underlinePosition: font.underlinePosition / upm,
    underlineThickness: font.underlineThickness / upm,
  };
}

async function loadSource(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes);
  } catch {
    throw new ExportError("Failed to read the PDF. It may be corrupted or password protected.");
  }
}

/** Writes form values into the document's own fields; unknown fields are skipped. */
function fillForm(doc: PDFDocument, values: Record<string, FormValue>): string[] {
  const form = doc.getForm();
  const changed: string[] = [];
  for (const [name, value] of Object.entries(values)) {
    let field;
    try { field = form.getField(name); } catch { continue; }
    try {
      if (field instanceof PDFTextField) {
        field.setText(typeof value === "string" ? value : "");
        if (field.isMultiline()) capMultilineFontSize(field);
      } else if (field instanceof PDFCheckBox) {
        if (value === true || (typeof value === "string" && value !== "" && value !== "Off")) field.check();
        else field.uncheck();
      } else if (field instanceof PDFRadioGroup) {
        if (typeof value === "string" && value !== "" && value !== "Off") {
          // Viewers report a radio button by its appearance state name (often
          // "0", "1", …), which pdf-lib maps to option names via /Opt.
          const options = field.getOptions();
          const onValues = field.acroField.getOnValues().map(v => v.decodeText());
          const i = onValues.indexOf(value);
          field.select(options.includes(value) ? value : i >= 0 && options[i] !== undefined ? options[i] : value);
        } else {
          field.clear();
        }
      } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
        if (typeof value === "string" && value !== "") field.select(value);
        else field.clear();
      } else {
        continue;
      }
      changed.push(name);
    } catch (err) {
      console.warn(`[export] could not fill form field "${name}"`, err);
    }
  }
  return changed;
}

/**
 * Multi-line fields set to "auto" size (0) or to a size close to the field's
 * height would otherwise render one giant line; use a readable size instead.
 */
function capMultilineFontSize(field: PDFTextField) {
  const match = /(\d+(?:\.\d+)?)\s+Tf/.exec(field.acroField.getDefaultAppearance() ?? "");
  const size = match ? Number(match[1]) : 0;
  const height = field.acroField.getWidgets()[0]?.getRectangle().height ?? 0;
  if (height > 0 && (size === 0 || size > height / 3)) {
    field.setFontSize(Math.max(6, Math.min(12, height / 3)));
  }
}

function flattenForm(doc: PDFDocument) {
  try {
    doc.getForm().flatten();
  } catch (err) {
    console.warn("[export] could not flatten form", err);
  }
}

function drawShape(page: PDFPage, shape: ShapePlacement) {
  const geometry = shapeToPdf(shape, page.getSize(), page.getRotation().angle);
  const color = hexToRgb(shape.color);
  switch (geometry.type) {
    case "highlight":
      page.drawRectangle({ ...geometry.box, color, opacity: HIGHLIGHT_OPACITY, blendMode: BlendMode.Multiply, borderWidth: 0 });
      return;
    case "rect":
      page.drawRectangle({ ...geometry.box, borderColor: color, borderWidth: geometry.stroke });
      return;
    case "ellipse": {
      const { x, y, width, height } = geometry.box;
      page.drawEllipse({
        x: x + width / 2, y: y + height / 2, xScale: width / 2, yScale: height / 2,
        borderColor: color, borderWidth: geometry.stroke,
      });
      return;
    }
    case "lines":
      for (const s of geometry.segments) {
        page.drawLine({
          start: { x: s.x1, y: s.y1 }, end: { x: s.x2, y: s.y2 },
          thickness: geometry.stroke, color, lineCap: LineCapStyle.Round,
        });
      }
  }
}

/**
 * Produces the final PDF: fills form fields, applies page order/rotation,
 * and draws whiteout boxes, highlights, images (signatures, initials,
 * pictures), text and finally outlines, lines and arrows, in that order, so
 * that everything can be written over whiteout and arrows point over text.
 */
export async function buildPdf({ sources, signaturePngs, payload: rawPayload, loadFont }: ExportInput): Promise<Uint8Array> {
  if (sources.length === 0) throw new ExportError("No PDF to export.");
  const docs = await Promise.all(sources.map(loadSource));
  const main = docs[0];
  const mainPageCount = main.getPageCount();

  const pageRefs: PageRef[] = rawPayload.pages ??
    Array.from({ length: mainPageCount }, (_, i) => ({ id: `p${i}`, doc: 0, index: i, rotation: 0 as const }));
  for (const ref of pageRefs) {
    if (!docs[ref.doc] || ref.index < 0 || ref.index >= docs[ref.doc].getPageCount()) {
      throw new ExportError("The page list refers to a page that doesn't exist.");
    }
  }

  const validation = validateSignPayload(JSON.stringify(rawPayload), pageRefs.length, signaturePngs.length);
  if (!validation.ok) throw new ExportError(validation.message);
  const payload = validation.payload;

  // ── Form fields ─────────────────────────────────────────────────────────
  const formValues = payload.formValues ?? {};
  const changedFields = Object.keys(formValues).length > 0 ? fillForm(main, formValues) : [];
  const identity = isIdentityPageOrder(pageRefs, mainPageCount);
  // Copying pages into a new document loses the interactive form, so a
  // rearranged document always gets its form flattened into the pages.
  const flatten = payload.flattenForm === true || !identity;

  main.registerFontkit(fontkit);
  const fontCache = new Map<FontKey, Promise<{ font: PDFFont; metrics: FontMetrics }>>();
  const getFont = (key: FontKey, doc: PDFDocument, subset: boolean) => {
    let entry = fontCache.get(key);
    if (!entry) {
      entry = loadFont(key).then(async bytes => ({
        font: await doc.embedFont(bytes, { subset }),
        metrics: fontMetrics(bytes),
      }));
      fontCache.set(key, entry);
    }
    return entry;
  };

  if (changedFields.length > 0) {
    // Regenerate field appearances with a Unicode font so non-Latin input
    // (e.g. Armenian) renders. Keep the full font when fields stay editable.
    const { font } = await getFont("sans-regular", main, flatten);
    try {
      main.getForm().updateFieldAppearances(font);
    } catch (err) {
      console.warn("[export] could not update form appearances", err);
    }
  }
  if (flatten) {
    for (const doc of docs) flattenForm(doc);
  }

  // ── Page order ──────────────────────────────────────────────────────────
  let out: PDFDocument;
  let pages: PDFPage[];
  if (identity) {
    out = main;
    pages = main.getPages();
  } else {
    out = await PDFDocument.create();
    out.registerFontkit(fontkit);
    fontCache.clear(); // fonts must be embedded into the output document
    pages = [];
    for (const ref of pageRefs) {
      const [copied] = await out.copyPages(docs[ref.doc], [ref.index]);
      const base = docs[ref.doc].getPage(ref.index).getRotation().angle;
      copied.setRotation(degrees((((base + ref.rotation) % 360) + 360) % 360));
      pages.push(out.addPage(copied));
    }
  }

  const pageOf = (page: number) => {
    const index = toPdfPageIndex(page, pages.length);
    return index === null ? null : pages[index];
  };

  // ── Whiteout ────────────────────────────────────────────────────────────
  for (const r of payload.rects ?? []) {
    const page = pageOf(r.page);
    if (!page) continue;
    const rect = placementToPdfRect(r, page.getSize(), page.getRotation().angle);
    page.drawRectangle({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      rotate: rect.rotate ? degrees(rect.rotate) : undefined,
      color: hexToRgb(r.color),
      borderWidth: 0,
    });
  }

  // ── Highlights ──────────────────────────────────────────────────────────
  const shapes = payload.shapes ?? [];
  for (const shape of shapes.filter(s => s.shape === "highlight")) {
    const page = pageOf(shape.page);
    if (page) drawShape(page, shape);
  }

  // ── Signatures ──────────────────────────────────────────────────────────
  const images: (PDFImage | undefined)[] = [];
  const imageFor = async (i: number) => {
    if (!images[i]) {
      try {
        images[i] = await out.embedPng(signaturePngs[i]);
      } catch {
        throw new ExportError("A signature image could not be read. Please re-add it.");
      }
    }
    return images[i]!;
  };
  for (const p of payload.placements) {
    const page = pageOf(p.page);
    if (!page || !signaturePngs[p.sigIndex]) continue;
    const rect = placementToPdfRect(p, page.getSize(), page.getRotation().angle);
    page.drawImage(await imageFor(p.sigIndex), {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      rotate: rect.rotate ? degrees(rect.rotate) : undefined,
    });
  }

  // ── Text ────────────────────────────────────────────────────────────────
  for (const t of payload.texts) {
    const page = pageOf(t.page);
    if (!page) continue;
    let loaded;
    try {
      loaded = await getFont(fontKeyFor(t), out, true);
    } catch (err) {
      console.error("[export] font", err);
      throw new ExportError("Failed to load the font for text boxes.");
    }
    const { font, metrics } = loaded;
    const layout = textPlacementToPdfLines(
      t, page.getSize(), page.getRotation().angle, metrics,
      (text, size) => font.widthOfTextAtSize(text, size),
    );
    const color = hexToRgb(t.color);
    for (const line of layout.lines) {
      if (line.text.length === 0) continue;
      page.drawText(line.text, {
        x: line.x,
        y: line.y,
        size: layout.fontSize,
        font,
        color,
        rotate: layout.rotate ? degrees(layout.rotate) : undefined,
      });
      if (line.underline) {
        page.drawLine({
          start: { x: line.underline.x1, y: line.underline.y1 },
          end: { x: line.underline.x2, y: line.underline.y2 },
          thickness: line.underline.thickness,
          color,
        });
      }
    }
  }

  // ── Outlines, lines and arrows ──────────────────────────────────────────
  for (const shape of shapes.filter(s => s.shape !== "highlight")) {
    const page = pageOf(shape.page);
    if (page) drawShape(page, shape);
  }

  return out.save();
}
