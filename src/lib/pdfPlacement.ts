import type { FormValue, LineDirection, RectPlacement, ShapePlacement, SignaturePlacement, SignPayload, TextPlacement } from "@/lib/types";
import { shapeGeometry, type ShapeGeometry } from "./shapes";

export type ResizeCorner = "nw" | "ne" | "sw" | "se";

type Size = {
  width: number;
  height: number;
};

type PdfRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** Anything positioned on a page with page-relative [0-1] coordinates. */
type PageBox = {
  xPct: number;
  yPct: number;
  widthPct: number;
  heightPct: number;
};

/** Font vertical metrics as fractions of the em size (descent is negative). */
export type FontMetrics = {
  ascent: number;
  descent: number;
  /** Underline offset from the baseline (negative is below) and thickness */
  underlinePosition?: number;
  underlineThickness?: number;
};

export type TextLine = {
  text: string;
  x: number;
  y: number;
  /** Underline stroke in PDF user space, when the text is underlined */
  underline?: { x1: number; y1: number; x2: number; y2: number; thickness: number };
};

type ValidationResult =
  | { ok: true; payload: SignPayload }
  | { ok: false; message: string };

const EPSILON = 1e-9;

/** CSS line-height used by the editor, and line spacing used in the PDF. */
export const TEXT_LINE_HEIGHT = 1.2;
export const MAX_TEXT_LENGTH = 5000;
const MAX_TEXTS = 500;
const MAX_RECTS = 200;
const MAX_SHAPES = 300;
const SHAPES = new Set(["rect", "ellipse", "line", "arrow", "highlight"]);
const LINE_DIRECTIONS = new Set<LineDirection>(["h", "v", "down", "up"]);
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function cleanZero(value: number): number {
  return Math.abs(value) < EPSILON ? 0 : value;
}

function toPdfPrecision(value: number): number {
  return cleanZero(Math.round(value * 10000) / 10000);
}

export function toPdfPageIndex(page: number, totalPages: number): number | null {
  if (!Number.isInteger(page) || page < 1 || page > totalPages) return null;
  return page - 1;
}

export function displayFrameSize(pageSize: Size, rotationAngle: number): Size {
  const isLandscape = rotationAngle === 90 || rotationAngle === 270;
  return isLandscape
    ? { width: pageSize.height, height: pageSize.width }
    : { width: pageSize.width, height: pageSize.height };
}

/**
 * Maps a point measured from the top-left of the page as displayed (after the
 * page's /Rotate is applied) to PDF user space.
 */
export function displayPointToPdf(px: number, py: number, pageSize: Size, rotationAngle: number) {
  const { width: W, height: H } = pageSize;
  switch (rotationAngle) {
    case 90:  return { x: py, y: px };
    case 180: return { x: W - px, y: py };
    case 270: return { x: W - py, y: H - px };
    default:  return { x: px, y: H - py };
  }
}

export function placementToPdfRect(
  placement: PageBox,
  pageSize: Size,
  rotationAngle: number = 0
): PdfRect & { rotate?: number } {
  const { width: W_f, height: H_f } = displayFrameSize(pageSize, rotationAngle);

  const w_f = placement.widthPct * W_f;
  const h_f = placement.heightPct * H_f;
  const x_f = placement.xPct * W_f;
  const y_f = placement.yPct * H_f;

  const { x: ux, y: uy } = displayPointToPdf(x_f, y_f + h_f, pageSize, rotationAngle);

  return {
    x: toPdfPrecision(ux),
    y: toPdfPrecision(uy),
    width: toPdfPrecision(w_f),
    height: toPdfPrecision(h_f),
    rotate: rotationAngle,
  };
}

/**
 * A shape in PDF user space: outlines and highlights as an axis-aligned
 * rectangle (pages only turn in quarter turns), lines as segments. Stroke
 * widths are in points.
 */
