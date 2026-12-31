"use client";

import { useEffect, useRef } from "react";
import type { TextPlacement } from "@/lib/types";
import { TEXT_LINE_HEIGHT } from "@/lib/pdfPlacement";
import type { Corner } from "@/components/SignatureBox";
import { CSS_FONT_FAMILY } from "@/lib/fonts";

export const TEXT_PLACEHOLDER = "Type here…";

interface Props {
  placement: TextPlacement;
  /** Rendered page height in CSS pixels, used to turn fontSizePct into pixels */
  pageHeightPx: number;
  isSelected: boolean;
  isEditing: boolean;
  onDragStart: (e: React.PointerEvent) => void;
  onResizeStart: (e: React.PointerEvent, corner: Corner) => void;
  onDelete: () => void;
  onStartEdit: () => void;
  onChangeText: (text: string) => void;
  onEndEdit: () => void;
  /**
   * Type directly in the box (default). When false, the text is typed
   * elsewhere (the phone editing bar) and the box just shows it live.
   */
  editInPlace?: boolean;
}

// The ring sits 4px outside the text so it doesn't touch the glyphs; the
// handles are centred on the ring's corners.
const CORNERS: { corner: Corner; style: React.CSSProperties; cursor: string }[] = [
  { corner: "nw", style: { top: -9, left: -9 },     cursor: "nw-resize" },
  { corner: "ne", style: { top: -9, right: -9 },    cursor: "ne-resize" },
  { corner: "sw", style: { bottom: -9, left: -9 },  cursor: "sw-resize" },
  { corner: "se", style: { bottom: -9, right: -9 }, cursor: "se-resize" },
];

export default function TextBox({
  placement,
  pageHeightPx,
  isSelected,
  isEditing,
  onDragStart,
  onResizeStart,
  onDelete,
  onStartEdit,
  onChangeText,
  onEndEdit,
  editInPlace = true,
}: Props) {
  const { xPct, yPct, widthPct, heightPct, text, fontSizePct, color } = placement;
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const typingHere = isEditing && editInPlace;

  useEffect(() => {
    if (!typingHere) return;
    const el = textareaRef.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [typingHere]);

  const { font, bold, underline, stamp } = placement;
  const textStyle: React.CSSProperties = {
    fontFamily: CSS_FONT_FAMILY[stamp ? "sans" : (font ?? "sans")],
    fontWeight: bold && !stamp ? 700 : 400,
    // Underline from the font's own metrics, which is what the export uses.
    textDecorationLine:      underline && !stamp ? "underline" : "none",
    textDecorationThickness: "from-font",
    textUnderlinePosition:   "from-font",
    fontSize:   `${fontSizePct * pageHeightPx}px`,
    lineHeight: TEXT_LINE_HEIGHT,
    color,
    whiteSpace: "pre",
    margin:     0,
    padding:    0,
  };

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
        touchAction:  "none",
        cursor:       isEditing ? "text" : "move",
      }}
      className="group"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (!isEditing) onDragStart(e);
      }}
      onDoubleClick={(e) => { e.stopPropagation(); onStartEdit(); }}
    >
      {/* Border ring */}
      <div
        className={[
          "absolute -inset-1 border-2 rounded pointer-events-none transition-all duration-150",
          isEditing
            ? "border-blue-500 border-dashed"
            : isSelected
              ? "border-blue-500 shadow-[0_0_0_3px_rgba(37,99,235,0.15)]"
              : "border-transparent group-hover:border-blue-400/70",
        ].join(" ")}
      />

      {/* Move handle: lets the box be dragged while typing (even before any
          text is entered). preventDefault keeps focus in the textarea. */}
      {isEditing && (
        <div
          role="button"
          aria-label="Move text box"
          title="Drag to move"
          className="absolute -top-8 left-[-4px] z-30 flex items-center gap-1 h-6 px-1.5 rounded-md bg-blue-600 text-white text-[10px] font-bold shadow-md cursor-move select-none"
          style={{ touchAction: "none" }}
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDragStart(e);
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="5 9 2 12 5 15" />
            <polyline points="9 5 12 2 15 5" />
            <polyline points="15 19 12 22 9 19" />
            <polyline points="19 9 22 12 19 15" />
            <line x1="2" y1="12" x2="22" y2="12" />
            <line x1="12" y1="2" x2="12" y2="22" />
          </svg>
          Move
        </div>
      )}

      {typingHere ? (
        <textarea
          ref={textareaRef}
          value={text}
          placeholder={TEXT_PLACEHOLDER}
          wrap="off"
          spellCheck={false}
          aria-label="Text box content"
          onPointerDown={(e) => e.stopPropagation()}
          onChange={(e) => onChangeText(e.target.value)}
          onBlur={onEndEdit}
          onKeyDown={(e) => {
            if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          className="absolute inset-0 w-full h-full bg-transparent border-0 outline-none resize-none overflow-hidden placeholder:text-slate-400"
          style={{ ...textStyle, userSelect: "text" }}
        />
      ) : (
        <div className="absolute inset-0 pointer-events-none" style={textStyle}>
          {text || (isEditing ? <span className="text-slate-400">{TEXT_PLACEHOLDER}</span> : null)}
        </div>
      )}

      {!isEditing && (
        <>
          {/* Delete button */}
          <button
            onPointerDown={(e) => { e.stopPropagation(); onDelete(); }}
            className={`delete-handle absolute -top-4 -right-4 z-30 w-6 h-6 rounded-full bg-rose-500 hover:bg-rose-400 text-white text-sm leading-none flex items-center justify-center ${isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"} transition-all shadow-md active:scale-95`}
            aria-label="Remove text"
          >
            ×
          </button>

          {/* Corner resize handles — scale the font */}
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
        </>
      )}
    </div>
  );
}
