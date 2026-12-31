import assert from "node:assert/strict";
import test from "node:test";
import { isIdentityPageOrder, parsePageRange, remapPlacements, rotateBoxClockwise, selectPages } from "../src/lib/pageModel";
import type { PageRef, RectPlacement } from "../src/lib/types";

test("parses page ranges", () => {
  assert.deepEqual(parsePageRange("1-3, 5", 6), [1, 2, 3, 5]);
  assert.deepEqual(parsePageRange("4-, 2", 6), [2, 4, 5, 6]);
  assert.deepEqual(parsePageRange(" 3 ", 6), [3]);
  assert.equal(parsePageRange("0", 6), null);
  assert.equal(parsePageRange("5-2", 6), null);
  assert.equal(parsePageRange("7", 6), null);
  assert.equal(parsePageRange("a", 6), null);
  assert.equal(parsePageRange("", 6), null);
});

test("selects odd, even and all pages", () => {
  assert.deepEqual(selectPages("odd", 5), [1, 3, 5]);
  assert.deepEqual(selectPages("even", 5), [2, 4]);
  assert.deepEqual(selectPages("all", 3), [1, 2, 3]);
  assert.deepEqual(selectPages("custom", 5, "2-3"), [2, 3]);
});

const pages: PageRef[] = [
  { id: "a", doc: 0, index: 0, rotation: 0 },
  { id: "b", doc: 0, index: 1, rotation: 0 },
  { id: "c", doc: 0, index: 2, rotation: 0 },
];

test("detects the untouched page order", () => {
  assert.equal(isIdentityPageOrder(pages, 3), true);
  assert.equal(isIdentityPageOrder([pages[1], pages[0], pages[2]], 3), false);
  assert.equal(isIdentityPageOrder([{ ...pages[0], rotation: 90 }, pages[1], pages[2]], 3), false);
  assert.equal(isIdentityPageOrder(pages.slice(0, 2), 3), false);
});

const box = (page: number): RectPlacement => ({
  kind: "rect", id: `r${page}`, page, xPct: 0.1, yPct: 0.2, widthPct: 0.3, heightPct: 0.1, color: "#ffffff",
});

test("moves placements with their pages and drops those on deleted pages", () => {
  const next = [pages[2], pages[0]]; // b deleted, c moved first
  const out = remapPlacements([box(1), box(2), box(3)], pages, next);
  assert.deepEqual(out.map(p => [p.id, p.page]), [["r1", 2], ["r3", 1]]);
});

test("turning a page clockwise carries boxes around with it", () => {
  // Square page: a box in the top-left corner ends up in the top-right.
  const turned = rotateBoxClockwise({ ...box(1), xPct: 0, yPct: 0, widthPct: 0.2, heightPct: 0.1 }, 1);
  assert.ok(Math.abs(turned.yPct - 0.05) < 1e-9); // centre (0.1, 0.05) turns to (0.95, 0.1)
  assert.ok(Math.abs(turned.xPct + turned.widthPct - 1) < 1e-9);
  assert.equal(turned.widthPct, 0.2);
  assert.equal(turned.heightPct, 0.1);
});

test("snaps edges and centres to nearby boxes and the page centre", async () => {
  const { snapBox } = await import("../src/lib/snap");
  const other = { xPct: 0.2, yPct: 0.2, widthPct: 0.2, heightPct: 0.1 };
  // Left edge 0.203 is within 0.005 of the other's left edge 0.2.
  const a = snapBox({ xPct: 0.203, yPct: 0.6, widthPct: 0.1, heightPct: 0.05 }, [other], 0.005, 0.005);
  assert.ok(Math.abs(a.xPct - 0.2) < 1e-9);
  assert.deepEqual(a.guides.x, [0.2]);
  assert.deepEqual(a.guides.y, []);
  // Centre 0.498 snaps to the page centre.
  const b = snapBox({ xPct: 0.448, yPct: 0.9, widthPct: 0.1, heightPct: 0.05 }, [], 0.005, 0.005);
  assert.ok(Math.abs(b.xPct - 0.45) < 1e-9);
  // Nothing close: unchanged.
  const c = snapBox({ xPct: 0.7, yPct: 0.7, widthPct: 0.1, heightPct: 0.05 }, [other], 0.005, 0.005);
  assert.deepEqual([c.xPct, c.yPct, c.guides], [0.7, 0.7, { x: [], y: [] }]);
});
