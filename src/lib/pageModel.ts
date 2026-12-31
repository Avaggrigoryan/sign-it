import type { PageRef, Placement } from "@/lib/types";

export type PageSelection = "all" | "odd" | "even" | "custom";

/**
 * Parses a page range such as "1-3, 5, 8-" into sorted, de-duplicated
 * 1-indexed page numbers. An open end ("8-") runs to the last page.
 * Returns null if any part is malformed or out of range.
 */
export function parsePageRange(input: string, totalPages: number): number[] | null {
  const parts = input.split(",").map(s => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const pages = new Set<number>();
  for (const part of parts) {
    const m = /^(\d+)\s*(?:-\s*(\d*))?$/.exec(part);
    if (!m) return null;
    const start = Number(m[1]);
    const end = m[2] === undefined ? start : m[2] === "" ? totalPages : Number(m[2]);
    if (start < 1 || end > totalPages || start > end) return null;
    for (let p = start; p <= end; p++) pages.add(p);
  }
  return [...pages].sort((a, b) => a - b);
}

/** The 1-indexed pages a selection covers. */
export function selectPages(selection: PageSelection, totalPages: number, custom = ""): number[] | null {
  const all = Array.from({ length: totalPages }, (_, i) => i + 1);
  switch (selection) {
    case "all":    return all;
    case "odd":    return all.filter(p => p % 2 === 1);
    case "even":   return all.filter(p => p % 2 === 0);
    case "custom": return parsePageRange(custom, totalPages);
  }
}

/** True when `pages` is exactly the main document's pages in their original order and rotation. */
export function isIdentityPageOrder(pages: PageRef[], mainPageCount: number): boolean {
  return (
    pages.length === mainPageCount &&
    pages.every((p, i) => p.doc === 0 && p.index === i && p.rotation === 0)
  );
}

/**
 * Re-points placements after the page list changed. `oldPages` and
 * `newPages` are matched by page id; placements on removed pages are dropped.
 */
export function remapPlacements<T extends Placement>(placements: T[], oldPages: PageRef[], newPages: PageRef[]): T[] {
  const newIndexById = new Map(newPages.map((p, i) => [p.id, i + 1]));
  const out: T[] = [];
  for (const placement of placements) {
    const pageId = oldPages[placement.page - 1]?.id;
    const newPage = pageId === undefined ? undefined : newIndexById.get(pageId);
    if (newPage !== undefined) out.push({ ...placement, page: newPage });
  }
  return out;
}

/**
 * Moves a box to where it lands after its page is turned 90° clockwise.
 * The box keeps its on-screen size; only its position turns with the page.
 * `aspect` is the page's displayed width / height before turning.
 */
export function rotateBoxClockwise<T extends Placement>(p: T, aspect: number): T {
  // Work in units where the page is `aspect` wide and 1 tall.
  const wPx = p.widthPct * aspect;
  const hPx = p.heightPct;
  const cx = (p.xPct + p.widthPct / 2) * aspect;
  const cy = p.yPct + p.heightPct / 2;
  // Turning clockwise maps (x, y) -> (H - y, x); the new page is 1 wide and `aspect` tall.
  const ncx = 1 - cy;
  const ncy = cx;
  const widthPct = Math.min(wPx, 1);
  const heightPct = Math.min(hPx / aspect, 1);
  const xPct = Math.min(Math.max(ncx - widthPct / 2, 0), 1 - widthPct);
  const yPct = Math.min(Math.max(ncy / aspect - heightPct / 2, 0), 1 - heightPct);
  return { ...p, xPct, yPct, widthPct, heightPct };
}

export function nextRotation(r: PageRef["rotation"]): PageRef["rotation"] {
  return ((r + 90) % 360) as PageRef["rotation"];
}
