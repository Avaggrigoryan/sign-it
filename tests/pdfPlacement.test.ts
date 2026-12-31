import assert from "node:assert/strict";
import test from "node:test";
import {
  resizeFreePlacement,
  clampPlacementToPage,
  clampTextToPage,
  normalizeText,
  placementToPdfRect,
  resizePlacement,
  textPlacementToPdfLines,
  toPdfPageIndex,
  validateSignPayload,
} from "../src/lib/pdfPlacement";
import type { SignaturePlacement, TextPlacement } from "../src/lib/types";

const basePlacement: SignaturePlacement = {
  id: "sig-1",
  page: 2,
  xPct: 0.25,
  yPct: 0.20,
  widthPct: 0.25,
  heightPct: 0.10,
  sigIndex: 0,
};

test("converts 1-indexed UI pages to 0-indexed PDF pages", () => {
  assert.equal(toPdfPageIndex(1, 3), 0);
  assert.equal(toPdfPageIndex(2, 3), 1);
  assert.equal(toPdfPageIndex(3, 3), 2);
  assert.equal(toPdfPageIndex(0, 3), null);
  assert.equal(toPdfPageIndex(4, 3), null);
});

test("maps top-left browser percentages to bottom-left PDF points without rounding", () => {
  const rect = placementToPdfRect(basePlacement, { width: 612, height: 792 });

  assert.deepEqual(rect, {
    x: 153,
    y: 554.4,
    width: 153,
    height: 79.2,
    rotate: 0,
  });
});

test("resizes in rendered pixels and preserves the signature aspect ratio", () => {
  const resized = resizePlacement({
    placement: {
      ...basePlacement,
      xPct: 0.10,
      yPct: 0.10,
      widthPct: 0.25,
      heightPct: 0.20,
    },
    corner: "se",
    deltaXPct: 0.20,
    deltaYPct: 0,
    pageSizePx: { width: 1000, height: 500 },
    imageAspectRatio: 4,
    minSizePx: 20,
  });

  const pixelWidth = resized.widthPct * 1000;
  const pixelHeight = resized.heightPct * 500;
  assert.equal(pixelWidth / pixelHeight, 4);
});

test("resizing from north-west keeps the opposite corner fixed", () => {
  const resized = resizePlacement({
    placement: basePlacement,
    corner: "nw",
    deltaXPct: -0.10,
    deltaYPct: 0,
    pageSizePx: { width: 800, height: 1000 },
    imageAspectRatio: 2,
    minSizePx: 20,
  });

  assert.equal(resized.xPct + resized.widthPct, basePlacement.xPct + basePlacement.widthPct);
  assert.equal(resized.yPct + resized.heightPct, basePlacement.yPct + basePlacement.heightPct);
});

test("clamps placements to finite page-relative coordinates", () => {
  assert.deepEqual(
    clampPlacementToPage({
      ...basePlacement,
      xPct: -1,
      yPct: 0.95,
      widthPct: 2,
      heightPct: 0.20,
    }),
    {
      ...basePlacement,
      xPct: 0,
      yPct: 0.8,
      widthPct: 1,
      heightPct: 0.1,
    },
  );
});

test("validates signing payload shape and rejects unsafe coordinates", () => {
  const result = validateSignPayload(
    JSON.stringify({
      simulateScan: true,
      placements: [
        basePlacement,
        { ...basePlacement, id: "bad", xPct: Number.NaN },
      ],
    }),
    3,
    1,
  );

  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.message, /Invalid placement/);
});

const baseText: TextPlacement = {
  kind: "text",
  id: "text-1",
  page: 1,
  xPct: 0.1,
  yPct: 0.1,
  widthPct: 0.3,
  heightPct: 0.05,
  text: "Line one\nLine two",
  fontSizePct: 0.02,
  color: "#1d3a8a",
};

// Ascent/descent of a font whose content area is exactly 1em.
const metrics = { ascent: 0.8, descent: -0.2 };