export function shapeToPdf(shape: ShapePlacement, pageSize: Size, rotationAngle: number = 0): ShapeGeometry {
  const { width: W_f, height: H_f } = displayFrameSize(pageSize, rotationAngle);
  const box = { x: shape.xPct * W_f, y: shape.yPct * H_f, width: shape.widthPct * W_f, height: shape.heightPct * H_f };
  const geometry = shapeGeometry(shape, box, shape.strokePct * H_f);
  const toPdf = (x: number, y: number) => displayPointToPdf(x, y, pageSize, rotationAngle);
  if (geometry.type === "lines") {
    return {
      ...geometry,
      stroke: toPdfPrecision(geometry.stroke),
      segments: geometry.segments.map(s => {
        const a = toPdf(s.x1, s.y1), b = toPdf(s.x2, s.y2);
        return { x1: toPdfPrecision(a.x), y1: toPdfPrecision(a.y), x2: toPdfPrecision(b.x), y2: toPdfPrecision(b.y) };
      }),
    };
  }
  const { box: b } = geometry;
  const p = toPdf(b.x, b.y), q = toPdf(b.x + b.width, b.y + b.height);
  return {
    ...geometry,
    stroke: toPdfPrecision(geometry.stroke),
    box: {
      x: toPdfPrecision(Math.min(p.x, q.x)),
      y: toPdfPrecision(Math.min(p.y, q.y)),
      width: toPdfPrecision(Math.abs(q.x - p.x)),
      height: toPdfPrecision(Math.abs(q.y - p.y)),
    },
  };
}

/** Normalises user-entered text: LF line endings, tabs as spaces, no control characters. */
export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, "    ")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "");
}

/**
 * Lays out a text placement in PDF user space: the font size in points and
 * the baseline origin of every line. Lines are stacked TEXT_LINE_HEIGHT apart
 * and each baseline sits where a CSS line box of that height would put it
 * (half-leading above the ascent), so the export matches the editor preview.
 */
export function textPlacementToPdfLines(
  placement: TextPlacement,
  pageSize: Size,
  rotationAngle: number,
  metrics: FontMetrics,
  /** Width of `text` at `size` points; needed only for underlines */
  measure?: (text: string, size: number) => number,
): { fontSize: number; rotate: number; lines: TextLine[] } {
  const { width: W_f, height: H_f } = displayFrameSize(pageSize, rotationAngle);
  const fontSize = placement.fontSizePct * H_f;
  const lineHeight = fontSize * TEXT_LINE_HEIGHT;
  const contentHeight = (metrics.ascent - metrics.descent) * fontSize;
  const baselineOffset = (lineHeight - contentHeight) / 2 + metrics.ascent * fontSize;

  const x_f = placement.xPct * W_f;
  const y_f = placement.yPct * H_f;

  // Unit vectors, in user space, for "along the line" and "down the page".
  const rad = (rotationAngle * Math.PI) / 180;
  const along = { x: Math.cos(rad), y: Math.sin(rad) };
  const down  = { x: Math.sin(rad), y: -Math.cos(rad) };
  const underlineOffset = -(metrics.underlinePosition ?? -0.1) * fontSize;
  const underlineThickness = (metrics.underlineThickness ?? 0.05) * fontSize;

  const lines = normalizeText(placement.text).split("\n").map((text, i): TextLine => {
    const { x, y } = displayPointToPdf(x_f, y_f + i * lineHeight + baselineOffset, pageSize, rotationAngle);
    const line: TextLine = { text, x: toPdfPrecision(x), y: toPdfPrecision(y) };
    if (placement.underline && measure && text.trim() !== "") {
      const width = measure(text, fontSize);
      const sx = x + down.x * underlineOffset;
      const sy = y + down.y * underlineOffset;
      line.underline = {
        x1: toPdfPrecision(sx),
        y1: toPdfPrecision(sy),
        x2: toPdfPrecision(sx + along.x * width),
        y2: toPdfPrecision(sy + along.y * width),
        thickness: toPdfPrecision(underlineThickness),
      };
    }
    return line;
  });

  return { fontSize: toPdfPrecision(fontSize), rotate: rotationAngle, lines };
}

