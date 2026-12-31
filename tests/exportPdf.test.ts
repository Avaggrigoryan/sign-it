import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument, degrees } from "pdf-lib";
import { buildPdf, ExportError } from "../src/lib/exportPdf";
import { FONT_FILES, type FontKey } from "../src/lib/fonts";
import type { PageRef, SignPayload, TextPlacement } from "../src/lib/types";

const loadFont = async (key: FontKey) =>
  new Uint8Array(readFileSync(path.join(__dirname, "../../public/fonts", FONT_FILES[key])));

// 1×1 transparent PNG
const PNG = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

async function makePdf(pages: number, withForm = false): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([600, 800]);
  if (withForm) {
    const form = doc.getForm();
    form.createTextField("name").addToPage(doc.getPage(0), { x: 50, y: 700, width: 200, height: 20 });
    form.createCheckBox("agree").addToPage(doc.getPage(0), { x: 50, y: 650, width: 15, height: 15 });
    const notes = form.createTextField("notes");
    notes.enableMultiline();
    notes.addToPage(doc.getPage(0), { x: 50, y: 500, width: 300, height: 90 });
  }
  return doc.save();
}

const text: TextPlacement = {
  kind: "text", id: "t", page: 1, xPct: 0.1, yPct: 0.1, widthPct: 0.3, heightPct: 0.03,
  text: "Հայաստան ✓", fontSizePct: 0.015, color: "#000000", bold: true, underline: true,
};

const base: SignPayload = { placements: [], texts: [], simulateScan: false };

test("draws text, whiteout and signatures onto the original document", async () => {
  const out = await buildPdf({
    sources: [await makePdf(2)],
    signaturePngs: [PNG],
    loadFont,
    payload: {
      ...base,
      texts: [text, { ...text, id: "serif", font: "serif", page: 2 }],
      rects: [{ kind: "rect", id: "r", page: 1, xPct: 0.5, yPct: 0.5, widthPct: 0.2, heightPct: 0.1, color: "#ffffff" }],
      placements: [{ id: "s", page: 2, xPct: 0.1, yPct: 0.5, widthPct: 0.2, heightPct: 0.1, sigIndex: 0 }],
    },
  });
  const doc = await PDFDocument.load(out);
  assert.equal(doc.getPageCount(), 2);
});

test("reorders, rotates and merges pages from several PDFs", async () => {
  const pages: PageRef[] = [
    { id: "b", doc: 1, index: 0, rotation: 90 },
    { id: "a2", doc: 0, index: 1, rotation: 0 },
    { id: "a1", doc: 0, index: 0, rotation: 180 },
  ];
  const second = await PDFDocument.create();
  second.addPage([300, 300]).setRotation(degrees(90));
  const out = await buildPdf({
    sources: [await makePdf(2), await second.save()],
    signaturePngs: [],
    loadFont,
    payload: { ...base, pages, texts: [{ ...text, page: 1 }] },
  });
  const doc = await PDFDocument.load(out);
  assert.equal(doc.getPageCount(), 3);
  assert.deepEqual(doc.getPages().map(p => p.getRotation().angle), [180, 0, 180]);
  assert.deepEqual(doc.getPages().map(p => p.getSize().width), [300, 600, 600]);
});

test("fills form fields and keeps them editable unless flattened", async () => {
  const src = await makePdf(1, true);
  const values = { name: "Աննա Petrosyan", agree: true };

  const editable = await PDFDocument.load(await buildPdf({
    sources: [src], signaturePngs: [], loadFont, payload: { ...base, formValues: values },
  }));
  assert.equal(editable.getForm().getTextField("name").getText(), "Աննա Petrosyan");
  assert.equal(editable.getForm().getCheckBox("agree").isChecked(), true);

  const flat = await PDFDocument.load(await buildPdf({
    sources: [src], signaturePngs: [], loadFont, payload: { ...base, formValues: values, flattenForm: true },
  }));
  assert.equal(flat.getForm().getFields().length, 0);
});

test("rearranged documents always get their form flattened", async () => {
  const out = await PDFDocument.load(await buildPdf({
    sources: [await makePdf(1, true)], signaturePngs: [], loadFont,
    payload: { ...base, formValues: { name: "x" }, pages: [{ id: "a", doc: 0, index: 0, rotation: 90 }] },
  }));
  assert.equal(out.getForm().getFields().length, 0);
  assert.equal(out.getPage(0).getRotation().angle, 90);
});

test("rejects page lists that point at missing pages, and empty exports", async () => {
  const src = await makePdf(1);
  await assert.rejects(
    buildPdf({ sources: [src], signaturePngs: [], loadFont, payload: { ...base, pages: [{ id: "x", doc: 0, index: 3, rotation: 0 }] } }),
    ExportError,
  );
  await assert.rejects(buildPdf({ sources: [src], signaturePngs: [], loadFont, payload: base }), /Add at least one/);
});

test("multi-line fields with an auto or oversized font get a readable size", async () => {
  const out = await PDFDocument.load(await buildPdf({
    sources: [await makePdf(1, true)], signaturePngs: [], loadFont,
    payload: { ...base, formValues: { notes: "one\ntwo" } },
  }));
  const da = out.getForm().getTextField("notes").acroField.getDefaultAppearance() ?? "";
  assert.match(da, / 12 Tf/);
});
