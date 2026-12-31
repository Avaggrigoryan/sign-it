"use client";

import "@fontsource/dancing-script/400.css";
import "@fontsource/great-vibes/400.css";
import "@fontsource/caveat/400.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deleteSavedSignature, listSavedSignatures, type LibrarySignature } from "@/lib/storage";
import { PHONE_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { getPixelKernels } from "@/lib/pixels";

export type SignatureChoice =
  | { type: "session"; index: number }
  | { type: "library"; sig: LibrarySignature }
  | { type: "new"; blob: Blob; name: string; remember: boolean };

export interface SessionSignature {
  /** Position in the editor's list of images, passed back on choosing */
  index: number;
  name: string;
  url: string;
  libraryId?: string;
}

export type SignatureMode = "signature" | "initials";

interface Props {
  /** Signatures or initials: what is drawn, typed and listed */
  mode?: SignatureMode;
  /** Already in this document, of this mode */
  sessionSignatures: SessionSignature[];
  onChoose: (choice: SignatureChoice) => void;
  onSaveToLibrary: (index: number) => void;
  onClose: () => void;
}

type Tab = "saved" | "draw" | "type" | "upload";

const INK = [
  { value: "#111827", label: "Black" },
  { value: "#1d3a8a", label: "Blue" },
];

const HANDWRITING_FONTS = [
  { family: "Dancing Script", size: 1 },
  { family: "Great Vibes", size: 1.1 },
  { family: "Caveat", size: 1.05 },
];

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error("encode failed"))), "image/png"),
  );
}

