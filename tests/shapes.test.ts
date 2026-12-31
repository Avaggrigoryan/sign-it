import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { arrowHead, lineEndpoints, rotateLineClockwise, shapeGeometry } from "../src/lib/shapes";
import { shapeToPdf, validateSignPayload } from "../src/lib/pdfPlacement";
import { buildPdf } from "../src/lib/exportPdf";
import { rotateBoxClockwise } from "../src/lib/pageModel";
import { FONT_FILES, type FontKey } from "../src/lib/fonts";
import type { LineDirection, ShapePlacement } from "../src/lib/types";

const shape = (extra: Partial<ShapePlacement> = {}): ShapePlacement => ({
  kind: "shape", id: "s", page: 1, shape: "line", color: "#b91c1c", strokePct: 0.0025,
  xPct: 0.1, yPct: 0.2, widthPct: 0.5, heightPct: 0.1, ...extra,
});

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≉ ${b}`);

test("lines run across their box in the chosen direction", () => {
  assert.deepEqual(lineEndpoints("h"), [[0, 0.5], [1, 0.5]]);
  assert.deepEqual(lineEndpoints("down", true), [[1, 1], [0, 0]]);
  const g = shapeGeometry({ shape: "line", direction: "up" }, { x: 10, y: 20, width: 100, height: 50 }, 2);
  assert.equal(g.type, "lines");
  if (g.type === "lines") assert.deepEqual(g.segments, [{ x1: 10, y1: 70, x2: 110, y2: 20 }]);
});

test("arrows get a two-stroke head at their end, sized by the stroke", () => {
  const g = shapeGeometry({ shape: "arrow", direction: "h" }, { x: 0, y: 0, width: 100, height: 10 }, 2);
  assert.equal(g.type, "lines");
  if (g.type !== "lines") return;
  assert.equal(g.segments.length, 3);
  for (const s of g.segments.slice(1)) {
    assert.deepEqual([s.x1, s.y1], [100, 5]);
    assert.ok(s.x2 < 100, "head points back along the line");
    close(Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 10);
  }
  // Short lines get a head no longer than half the line.
  const [h] = arrowHead({ x1: 0, y1: 0, x2: 6, y2: 0 }, 4);
  close(Math.hypot(h.x2 - h.x1, h.y2 - h.y1), 3);
});

test("outlines are inset by half the stroke so they stay inside the box", () => {
  const g = shapeGeometry({ shape: "rect" }, { x: 0, y: 0, width: 100, height: 40 }, 4);
  assert.deepEqual(g, { type: "rect", stroke: 4, box: { x: 2, y: 2, width: 96, height: 36 } });
});

test("shapes map to PDF space on unrotated and rotated pages", () => {
  const page = { width: 600, height: 800 };
  const h = shapeToPdf(shape({ shape: "highlight" }), page, 0);
  assert.deepEqual(h, { type: "highlight", stroke: 0, box: { x: 60, y: 560, width: 300, height: 80 } });

  // Stroke widths are a fraction of the displayed page height: 800 × 0.0025 = 2pt.
  const line = shapeToPdf(shape(), page, 0);
  assert.equal(line.type === "lines" && line.stroke, 2);
  if (line.type === "lines") assert.deepEqual(line.segments[0], { x1: 60, y1: 600, x2: 360, y2: 600 });

  // On a page with /Rotate 90 the displayed frame is 800 wide and 600 tall.
  const turned = shapeToPdf(shape({ shape: "rect", strokePct: 0 }), page, 90);
  assert.equal(turned.type, "rect");
  if (turned.type === "rect") assert.deepEqual(turned.box, { x: 120, y: 80, width: 60, height: 400 });
});

test("turning a page turns lines with it", () => {
  // Endpoints of a direction in a unit box, after turning the box clockwise.
  const turnPoint = ([x, y]: [number, number]): [number, number] => [1 - y, x];
  for (const direction of ["h", "v", "down", "up"] as LineDirection[]) {
    for (const reverse of [false, true]) {
      const [a, b] = lineEndpoints(direction, reverse).map(turnPoint);
      const next = rotateLineClockwise(direction, reverse);
      assert.deepEqual(lineEndpoints(next.direction, next.reverse), [a, b], `${direction} ${reverse}`);
    }
  }
  const moved = rotateBoxClockwise(shape(), 0.75);
  assert.equal(moved.shape, "line");
});

test("validates shapes in the payload", () => {
  const ok = validateSignPayload(JSON.stringify({ placements: [], texts: [], shapes: [shape()] }), 1, 0);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.payload.shapes?.length, 1);
  for (const bad of [
    { shape: "star" }, { color: "red" }, { strokePct: -1 }, { direction: "sideways" }, { reverse: "yes" }, { widthPct: 2 },
  ]) {
    const result = validateSignPayload(JSON.stringify({ placements: [], texts: [], shapes: [shape(bad as Partial<ShapePlacement>)] }), 1, 0);
    assert.equal(result.ok, false, JSON.stringify(bad));
  }
});

test("exports every kind of shape", async () => {
  const src = await PDFDocument.create();
  src.addPage([600, 800]);
  const loadFont = async (key: FontKey) =>
    new Uint8Array(readFileSync(path.join(__dirname, "../../public/fonts", FONT_FILES[key])));
  const out = await buildPdf({
    sources: [await src.save()],
    signaturePngs: [],
    loadFont,
    payload: {
      placements: [], texts: [], simulateScan: false,
      shapes: (["rect", "ellipse", "line", "arrow", "highlight"] as const).map((kind, i) =>
        shape({ id: kind, shape: kind, yPct: 0.1 + i * 0.15, direction: "down" })),
    },
  });
  const doc = await PDFDocument.load(out);
  const content = doc.getPage(0).node.Contents();
  assert.ok(content, "page has drawing content");
  assert.equal(doc.getPageCount(), 1);
});
