import type { DateFormat } from "@/lib/dateFormat";

/** Position and size of anything placed on a page, relative to the page as displayed. */
export type PlacementBox = {
  id: string;
  /** 1-indexed position of the page in the document being edited */
  page: number;
  /** Distance from the left edge of the page as a percentage [0-1] */
  xPct: number;
  /** Distance from the top edge of the page as a percentage [0-1] */
  yPct: number;
  /** Width of the placement box as a percentage [0-1] */
  widthPct: number;
  /** Height of the placement box as a percentage [0-1] */
  heightPct: number;
};

/** A signature, initials or image placed on a specific PDF page. */
export type SignaturePlacement = PlacementBox & {
  kind?: "signature";
  /** 0-based index into the editor's images (signatures, initials and pictures) */
  sigIndex: number;
};

export type TextFont = "sans" | "serif";
export type StampKind = "check" | "cross" | "dot";

/** A block of free text placed on a specific PDF page. */
export type TextPlacement = PlacementBox & {
  kind: "text";
  /** The text itself; lines are separated by "\n" */
  text: string;
  /** Font size as a fraction of the displayed page height [0-1] */
  fontSizePct: number;
  /** Text colour as "#rrggbb" */
  color: string;
  font?: TextFont;
  bold?: boolean;
  underline?: boolean;
  /** Set for boxes created with "Add Date": the picked day and how it's shown. Editor-only. */
  date?: { iso: string; format: DateFormat };
  /** Set for checkmark stamps; the text is the stamp's glyph. Editor-only. */
  stamp?: StampKind;
};

/** An opaque rectangle, e.g. whiteout covering part of the page. */
export type RectPlacement = PlacementBox & {
  kind: "rect";
  /** Fill colour as "#rrggbb" */
  color: string;
};

export type ShapeKind = "rect" | "ellipse" | "line" | "arrow" | "highlight";
/**
 * Which way a line or arrow runs across its box: left→right, top→bottom,
 * top-left→bottom-right or bottom-left→top-right (reversed when `reverse`).
 */
export type LineDirection = "h" | "v" | "down" | "up";

/** An outline, line, arrow or translucent highlight. */
export type ShapePlacement = PlacementBox & {
  kind: "shape";
  shape: ShapeKind;
  /** Stroke (or highlight) colour as "#rrggbb" */
  color: string;
  /** Stroke width as a fraction of the displayed page height [0-1]; unused by highlights */
  strokePct: number;
  /** Lines and arrows only; default "h" */
  direction?: LineDirection;
  /** Lines and arrows only: run the other way (the arrowhead is at the end) */
  reverse?: boolean;
};

export type Placement = SignaturePlacement | TextPlacement | RectPlacement | ShapePlacement;

/** What a placed image is: a signature, initials, or any other picture (logo, stamp, seal). */
export type AssetKind = "signature" | "initials" | "image";

/** One page of the document being edited, taken from one of the source PDFs. */
export type PageRef = {
  id: string;
  /** 0-based index into the source PDFs (0 is the main document) */
  doc: number;
  /** 0-based page index within that source PDF */
  index: number;
  /** Extra clockwise rotation applied on top of the page's own rotation */
  rotation: 0 | 90 | 180 | 270;
};

export type FormValue = string | boolean;

/** Everything needed to produce the exported PDF, apart from the files themselves. */
export type SignPayload = {
  placements: SignaturePlacement[];
  texts: TextPlacement[];
  rects?: RectPlacement[];
  shapes?: ShapePlacement[];
  /** Page order; omitted means the main document's pages, unchanged */
  pages?: PageRef[];
  /** Values typed into the main document's own form fields, by field name */
  formValues?: Record<string, FormValue>;
  /** Flatten the form so its fields can no longer be edited */
  flattenForm?: boolean;
  simulateScan: boolean;
};