/** Crops a canvas to its non-transparent pixels plus a small margin. */
async function trimCanvas(source: HTMLCanvasElement, margin = 8): Promise<HTMLCanvasElement | null> {
  const ctx = source.getContext("2d")!;
  const { width, height } = source;
  const kernels = await getPixelKernels();
  const bounds = kernels.alphaBounds(ctx.getImageData(0, 0, width, height).data, width, height, 8);
  if (!bounds) return null;
  const minX = Math.max(0, bounds.minX - margin), minY = Math.max(0, bounds.minY - margin);
  const maxX = Math.min(width - 1, bounds.maxX + margin), maxY = Math.min(height - 1, bounds.maxY + margin);
  const out = document.createElement("canvas");
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;
  out.getContext("2d")!.drawImage(source, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

export default function SignatureModal({ mode = "signature", sessionSignatures, onChoose, onSaveToLibrary, onClose }: Props) {
  const noun = mode === "initials" ? "initials" : "signature";
  const nouns = mode === "initials" ? "initials" : "signatures";
  const [library, setLibrary] = useState<LibrarySignature[] | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  const [remember, setRemember] = useState(true);
  const [ink, setInk] = useState(INK[0].value);

  useEffect(() => {
    let cancelled = false;
    listSavedSignatures(mode).then(list => { if (!cancelled) setLibrary(list); });
    return () => { cancelled = true; };
  }, [mode]);

  const libraryUrls = useMemo<Record<string, string>>(
    () => Object.fromEntries((library ?? []).map(s => [s.id, URL.createObjectURL(s.blob)])),
    [library],
  );
  useEffect(() => () => Object.values(libraryUrls).forEach(u => URL.revokeObjectURL(u)), [libraryUrls]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Library entries already in this document are listed once, under the document.
  const inSession = new Set(sessionSignatures.map(s => s.libraryId).filter(Boolean));
  const otherSaved = (library ?? []).filter(s => !inSession.has(s.id));
  const hasSaved = sessionSignatures.length > 0 || otherSaved.length > 0;
  // Open on "Saved" when there is something to pick; otherwise go straight to drawing.
  const activeTab: Tab = tab ?? (hasSaved ? "saved" : "draw");

  async function removeFromLibrary(id: string) {
    await deleteSavedSignature(id);
    setLibrary(l => (l ?? []).filter(s => s.id !== id));
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "saved", label: "Saved" },
    { id: "draw", label: "Draw" },
    { id: "type", label: "Type" },
    { id: "upload", label: "Upload" },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm sm:p-3"
      onPointerDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Add ${mode === "initials" ? "initials" : "a signature"}`}
        className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl p-4 sm:p-5 pb-safe flex flex-col gap-4 w-full sm:max-w-xl max-h-[96dvh] sm:max-h-[92dvh] overflow-y-auto overscroll-contain"
        onPointerDown={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-800">{mode === "initials" ? "Add initials" : "Add a signature"}</h2>
          <button onClick={onClose} aria-label="Close" className="tap -my-2 -mr-2 px-2 text-slate-400 hover:text-slate-700 text-lg leading-none">×</button>
        </div>

        <div role="tablist" className="grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1">
          {tabs.map(t => (
            <button
              key={t.id}
              role="tab"
              aria-selected={activeTab === t.id}
              onClick={() => setTab(t.id)}
              className={[
                "tap rounded-md py-2 sm:py-1.5 text-xs font-bold transition-colors",
                activeTab === t.id ? "bg-white text-blue-700 shadow-sm" : "text-slate-500 hover:text-slate-700",
              ].join(" ")}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeTab === "saved" && (
          <div className="flex flex-col gap-4">
            {!hasSaved && (
              <p className="text-xs text-slate-500 text-center py-6">
                No saved {nouns} yet. Draw, type or upload {mode === "initials" ? "them" : "one"} — {mode === "initials" ? "they" : "it"} will be remembered on this device.
              </p>
            )}
            {sessionSignatures.length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">In this document</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {sessionSignatures.map(s => (
                    <div key={s.index} className="relative group">
                      <button
                        onClick={() => onChoose({ type: "session", index: s.index })}
                        className="w-full h-24 flex items-center justify-center p-2 rounded-xl border-2 border-slate-200 hover:border-blue-400 hover:bg-blue-50 transition-all"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={s.url} alt={s.name} className="max-h-full max-w-full object-contain" />
                      </button>
                      {!s.libraryId && (
                        <button
                          onClick={() => onSaveToLibrary(s.index)}
                          className="absolute bottom-1 right-1 tap rounded-md bg-white/90 border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:text-blue-700"
                        >
                          Save
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
            {otherSaved.length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Saved on this device</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {otherSaved.map(s => (
                    <div key={s.id} className="relative">
                      <button
                        onClick={() => onChoose({ type: "library", sig: s })}
                        className="w-full h-24 flex items-center justify-center p-2 rounded-xl border-2 border-slate-200 hover:border-blue-400 hover:bg-blue-50 transition-all"
                      >
                        {libraryUrls[s.id] && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={libraryUrls[s.id]} alt={s.name} className="max-h-full max-w-full object-contain" />
                        )}
                      </button>
                      <button
                        onClick={() => removeFromLibrary(s.id)}
                        aria-label={`Forget ${s.name}`}
                        title="Remove from this device"
                        className="absolute -top-2 -right-2 tap-corner w-5 h-5 rounded-full bg-rose-500 text-white text-xs leading-none flex items-center justify-center shadow"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {activeTab === "draw" && (
          <DrawPad ink={ink} hint={`Draw your ${noun} here`} onDone={blob => onChoose({ type: "new", blob, name: `Drawn ${noun}`, remember })} />
        )}
        {activeTab === "type" && (
          <TypePad ink={ink} mode={mode} onDone={(blob, name) => onChoose({ type: "new", blob, name, remember })} />
        )}
        {activeTab === "upload" && (
          <UploadPad onDone={(blob, name) => onChoose({ type: "new", blob, name, remember })} />
        )}

        {activeTab !== "saved" && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
            {activeTab !== "upload" ? (
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">Ink</span>
                {INK.map(c => (
                  <button
                    key={c.value}
                    onClick={() => setInk(c.value)}
                    aria-label={c.label}
                    title={c.label}
                    className={[
                      "tap-swatch w-6 h-6 rounded-full border-2",
                      ink === c.value ? "border-blue-500 ring-2 ring-blue-200" : "border-white shadow-[0_0_0_1px_rgba(148,163,184,0.8)]",
                    ].join(" ")}
                    style={{ backgroundColor: c.value }}
                  />
                ))}
              </div>
            ) : <span />}
            <label className="tap flex items-center gap-2 text-xs font-medium text-slate-600 select-none">
              <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} className="accent-blue-600" />
              Remember on this device
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Draw ─────────────────────────────────────────────────────────────── */

function DrawPad({ ink, hint, onDone }: { ink: string; hint: string; onDone: (blob: Blob) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // A taller pad on phones, where the dialog is narrow.
  const isPhone = useMediaQuery(PHONE_QUERY);
  const padHeight = isPhone ? 600 : 400;
  const strokes = useRef<{ x: number; y: number }[][]>([]);
  const current = useRef<{ x: number; y: number }[] | null>(null);
  const [strokeCount, setStrokeCount] = useState(0);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = ink;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = canvas.width / 180;
    for (const stroke of [...strokes.current, ...(current.current ? [current.current] : [])]) {
      ctx.beginPath();
      if (stroke.length === 1) {
        ctx.arc(stroke[0].x, stroke[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fillStyle = ink;
        ctx.fill();
        continue;
      }
      ctx.moveTo(stroke[0].x, stroke[0].y);
      // Smooth through midpoints so fast strokes don't look jagged.
      for (let i = 1; i < stroke.length - 1; i++) {
        const mx = (stroke[i].x + stroke[i + 1].x) / 2;
        const my = (stroke[i].y + stroke[i + 1].y) / 2;
        ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, mx, my);
      }
      const last = stroke[stroke.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  }, [ink]);

  useEffect(() => { redraw(); }, [redraw, padHeight]);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = e.currentTarget;
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height };
  }

  async function done() {
    const trimmed = canvasRef.current && await trimCanvas(canvasRef.current);
    if (trimmed) onDone(await canvasToPng(trimmed));
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="relative rounded-xl border-2 border-dashed border-slate-300 bg-slate-50">
        <canvas
          ref={canvasRef}
          width={1200}
          height={padHeight}
          aria-label="Signature drawing area"
          className="w-full aspect-[2/1] md:aspect-[3/1] touch-none cursor-crosshair"
          onPointerDown={e => {
            e.currentTarget.setPointerCapture(e.pointerId);
            current.current = [point(e)];
            redraw();
          }}
          onPointerMove={e => {
            if (!current.current) return;
            current.current.push(point(e));
            redraw();
          }}
          onPointerUp={() => {
            if (current.current) strokes.current.push(current.current);
            current.current = null;
            setStrokeCount(strokes.current.length);
            redraw();
          }}
        />
        {strokeCount === 0 && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">
            {hint}
          </span>
        )}
        <div className="pointer-events-none absolute left-6 right-6 bottom-[22%] border-b border-slate-300" />
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-2">
          <button
            onClick={() => { strokes.current.pop(); setStrokeCount(strokes.current.length); redraw(); }}
            disabled={strokeCount === 0}
            className="tap rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-600"
          >
            Undo stroke
          </button>
          <button
            onClick={() => { strokes.current = []; setStrokeCount(0); redraw(); }}
            disabled={strokeCount === 0}
            className="tap rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 px-3 py-2 sm:py-1.5 text-xs font-semibold text-slate-600"
          >
            Clear
          </button>
        </div>
        <button
          onClick={done}
          disabled={strokeCount === 0}
          className="tap rounded-lg bg-blue-700 hover:bg-blue-600 disabled:bg-slate-200 disabled:text-slate-400 px-4 py-2.5 sm:py-2 text-xs font-bold text-white"
        >
          Use signature
        </button>
      </div>
    </div>
  );
}

/* ── Type ─────────────────────────────────────────────────────────────── */

/** "Anna Maria Petrosyan" → "AMP" (letters of any script). */
export function initialsOf(name: string): string {
  return name.trim().split(/[\s.\-]+/).map(w => [...w][0] ?? "").join("").toLocaleUpperCase();
}

function TypePad({ ink, mode, onDone }: { ink: string; mode: SignatureMode; onDone: (blob: Blob, name: string) => void }) {
  const [name, setName] = useState("");
  const [font, setFont] = useState(HANDWRITING_FONTS[0].family);

  // In initials mode a full name is shortened to its initials ("Anna Petrosyan" → "AP").
  const typed = mode === "initials" && /\s/.test(name.trim()) ? initialsOf(name) : name.trim();

  async function done() {
    const text = typed;
    if (!text) return;
    const f = HANDWRITING_FONTS.find(h => h.family === font)!;
    const size = Math.round(120 * f.size);
    // Characters the handwriting font lacks (e.g. Armenian) fall back to the text font.
    const cssFont = `${size}px "${f.family}", SignItText, sans-serif`;
    await document.fonts.load(cssFont, text).catch(() => undefined);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.font = cssFont;
    const width = Math.ceil(ctx.measureText(text).width) + size;
    canvas.width = width;
    canvas.height = Math.ceil(size * 1.8);
    ctx.font = cssFont;
    ctx.fillStyle = ink;
    ctx.textBaseline = "middle";
    ctx.fillText(text, size / 2, canvas.height / 2);
    const trimmed = await trimCanvas(canvas, 12);
    if (trimmed) onDone(await canvasToPng(trimmed), text);
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        autoFocus
        value={name}
        onChange={e => setName(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") done(); }}
        placeholder={mode === "initials" ? "Type your initials or full name" : "Type your name"}
        aria-label={mode === "initials" ? "Your initials" : "Your name"}
        className="rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-300"
      />
      <div className="grid gap-2">
        {HANDWRITING_FONTS.map(f => (
          <button
            key={f.family}
            onClick={() => setFont(f.family)}
            aria-pressed={font === f.family}
            className={[
              "h-16 rounded-xl border-2 px-4 text-left truncate transition-all",
              font === f.family ? "border-blue-500 bg-blue-50" : "border-slate-200 hover:border-slate-300",
            ].join(" ")}
            style={{ fontFamily: `"${f.family}", SignItText, sans-serif`, fontSize: `${30 * f.size}px`, color: ink }}
          >
            {typed || (mode === "initials" ? "YN" : "Your Name")}
          </button>
        ))}
      </div>
      <p className="text-[11px] text-slate-400">Letters these handwriting fonts don&apos;t include, such as Armenian, use the regular text font.</p>
      <div className="flex justify-end">
        <button
          onClick={done}
          disabled={!typed}
          className="tap rounded-lg bg-blue-700 hover:bg-blue-600 disabled:bg-slate-200 disabled:text-slate-400 px-4 py-2.5 sm:py-2 text-xs font-bold text-white"
        >
          Use signature
        </button>
      </div>
    </div>
  );
}

/* ── Upload ───────────────────────────────────────────────────────────── */

function UploadPad({ onDone }: { onDone: (blob: Blob, name: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string>("");
  const [removeWhite, setRemoveWhite] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    let url = "";
    (async () => {
      try {
        const blob = removeWhite ? await whiteToTransparent(file) : file;
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview(url);
        setError("");
      } catch {
        if (!cancelled) setError("This image couldn't be read. Please choose a PNG or JPEG.");
      }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [file, removeWhite]);

  async function done() {
    if (!file) return;
    const blob = removeWhite ? await whiteToTransparent(file) : file;
    onDone(blob, file.name.replace(/\.[^.]+$/, ""));
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col items-center justify-center gap-2 h-36 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 hover:border-blue-400 cursor-pointer text-center p-3">
        {preview
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={preview} alt="Signature preview" className="max-h-full max-w-full object-contain" />
          : <span className="text-sm text-slate-500">Choose a PNG or JPEG of your signature</span>}
        <input
          type="file"
          accept="image/png,image/jpeg"
          className="sr-only"
          onChange={e => {
            const f = e.target.files?.[0];
            if (f) setFile(f);
          }}
        />
      </label>
      <label className="tap flex items-center gap-2 text-xs font-medium text-slate-600 select-none">
        <input type="checkbox" checked={removeWhite} onChange={e => setRemoveWhite(e.target.checked)} className="accent-blue-600" />
        Make the white paper background transparent (for photos and scans)
      </label>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="flex justify-end">
        <button
          onClick={done}
          disabled={!file || Boolean(error)}
          className="tap rounded-lg bg-blue-700 hover:bg-blue-600 disabled:bg-slate-200 disabled:text-slate-400 px-4 py-2.5 sm:py-2 text-xs font-bold text-white"
        >
          Use signature
        </button>
      </div>
    </div>
  );
}

/**
 * Turns light paper pixels transparent, fading alpha across a soft band so
 * the ink keeps smooth edges, then crops to the ink.
 */
async function whiteToTransparent(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // Luminance above 225 becomes fully clear, below 160 stays opaque.
  (await getPixelKernels()).whiteToTransparent(img.data, 225, 160);
  ctx.putImageData(img, 0, 0);
  const trimmed = (await trimCanvas(canvas, 6)) ?? canvas;
  return canvasToPng(trimmed);
}
