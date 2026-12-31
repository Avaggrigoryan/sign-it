"use client";

import type { ShapePlacement } from "@/lib/types";
import type { Corner } from "@/components/SignatureBox";
import { HIGHLIGHT_OPACITY, shapeGeometry, SHAPE_LABELS } from "@/lib/shapes";

interface Props {
  placement: ShapePlacement;
  pageSizePx: { width: number; height: number };
  isSelected: boolean;
  onDragStart: (e: React.PointerEvent) => void;
  onResizeStart: (e: React.PointerEvent, corner: Corner) => void;
  onDelete: () => void;
}

const CORNERS: { corner: Corner; style: React.CSSProperties; cursor: string }[] = [
  { corner: "nw", style: { top: -5, left: -5 },     cursor: "nw-resize" },
  { corner: "ne", style: { top: -5, right: -5 },    cursor: "ne-resize" },
  { corner: "sw", style: { bottom: -5, left: -5 },  cursor: "sw-resize" },
  { corner: "se", style: { bottom: -5, right: -5 }, cursor: "se-resize" },
];

/**
 * An outline, line, arrow or highlight. Drawn from the same geometry as the
 * export (src/lib/shapes.ts), in CSS pixels, so the preview matches the PDF.
 */
export default function ShapeBox({ placement, pageSizePx, isSelected, onDragStart, onResizeStart, onDelete }: Props) {
  const { xPct, yPct, widthPct, heightPct, color } = placement;
  const w = widthPct * pageSizePx.width;
  const h = heightPct * pageSizePx.height;
  const geometry = shapeGeometry(placement, { x: 0, y: 0, width: w, height: h }, placement.strokePct * pageSizePx.height);
  const isHighlight = placement.shape === "highlight";

  return (
    <div
      style={{
        position:    "absolute",
        left:        `${xPct * 100}%`,
        top:         `${yPct * 100}%`,
        width:       `${widthPct * 100}%`,
        height:      `${heightPct * 100}%`,
        userSelect:  "none",
        // Highlights sit under signatures and text, as in the export; strokes on top.
        zIndex:      isSelected ? 21 : isHighlight ? 7 : 15,
        touchAction: "none",
        cursor:      "move",
      }}
      className="group"
      aria-label={SHAPE_LABELS[placement.shape]}
      onPointerDown={e => { e.stopPropagation(); onDragStart(e); }}
    >
      <svg width={w} height={h} className="absolute inset-0 overflow-visible pointer-events-none" aria-hidden>
        {geometry.type === "highlight" && (
          <rect x={0} y={0} width={w} height={h} fill={color} opacity={HIGHLIGHT_OPACITY} style={{ mixBlendMode: "multiply" }} />
        )}
        {geometry.type === "rect" && (
          <rect {...rectProps(geometry.box)} fill="none" stroke={color} strokeWidth={geometry.stroke} />
        )}
        {geometry.type === "ellipse" && (
          <ellipse
            cx={geometry.box.x + geometry.box.width / 2}
            cy={geometry.box.y + geometry.box.height / 2}
            rx={Math.max(0, geometry.box.width / 2)}
            ry={Math.max(0, geometry.box.height / 2)}
            fill="none" stroke={color} strokeWidth={geometry.stroke}
          />
        )}
        {geometry.type === "lines" && geometry.segments.map((s, i) => (
          <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={color} strokeWidth={geometry.stroke} strokeLinecap="round" />
        ))}
      </svg>
      <div
        className={[
          "absolute inset-0 pointer-events-none rounded-sm",
          isSelected ? "border-2 border-blue-500" : "border border-dashed border-transparent group-hover:border-blue-400",
        ].join(" ")}
      />
      <button
        onPointerDown={e => { e.stopPropagation(); onDelete(); }}
        className={`delete-handle absolute -top-3 -right-3 z-30 w-6 h-6 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-sm leading-none flex items-center justify-center ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"} transition-all shadow-md`}
        aria-label={`Remove ${SHAPE_LABELS[placement.shape].toLowerCase()}`}
      >
        ×
      </button>
      {CORNERS.map(({ corner, style, cursor }) => (
        <div
          key={corner}
          style={{ ...style, position: "absolute", cursor, touchAction: "none" }}
          className={`resize-handle bg-blue-600 border-2 border-white rounded-sm shadow-sm transition-opacity ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
          onPointerDown={e => { e.stopPropagation(); onResizeStart(e, corner); }}
        />
      ))}
    </div>
  );
}

function rectProps(b: { x: number; y: number; width: number; height: number }) {
  return { x: b.x, y: b.y, width: Math.max(0, b.width), height: Math.max(0, b.height) };
}