export function clampPlacementToPage<T extends PageBox>(placement: T): T {
  let w = placement.widthPct;
  let h = placement.heightPct;
  let x = placement.xPct;
  let y = placement.yPct;

  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x + w > 1) x = 1 - w;
  if (y + h > 1) y = 1 - h;

  if (w > 1) {
    const factor = 1 / w;
    w = 1;
    h *= factor;
    x = 0;
  }
  if (h > 1) {
    const factor = 1 / h;
    h = 1;
    w *= factor;
    y = 0;
  }

  return {
    ...placement,
    xPct: cleanZero(x),
    yPct: cleanZero(y),
    widthPct: cleanZero(w),
    heightPct: cleanZero(h),
  };
}

/** Clamps a text box to the page, shrinking the font if the box had to shrink. */
export function clampTextToPage(placement: TextPlacement): TextPlacement {
  const clamped = clampPlacementToPage(placement);
  const scale = placement.heightPct > 0 ? clamped.heightPct / placement.heightPct : 1;
  return { ...clamped, fontSizePct: cleanZero(placement.fontSizePct * scale) };
}

export function resizePlacement<T extends PageBox>({
  placement,
  corner,
  deltaXPct,
  deltaYPct,
  pageSizePx,
  imageAspectRatio,
  minSizePx,
}: {
  placement: T;
  corner: ResizeCorner;
  deltaXPct: number;
  deltaYPct: number;
  pageSizePx: Size;
  imageAspectRatio: number;
  minSizePx: number;
}): T {
  const aspect = imageAspectRatio > 0 ? imageAspectRatio : 2.5;
  const startXPx = placement.xPct * pageSizePx.width;
  const startYPx = placement.yPct * pageSizePx.height;
  const startWPx = placement.widthPct * pageSizePx.width;
  const startHPx = placement.heightPct * pageSizePx.height;
  const dxPx = deltaXPct * pageSizePx.width;
  const dyPx = deltaYPct * pageSizePx.height;
  const rightPx = startXPx + startWPx;
  const bottomPx = startYPx + startHPx;

  const widthFromX =
    corner === "nw" || corner === "sw" ? startWPx - dxPx : startWPx + dxPx;
  const heightFromY =
    corner === "nw" || corner === "ne" ? startHPx - dyPx : startHPx + dyPx;
  const widthFromY = heightFromY * aspect;
  const nextWidthPx =
    Math.abs(widthFromY - startWPx) > Math.abs(widthFromX - startWPx)
      ? widthFromY
      : widthFromX;

  const maxWidthPx = (() => {
    if (corner === "se") {
      return Math.min(pageSizePx.width - startXPx, (pageSizePx.height - startYPx) * aspect);
    }
    if (corner === "sw") {
      return Math.min(rightPx, (pageSizePx.height - startYPx) * aspect);
    }
    if (corner === "ne") {
      return Math.min(pageSizePx.width - startXPx, bottomPx * aspect);
    }
    return Math.min(rightPx, bottomPx * aspect);
  })();

  const widthPx = clamp(nextWidthPx, minSizePx, Math.max(minSizePx, maxWidthPx));
  const heightPx = widthPx / aspect;

  let xPx = startXPx;
  let yPx = startYPx;

  if (corner === "sw" || corner === "nw") {
    xPx = rightPx - widthPx;
  }
  if (corner === "ne" || corner === "nw") {
    yPx = bottomPx - heightPx;
  }

  return clampPlacementToPage({
    ...placement,
    xPct: cleanZero(xPx / pageSizePx.width),
    yPct: cleanZero(yPx / pageSizePx.height),
    widthPct: cleanZero(widthPx / pageSizePx.width),
    heightPct: cleanZero(heightPx / pageSizePx.height),
  });
}

/**
 * Resizes a box from one corner without keeping its proportions (used for
 * whiteout rectangles). The opposite corner stays put.
 */
