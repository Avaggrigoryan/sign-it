"use client";

import type { RectPlacement } from "@/lib/types";
import type { Corner } from "@/components/SignatureBox";

interface Props {
  placement: RectPlacement;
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

/** A whiteout rectangle. The dashed outline is editor-only; the export is a plain fill. */
export default function RectBox({ placement, isSelected, onDragStart, onResizeStart, onDelete }: Props) {
  const { xPct, yPct, widthPct, heightPct, color } = placement;
  return (
    <div
      style={{
        position:    "absolute",
        left:        `${xPct * 100}%`,
        top:         `${yPct * 100}%`,
        width:       `${widthPct * 100}%`,
        height:      `${heightPct * 100}%`,
        background:  color,
        userSelect:  "none",
        // Below signatures and text, as in the export, so they can go on top.
        zIndex:      isSelected ? 9 : 6,
        touchAction: "none",
        cursor:      "move",
      }}
      className="group"
      onPointerDown={e => { e.stopPropagation(); onDragStart(e); }}
    >
      <div
        className={[
          "absolute inset-0 border pointer-events-none",
          isSelected ? "border-2 border-blue-500" : "border-dashed border-slate-400/70 group-hover:border-blue-400",
        ].join(" ")}
      />
      <button
        onPointerDown={e => { e.stopPropagation(); onDelete(); }}
        className={`delete-handle absolute -top-3 -right-3 z-30 w-6 h-6 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-sm leading-none flex items-center justify-center ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"} transition-all shadow-md`}
        aria-label="Remove whiteout"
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