test("lays out text lines as baselines in PDF points", () => {
  const layout = textPlacementToPdfLines(
    { ...baseText, xPct: 0.25, yPct: 0.25, fontSizePct: 10 / 800 },
    { width: 400, height: 800 },
    0,
    metrics,
  );

  // 10pt font, 12pt lines: half-leading 1pt + ascent 8pt below the box top.
  assert.equal(layout.fontSize, 10);
  assert.deepEqual(layout.lines, [
    { text: "Line one", x: 100, y: 800 - 200 - 9 },
    { text: "Line two", x: 100, y: 800 - 200 - 21 },
  ]);
});

test("text on rotated pages uses the displayed page frame", () => {
  // A 400x800 page rotated 90° displays as 800x400.
  const layout = textPlacementToPdfLines(
    { ...baseText, text: "A", xPct: 0.5, yPct: 0.25, fontSizePct: 10 / 400 },
    { width: 400, height: 800 },
    90,
    metrics,
  );

  assert.equal(layout.fontSize, 10);
  assert.equal(layout.rotate, 90);
  // Display point (400, 100 + 9) maps to user space (109, 400).
  assert.deepEqual(layout.lines, [{ text: "A", x: 109, y: 400 }]);
});

test("underlines follow the baseline, below it, for the measured width", () => {
  const layout = textPlacementToPdfLines(
    { ...baseText, text: "Hi", underline: true, xPct: 0.25, yPct: 0.25, fontSizePct: 10 / 800 },
    { width: 400, height: 800 },
    0,
    { ...metrics, underlinePosition: -0.1, underlineThickness: 0.05 },
    (text, size) => text.length * size,
  );
  assert.deepEqual(layout.lines[0].underline, { x1: 100, y1: 590, x2: 120, y2: 590, thickness: 0.5 });
});

test("normalises line endings, tabs and control characters", () => {
  assert.equal(normalizeText("a\r\nb\rc\td\u0000e"), "a\nb\nc    de");
});

test("shrinking an oversized text box shrinks its font too", () => {
  const clamped = clampTextToPage({ ...baseText, xPct: 0, widthPct: 2, heightPct: 0.1, fontSizePct: 0.08 });
  assert.equal(clamped.widthPct, 1);
  assert.equal(clamped.heightPct, 0.05);
  assert.equal(clamped.fontSizePct, 0.04);
});

test("accepts text-only payloads and drops blank text boxes", () => {
  const result = validateSignPayload(
    JSON.stringify({
      placements: [],
      texts: [baseText, { ...baseText, id: "blank", text: "  \n " }],
    }),
    1,
    0,
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.payload.texts.map(t => t.id), ["text-1"]);
    assert.equal(result.payload.placements.length, 0);
  }
});

test("rejects empty payloads and malformed text boxes", () => {
  const empty = validateSignPayload(JSON.stringify({ placements: [], texts: [] }), 1, 0);
  assert.equal(empty.ok, false);

  for (const bad of [
    { ...baseText, color: "red" },
    { ...baseText, fontSizePct: 0 },
    { ...baseText, text: 42 },
    { ...baseText, page: 2 },
    { ...baseText, xPct: 0.9, widthPct: 0.3 },
  ]) {
    const result = validateSignPayload(JSON.stringify({ texts: [bad] }), 1, 0);
    assert.equal(result.ok, false, JSON.stringify(bad));
    if (!result.ok) assert.match(result.message, /Invalid text box/);
  }
});

test("free resize changes one corner without keeping proportions", () => {
  const out = resizeFreePlacement({
    placement: { xPct: 0.1, yPct: 0.1, widthPct: 0.2, heightPct: 0.2 },
    corner: "se", deltaXPct: 0.3, deltaYPct: -0.05,
    pageSizePx: { width: 1000, height: 1000 }, minSizePx: 10,
  });
  assert.equal(out.xPct, 0.1);
  assert.equal(out.yPct, 0.1);
  assert.ok(Math.abs(out.widthPct - 0.5) < 1e-9);
  assert.ok(Math.abs(out.heightPct - 0.15) < 1e-9);
});