export function resizeFreePlacement<T extends PageBox>({
  placement,
  corner,
  deltaXPct,
  deltaYPct,
  pageSizePx,
  minSizePx,
}: {
  placement: T;
  corner: ResizeCorner;
  deltaXPct: number;
  deltaYPct: number;
  pageSizePx: Size;
  minSizePx: number;
}): T {
  const minW = minSizePx / pageSizePx.width;
  const minH = minSizePx / pageSizePx.height;
  let left = placement.xPct;
  let top = placement.yPct;
  let right = placement.xPct + placement.widthPct;
  let bottom = placement.yPct + placement.heightPct;

  if (corner === "nw" || corner === "sw") left = clamp(left + deltaXPct, 0, right - minW);
  else right = clamp(right + deltaXPct, left + minW, 1);
  if (corner === "nw" || corner === "ne") top = clamp(top + deltaYPct, 0, bottom - minH);
  else bottom = clamp(bottom + deltaYPct, top + minH, 1);

  return {
    ...placement,
    xPct: cleanZero(left),
    yPct: cleanZero(top),
    widthPct: cleanZero(right - left),
    heightPct: cleanZero(bottom - top),
  };
}

function isPageBox(value: Partial<PageBox> & { id?: unknown; page?: unknown }, totalPages: number): boolean {
  const pageIndex = isFiniteNumber(value.page)
    ? toPdfPageIndex(value.page, totalPages)
    : null;

  if (typeof value.id !== "string" || value.id.length === 0) return false;
  if (pageIndex === null) return false;
  if (
    !isFiniteNumber(value.xPct) ||
    !isFiniteNumber(value.yPct) ||
    !isFiniteNumber(value.widthPct) ||
    !isFiniteNumber(value.heightPct)
  ) {
    return false;
  }
  if (value.widthPct <= 0 || value.heightPct <= 0) return false;
  if (value.xPct < 0 || value.yPct < 0) return false;
  if (value.xPct + value.widthPct > 1 + EPSILON) return false;
  if (value.yPct + value.heightPct > 1 + EPSILON) return false;

  return true;
}

function isPlacement(value: unknown, totalPages: number): value is SignaturePlacement {
  if (!value || typeof value !== "object") return false;
  const placement = value as Partial<SignaturePlacement>;
  if (!isPageBox(placement, totalPages)) return false;
  if (!Number.isInteger(placement.sigIndex) || (placement.sigIndex as number) < 0) return false;
  return true;
}

function isTextPlacement(value: unknown, totalPages: number): value is TextPlacement {
  if (!value || typeof value !== "object") return false;
  const text = value as Partial<TextPlacement>;
  if (!isPageBox(text, totalPages)) return false;
  if (typeof text.text !== "string" || text.text.length > MAX_TEXT_LENGTH) return false;
  if (!isFiniteNumber(text.fontSizePct) || text.fontSizePct <= 0 || text.fontSizePct > 1) return false;
  if (typeof text.color !== "string" || !HEX_COLOR.test(text.color)) return false;
  if (text.font !== undefined && text.font !== "sans" && text.font !== "serif") return false;
  if (text.bold !== undefined && typeof text.bold !== "boolean") return false;
  if (text.underline !== undefined && typeof text.underline !== "boolean") return false;
  return true;
}

function isRectPlacement(value: unknown, totalPages: number): value is RectPlacement {
  if (!value || typeof value !== "object") return false;
  const rect = value as Partial<RectPlacement>;
  if (!isPageBox(rect, totalPages)) return false;
  return typeof rect.color === "string" && HEX_COLOR.test(rect.color);
}

function isShapePlacement(value: unknown, totalPages: number): value is ShapePlacement {
  if (!value || typeof value !== "object") return false;
  const shape = value as Partial<ShapePlacement>;
  if (!isPageBox(shape, totalPages)) return false;
  if (typeof shape.shape !== "string" || !SHAPES.has(shape.shape)) return false;
  if (typeof shape.color !== "string" || !HEX_COLOR.test(shape.color)) return false;
  if (!isFiniteNumber(shape.strokePct) || shape.strokePct < 0 || shape.strokePct > 0.1) return false;
  if (shape.direction !== undefined && !LINE_DIRECTIONS.has(shape.direction)) return false;
  if (shape.reverse !== undefined && typeof shape.reverse !== "boolean") return false;
  return true;
}

