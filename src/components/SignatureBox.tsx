"use client";

import type { SignaturePlacement } from "@/lib/types";

export type Corner = "nw" | "ne" | "sw" | "se";

interface Props {
  placement: SignaturePlacement;
  sigUrl: string;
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

export default function SignatureBox({
  placement,
  sigUrl,
  isSelected,
  onDragStart,
  onResizeStart,
  onDelete,
}: Props) {
  const { xPct, yPct, widthPct, heightPct } = placement;

  return (
    <div
      style={{
        position:     "absolute",
        left:         `${xPct * 100}%`,
        top:          `${yPct * 100}%`,
        width:        `${widthPct * 100}%`,
        height:       `${heightPct * 100}%`,
        userSelect:   "none",
        zIndex:       isSelected ? 20 : 10,
        willChange:   "transform",
        backfaceVisibility: "hidden",
        touchAction:  "none",
      }}
      className="group"
      onPointerDown={(e) => {
        e.stopPropagation();
        onDragStart(e);
      }}
    >
      {/* Border ring */}
      <div
        className={[
          "absolute inset-0 border-2 rounded pointer-events-none transition-all duration-150",
          isSelected
            ? "border-blue-500 shadow-[0_0_0_3px_rgba(37,99,235,0.15)]"
            : "border-blue-400/50 group-hover:border-blue-400/90",
        ].join(" ")}
      />

      {/* Signature image */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={sigUrl}
        alt="Signature"
        draggable={false}
        className="absolute inset-0 w-full h-full object-contain pointer-events-none"
        style={{ cursor: "grab" }}
      />

      {/* Delete button */}
      <button
        onPointerDown={(e) => { e.stopPropagation(); onDelete(); }}
        className={`delete-handle absolute -top-3 -right-3 z-30 w-6 h-6 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-sm leading-none flex items-center justify-center ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"} transition-all shadow-md active:scale-95`}
        aria-label="Remove signature"
      >
        ×
      </button>

      {/* Corner resize handles */}
      {CORNERS.map(({ corner, style, cursor }) => (
        <div
          key={corner}
          style={{ ...style, position: "absolute", cursor, touchAction: "none" }}
          className={`resize-handle bg-blue-600 border-2 border-white rounded-sm ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"} transition-opacity shadow-sm`}
          onPointerDown={(e) => {
            e.stopPropagation();
            onResizeStart(e, corner);
          }}
        />
      ))}
    </div>
  );
}
