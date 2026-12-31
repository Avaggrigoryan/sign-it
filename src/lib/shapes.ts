import type { LineDirection, ShapeKind, ShapePlacement } from "@/lib/types";

/**
 * Shape geometry shared by the editor (CSS pixels) and the export (PDF
 * points). Everything is worked out in the page's displayed frame, y down,
 * in whatever unit the caller's box uses.
 */

export type Box = { x: number; y: number; width: number; height: number };
export type Segment = { x1: number; y1: number; x2: number; y2: number };

export type ShapeGeometry =
  /** Outline (rect, ellipse) or fill (highlight) of this box */
  | { type: "rect" | "ellipse" | "highlight"; box: Box; stroke: number }
  /** Strokes: the line, plus two for an arrowhead */
  | { type: "lines"; segments: Segment[]; stroke: number };

/** Translucency and blend used for highlights, in the editor and the PDF. */
export const HIGHLIGHT_OPACITY = 0.4;

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  arrow: "Arrow",
  highlight: "Highlight",
};

/** Start and end of a line within its box, as fractions of the box. */
export function lineEndpoints(direction: LineDirection = "h", reverse = false): [[number, number], [number, number]] {
  const ends: Record<LineDirection, [[number, number], [number, number]]> = {
    h:    [[0, 0.5], [1, 0.5]],
    v:    [[0.5, 0], [0.5, 1]],
    down: [[0, 0], [1, 1]],
    up:   [[0, 1], [1, 0]],
  };
  const [a, b] = ends[direction];
  return reverse ? [b, a] : [a, b];
}

/** The two strokes of an open arrowhead at (x2, y2), for a line from (x1, y1). */
export function arrowHead(line: Segment, stroke: number): Segment[] {
  const dx = line.x2 - line.x1, dy = line.y2 - line.y1;
  const len = Math.hypot(dx, dy);
  if (len === 0) return [];
  const size = Math.min(Math.max(stroke * 5, stroke + 4), len / 2);
  const angle = Math.atan2(dy, dx);
  const spread = (28 * Math.PI) / 180;
  return [angle + Math.PI - spread, angle + Math.PI + spread].map(a => ({
    x1: line.x2,
    y1: line.y2,
    x2: line.x2 + Math.cos(a) * size,
    y2: line.y2 + Math.sin(a) * size,
  }));
}

/**
 * Geometry of a shape whose box is `box` and stroke `stroke` wide. Outlines
 * are inset by half the stroke so they stay inside the box.
 */
export function shapeGeometry(shape: Pick<ShapePlacement, "shape" | "direction" | "reverse">, box: Box, stroke: number): ShapeGeometry {
  if (shape.shape === "highlight") return { type: "highlight", box, stroke: 0 };
  if (shape.shape === "rect" || shape.shape === "ellipse") {
    const inset = Math.min(stroke / 2, box.width / 2, box.height / 2);
    return {
      type: shape.shape,
      stroke,
      box: { x: box.x + inset, y: box.y + inset, width: box.width - 2 * inset, height: box.height - 2 * inset },
    };
  }
  const [[fx1, fy1], [fx2, fy2]] = lineEndpoints(shape.direction, shape.reverse);
  const line = {
    x1: box.x + fx1 * box.width, y1: box.y + fy1 * box.height,
    x2: box.x + fx2 * box.width, y2: box.y + fy2 * box.height,
  };
  return { type: "lines", stroke, segments: shape.shape === "arrow" ? [line, ...arrowHead(line, stroke)] : [line] };
}

/**
 * How a line's direction changes when its page is turned 90° clockwise
 * (the box itself is moved by rotateBoxClockwise).
 */
export function rotateLineClockwise(direction: LineDirection = "h", reverse = false): { direction: LineDirection; reverse: boolean } {
  switch (direction) {
    case "h":    return { direction: "v", reverse };
    case "v":    return { direction: "h", reverse: !reverse };
    case "down": return { direction: "up", reverse: !reverse };
    case "up":   return { direction: "down", reverse };
  }
}