function isFormValues(value: unknown): value is Record<string, FormValue> {
  if (value === undefined) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value).every(v => typeof v === "boolean" || (typeof v === "string" && v.length <= MAX_TEXT_LENGTH));
}

export function validateSignPayload(payloadRaw: string, totalPages: number, sigCount: number): ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadRaw);
  } catch {
    return { ok: false, message: "Invalid signing payload." };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, message: "Invalid signing payload." };
  }

  const candidate = parsed as Partial<SignPayload>;
  const rawPlacements = candidate.placements ?? [];
  const rawTexts = candidate.texts ?? [];
  const rawRects = candidate.rects ?? [];
  const rawShapes = candidate.shapes ?? [];
  if (!Array.isArray(rawPlacements) || !Array.isArray(rawTexts) || !Array.isArray(rawRects) || !Array.isArray(rawShapes)) {
    return { ok: false, message: "Invalid signing payload." };
  }
  if (!isFormValues(candidate.formValues)) {
    return { ok: false, message: "Invalid form values in signing payload." };
  }
  if (rawRects.length > MAX_RECTS) {
    return { ok: false, message: `Too many whiteout boxes. Please export ${MAX_RECTS} or fewer at a time.` };
  }
  if (rawShapes.length > MAX_SHAPES) {
    return { ok: false, message: `Too many shapes. Please export ${MAX_SHAPES} or fewer at a time.` };
  }
  if (rawPlacements.length > 1000) {
    return { ok: false, message: "Too many signatures and images. Please export 1000 or fewer at a time." };
  }
  if (rawTexts.length > MAX_TEXTS) {
    return { ok: false, message: `Too many text boxes. Please export ${MAX_TEXTS} or fewer at a time.` };
  }

  const placements: SignaturePlacement[] = [];
  for (const placement of rawPlacements) {
    if (!isPlacement(placement, totalPages)) {
      return { ok: false, message: "Invalid placement coordinates in signing payload." };
    }
    if (placement.sigIndex >= sigCount) {
      return { ok: false, message: "Invalid signing payload." };
    }
    placements.push(clampPlacementToPage(placement));
  }

  const texts: TextPlacement[] = [];
  for (const text of rawTexts) {
    if (!isTextPlacement(text, totalPages)) {
      return { ok: false, message: "Invalid text box in signing payload." };
    }
    const normalized = normalizeText(text.text);
    if (normalized.trim().length === 0) continue;
    texts.push(clampTextToPage({ ...text, kind: "text", text: normalized }));
  }

  const rects: RectPlacement[] = [];
  for (const rect of rawRects) {
    if (!isRectPlacement(rect, totalPages)) {
      return { ok: false, message: "Invalid whiteout box in signing payload." };
    }
    rects.push(clampPlacementToPage({ ...rect, kind: "rect" }));
  }

  const shapes: ShapePlacement[] = [];
  for (const shape of rawShapes) {
    if (!isShapePlacement(shape, totalPages)) {
      return { ok: false, message: "Invalid shape in signing payload." };
    }
    shapes.push(clampPlacementToPage({ ...shape, kind: "shape" }));
  }

  const formValues = candidate.formValues ?? {};
  const hasPageChanges = Array.isArray(candidate.pages);
  if (
    placements.length === 0 && texts.length === 0 && rects.length === 0 && shapes.length === 0 &&
    Object.keys(formValues).length === 0 && !hasPageChanges
  ) {
    return { ok: false, message: "Add at least one signature, text box or form entry before exporting." };
  }

  return {
    ok: true,
    payload: {
      placements,
      texts,
      rects,
      shapes,
      formValues,
      flattenForm: candidate.flattenForm === true,
      simulateScan: candidate.simulateScan === true,
      ...(hasPageChanges ? { pages: candidate.pages } : {}),
    },
  };
}
