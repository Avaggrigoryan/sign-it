"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  AssetKind, FormValue, LineDirection, PageRef, Placement, RectPlacement, ShapeKind, ShapePlacement,
  SignaturePlacement, SignPayload, StampKind, TextPlacement,
} from "@/lib/types";
import SignatureBox, { type Corner } from "@/components/SignatureBox";
import TextBox, { TEXT_PLACEHOLDER } from "@/components/TextBox";
import RectBox from "@/components/RectBox";
import ShapeBox from "@/components/ShapeBox";
import { usePdfUnlock } from "@/components/PasswordDialog";
import FormLayer, { widgetsFromAnnotations, type FormWidget } from "@/components/FormLayer";
import PageThumbnails from "@/components/PageThumbnails";
import SignatureModal, { type SignatureChoice, type SignatureMode } from "@/components/SignatureModal";
import CopyToPagesDialog from "@/components/CopyToPagesDialog";
import {
  CalendarIcon, ChevronLeftIcon, ChevronRightIcon, CopyIcon, DownloadIcon, FileIcon, FormIcon,
  HighlightIcon, ImageIcon, InitialsIcon, ScanIcon, ShapeIcon, SignatureIcon, TextIcon, TrashIcon, UndoIcon,
  WhiteoutIcon,
} from "@/components/icons";
import {
  MAX_TEXT_LENGTH,
  TEXT_LINE_HEIGHT,
  clampPlacementToPage,
  clampTextToPage,
  resizeFreePlacement,
  resizePlacement,
} from "@/lib/pdfPlacement";
import { DATE_FORMATS, DEFAULT_DATE_FORMAT, formatDate, todayIso, type DateFormat } from "@/lib/dateFormat";
import { cssFont } from "@/lib/fonts";
import { isIdentityPageOrder, nextRotation, remapPlacements, rotateBoxClockwise } from "@/lib/pageModel";
import { snapBox } from "@/lib/snap";
import { rotateLineClockwise, SHAPE_LABELS } from "@/lib/shapes";
import { getPdfjs, openPdfjsDocument } from "@/lib/pdfjs";
import type { ExportProgress } from "@/lib/browserExport";
import { saveSession, saveSignature, type SessionState } from "@/lib/storage";
import { PHONE_QUERY, useMediaQuery } from "@/lib/useMediaQuery";

/* ── Public types ─────────────────────────────────────────────────────── */

export type EditorSource = { id: string; name: string; blob: Blob };
/** An image that can be placed: a signature, initials or any picture. Older sessions have no kind: signatures. */
export type EditorSignature = { id: string; name: string; blob: Blob; libraryId?: string; kind?: AssetKind };
export type EditorInit = {
  sources: EditorSource[];
  signatures: EditorSignature[];
  state?: SessionState;
  /** Shown once the editor opens */
  notice?: string;
};

interface Props {
  init: EditorInit;
  onBack: () => void;
}

/* ── Internal types & constants ───────────────────────────────────────── */

type SigAsset = EditorSignature & { url: string };
type Snapshot = { placements: Placement[]; pages: PageRef[] };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PdfDoc = any;

interface DragState {
  id: string;
  startMouseX: number;
  startMouseY: number;
  startScrollX: number;
  startScrollY: number;
  startX: number;
  startY: number;
  overlayWidth: number;
  overlayHeight: number;
}

interface ResizeState extends DragState {
  corner: Corner;
  startW: number;
  startH: number;
  /** null resizes freely (whiteout) */
  aspect: number | null;
  /** Font size when the gesture started (text boxes only) */
  startFontSizePct?: number;
}

const MIN_SIZE = 12;
/** pdf.js viewport scale at 100% zoom: one PDF point is 1.5 CSS pixels. */
const BASE_SCALE = 1.5;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
/** Default width, at 100% zoom, of a newly placed image of each kind. */
const DEFAULT_IMAGE_WIDTH_PX: Record<AssetKind, number> = { signature: 200, initials: 80, image: 160 };
const FALLBACK_SIGNATURE_ASPECT = 2.5;
const DEFAULT_TEXT_SIZE_PT = 12;
const DEFAULT_STAMP_SIZE_PT = 14;
const MIN_TEXT_SIZE_PT = 4;
const MAX_TEXT_SIZE_PT = 200;
const HISTORY_LIMIT = 50;
const SNAP_PX = 6;
const PAGE_PADDING = 24;
const PHONE_PAGE_PADDING = 12;
const MAX_CANVAS_PIXELS = 12_000_000;
const TEXT_COLORS = [
  { value: "#000000", label: "Black" },
  { value: "#1d3a8a", label: "Blue" },
  { value: "#b91c1c", label: "Red" },
  { value: "#15803d", label: "Green" },
];
const HIGHLIGHT_COLORS = [
  { value: "#facc15", label: "Yellow" },
  { value: "#86efac", label: "Green" },
  { value: "#f9a8d4", label: "Pink" },
  { value: "#93c5fd", label: "Blue" },
];
const STROKE_WIDTHS_PT = [1, 2, 4];
const DEFAULT_STROKE_PT = 2;
const SHAPE_TOOLS: { shape: Exclude<ShapeKind, "highlight">; glyph: string }[] = [
  { shape: "rect", glyph: "▭" },
  { shape: "ellipse", glyph: "◯" },
  { shape: "line", glyph: "╱" },
  { shape: "arrow", glyph: "↗" },
];
const LINE_DIRECTIONS: { direction: LineDirection; glyph: string; label: string }[] = [
  { direction: "h", glyph: "―", label: "Horizontal" },
  { direction: "v", glyph: "|", label: "Vertical" },
  { direction: "down", glyph: "╲", label: "Diagonal down" },
  { direction: "up", glyph: "╱", label: "Diagonal up" },
];
const ASSET_LABELS: Record<AssetKind, string> = { signature: "Signature", initials: "Initials", image: "Image" };
const STAMPS: { kind: StampKind; glyph: string; label: string }[] = [
  { kind: "check", glyph: "✓", label: "Checkmark" },
  { kind: "cross", glyph: "✗", label: "Cross" },
  { kind: "dot",   glyph: "●", label: "Dot" },
];

const isText = (p: Placement): p is TextPlacement => p.kind === "text";
const isRect = (p: Placement): p is RectPlacement => p.kind === "rect";
const isShape = (p: Placement): p is ShapePlacement => p.kind === "shape";
const isSig  = (p: Placement): p is SignaturePlacement => p.kind === undefined || p.kind === "signature";
const assetKind = (s: EditorSignature | undefined): AssetKind => s?.kind ?? "signature";

let measureCtx: CanvasRenderingContext2D | null = null;

/** Size in CSS pixels of a text placement's content rendered at `fontPx`. */
function measureText(p: TextPlacement, fontPx: number): { width: number; height: number } {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  const lines = (p.text || TEXT_PLACEHOLDER).split("\n");
  let width = 0;
  if (measureCtx) {
    measureCtx.font = cssFont(p, fontPx);
    for (const line of lines) width = Math.max(width, measureCtx.measureText(line).width);
  } else {
    width = Math.max(...lines.map(l => l.length)) * fontPx * 0.6;
  }
  // A little slack so the caret fits at the end of the longest line.
  return { width: width + fontPx * 0.15, height: lines.length * fontPx * TEXT_LINE_HEIGHT };
}

/** Recomputes a text box's size from its content, font and size. */
function fitText(p: TextPlacement, pageSizePx: { width: number; height: number }): TextPlacement {
  if (pageSizePx.width === 0 || pageSizePx.height === 0) return p;
  const { width, height } = measureText(p, p.fontSizePct * pageSizePx.height);
  return clampTextToPage({ ...p, widthPct: width / pageSizePx.width, heightPct: height / pageSizePx.height });
}

/** Width available for the page inside the scroll container, excluding its padding. */
function availableWidth(container: HTMLElement | null): number {
  if (!container) return 0;
  const style = getComputedStyle(container);
  return container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
}

function imageAspect(blob: Blob): Promise<number> {
  return createImageBitmap(blob)
    .then(b => { const a = b.width > 0 && b.height > 0 ? b.width / b.height : FALLBACK_SIGNATURE_ASPECT; b.close(); return a; })
    .catch(() => FALLBACK_SIGNATURE_ASPECT);
}

function describe(p: Placement, asset: (i: number) => EditorSignature | undefined): string {
  if (isRect(p)) return "Whiteout";
  if (isShape(p)) return SHAPE_LABELS[p.shape];
  if (isText(p)) {
    if (p.stamp) return STAMPS.find(s => s.kind === p.stamp)?.label ?? "Mark";
    return `${p.date ? "Date" : "Text"} “${p.text.split("\n")[0] || "…"}”`;
  }
  const a = asset(p.sigIndex);
  return `${ASSET_LABELS[assetKind(a)]} (${a?.name ?? "?"})`;
}

const toolBtn =
  "tap flex items-center justify-center gap-1.5 w-full py-2.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 disabled:bg-slate-100 disabled:border-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-xs font-bold text-blue-700 transition-colors";
const smallBtn =
  "tap flex items-center justify-center gap-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 px-2 py-1.5 text-xs font-semibold text-slate-600 transition-colors disabled:opacity-40";
const toggleBtn = (on: boolean) =>
  [
    "tap h-7 min-w-7 px-2 rounded-md border text-xs font-bold transition-colors",
    on ? "bg-blue-600 border-blue-600 text-white" : "bg-white border-slate-200 text-slate-600 hover:border-slate-300",
  ].join(" ");

/* ── Component ────────────────────────────────────────────────────────── */

export default function PdfEditor({ init, onBack }: Props) {
  const canvasRef          = useRef<HTMLCanvasElement>(null);
  const overlayRef         = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const docsRef            = useRef<(PdfDoc | undefined)[]>([]);
  const loadingRef         = useRef<Set<string>>(new Set());
  const renderTaskRef      = useRef<PdfDoc>(null);
  const renderTokenRef     = useRef(0);
  const dragState          = useRef<DragState | null>(null);
  const resizeState        = useRef<ResizeState | null>(null);
  const placementsRef      = useRef<Placement[]>(init.state?.placements ?? []);
  const pagesRef           = useRef<PageRef[]>(init.state?.pages ?? []);
  const historyRef         = useRef<Snapshot[]>([]);
  const gestureSnapshot    = useRef<Placement[] | null>(null);
  const editSnapshot       = useRef<Placement[] | null>(null);
  const editingIdRef       = useRef<string | null>(null);
  const clipboardRef       = useRef<Placement | null>(null);
  const nudgingRef         = useRef(false);
  const autoFitDone        = useRef(false);
  const urlsRef            = useRef<string[]>([]);
  const pageWrapRef        = useRef<HTMLDivElement>(null);
  const touchPoints        = useRef(new Map<number, { x: number; y: number }>());
  const imageInputRef      = useRef<HTMLInputElement>(null);
  const pinchRef           = useRef<{
    startDist: number; startZoom: number; zoom: number;
    cx: number; cy: number; fx: number; fy: number; committed: boolean;
  } | null>(null);

  const [sources,      setSources]      = useState<EditorSource[]>(init.sources);
  const [docsVersion,  setDocsVersion]  = useState(0);
  const [pages,        setPages]        = useState<PageRef[]>(init.state?.pages ?? []);
  const [currentPage,  setCurrentPage]  = useState(init.state?.currentPage ?? 1);
  const [zoom,         setZoom]         = useState(1);
  const [pageSize,     setPageSize]     = useState({ width: 0, height: 0 });
  const [baseSize,     setBaseSize]     = useState({ width: 0, height: 0 });
  const [isRendering,  setIsRendering]  = useState(true);
  const [pdfError,     setPdfError]     = useState("");
  const [notice,       setNotice]       = useState(init.notice ?? "");
  const [placements,   setPlacements]   = useState<Placement[]>(init.state?.placements ?? []);
  const [selectedId,   setSelectedId]   = useState<string | null>(null);
  const [editingId,    setEditingId]    = useState<string | null>(null);
  const [history,      setHistory]      = useState<Snapshot[]>([]);
  const [signatures,   setSignatures]   = useState<SigAsset[]>(() =>
    init.signatures.map(s => ({ ...s, url: URL.createObjectURL(s.blob) })),
  );
  const [sigAspects,   setSigAspects]   = useState<Record<string, number>>({});
  const [formValues,   setFormValues]   = useState<Record<string, FormValue>>(init.state?.formValues ?? {});
  const [formFieldCount, setFormFieldCount] = useState(0);
  const [mainPageCount, setMainPageCount] = useState(0);
  const [widgets,      setWidgets]      = useState<FormWidget[]>([]);
  const [flattenForm,  setFlattenForm]  = useState(init.state?.flattenForm ?? false);
  const [simulateScan, setSimulateScan] = useState(init.state?.simulateScan ?? false);
  const [textColor,    setTextColor]    = useState(TEXT_COLORS[0].value);
  const [dateFormat,   setDateFormat]   = useState<DateFormat>(DEFAULT_DATE_FORMAT);
  const [fontSizeInput, setFontSizeInput] = useState("");
  const [pageInput,    setPageInput]    = useState("");
  const [sigModal,     setSigModal]     = useState<SignatureMode | null>(null);
  const [copyOpen,     setCopyOpen]     = useState(false);
  const [placingStamp, setPlacingStamp] = useState<StampKind | null>(null);
  const [showPages,    setShowPages]    = useState(false);
  const [sheet,        setSheet]        = useState<"more" | "tools" | null>(null);
  const [shapeColor,   setShapeColor]   = useState(TEXT_COLORS[2].value);
  const [highlightColor, setHighlightColor] = useState(HIGHLIGHT_COLORS[0].value);
  const { prepare: preparePdf, dialog: passwordDialog } = usePdfUnlock();
  const [lastStamp,    setLastStamp]    = useState<StampKind>("check");
  const [lastExport,   setLastExport]   = useState<File | null>(null);
  const isPhone = useMediaQuery(PHONE_QUERY);
  const [guides,       setGuides]       = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const [exporting,    setExporting]    = useState<ExportProgress | null>(null);
  const [exportError,  setExportError]  = useState("");

  const scale = BASE_SCALE * zoom;
  const totalPages = pages.length;

  useEffect(() => { placementsRef.current = placements; }, [placements]);
  useEffect(() => { pagesRef.current = pages; }, [pages]);
  useEffect(() => { historyRef.current = history; }, [history]);
  useEffect(() => { editingIdRef.current = editingId; }, [editingId]);

  // Revoke signature preview URLs when the editor goes away.
  useEffect(() => { urlsRef.current = signatures.map(s => s.url); }, [signatures]);
  useEffect(() => () => urlsRef.current.forEach(u => URL.revokeObjectURL(u)), []);

  useEffect(() => {
    let cancelled = false;
    const missing = signatures.filter(s => sigAspects[s.id] === undefined);
    if (missing.length === 0) return;
    Promise.all(missing.map(async s => [s.id, await imageAspect(s.blob)] as const)).then(entries => {
      if (!cancelled) setSigAspects(a => ({ ...a, ...Object.fromEntries(entries) }));
    });
    return () => { cancelled = true; };
  }, [signatures, sigAspects]);

  // Start fetching the text fonts now so they're ready (and measurable) by
  // the time the first text box is added; boxes are re-measured on edit.
  useEffect(() => {
    for (const f of ["16px SignItText", "bold 16px SignItText", "16px SignItSerif", "bold 16px SignItSerif"]) {
      document.fonts.load(f).catch(() => undefined);
    }
  }, []);

  // The editor handles pinch-zoom itself (re-rendering the page sharply), so
  // stop the browser from zooming the whole UI, including the automatic zoom
  // iOS applies when focusing small text fields.
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!meta) return;
    const previous = meta.content;
    meta.content = `${previous.replace(/,\s*maximum-scale=[^,]*/g, "")}, maximum-scale=1`;
    return () => { meta.content = previous; };
  }, []);

  // ── Documents ────────────────────────────────────────────────────────

  const loadDoc = useCallback(async (source: EditorSource) => {
    return openPdfjsDocument(new Uint8Array(await source.blob.arrayBuffer()));
  }, []);

  useEffect(() => {
    sources.forEach((source, i) => {
      if (docsRef.current[i] || loadingRef.current.has(source.id)) return;
      loadingRef.current.add(source.id);
      loadDoc(source).then(async doc => {
        docsRef.current[i] = doc;
        if (i === 0) {
          setMainPageCount(doc.numPages);
          if (pagesRef.current.length === 0) {
            const initial = Array.from({ length: doc.numPages }, (_, index): PageRef => ({
              id: crypto.randomUUID(), doc: 0, index, rotation: 0,
            }));
            pagesRef.current = initial;
            setPages(initial);
          }
          // Counting form fields walks the whole document: don't hold up the first page for it.
          doc.getFieldObjects()
            .then((fields: Map<string, object[]> | null) => setFormFieldCount(fields?.size ?? 0))
            .catch(() => setFormFieldCount(0));
        }
        setDocsVersion(v => v + 1);
      }).catch(err => {
        console.error(err);
        if (i === 0) {
          setIsRendering(false);
          setPdfError("This PDF could not be opened. It may be corrupted or password protected.");
        }
      });
    });
  }, [sources, loadDoc]);

  useEffect(() => {
    const docs = docsRef.current;
    return () => { docs.forEach(d => d?.loadingTask.destroy()); };
  }, []);

  const getDoc = useCallback((i: number) => docsRef.current[i], []);

  // ── Rendering ────────────────────────────────────────────────────────

  const currentRef = pages[currentPage - 1];

  useEffect(() => {
    const ref = currentRef;
    const doc = ref && docsRef.current[ref.doc];
    const canvas = canvasRef.current;
    if (!ref || !doc || !canvas) return;
    const token = ++renderTokenRef.current;

    (async () => {
      const pdfjs = await getPdfjs();
      const page = await doc.getPage(ref.index + 1);
      if (token !== renderTokenRef.current) return;
      renderTaskRef.current?.cancel();
      setIsRendering(true);

      const rotation = (page.rotate + ref.rotation) % 360;
      const base = page.getViewport({ scale: 1, rotation });
      // On narrow screens, start zoomed to fit the width.
      if (!autoFitDone.current) {
        autoFitDone.current = true;
        const available = availableWidth(scrollContainerRef.current);
        if (available > 0 && base.width * BASE_SCALE > available) {
          setZoom(Math.max(MIN_ZOOM, available / (base.width * BASE_SCALE)));
          return; // re-renders at the new zoom
        }
      }
      const viewport = page.getViewport({ scale, rotation });
      // Stay well under mobile browsers' canvas size limit (iOS Safari draws
      // nothing above ~16.7M pixels), trading a little sharpness when zoomed in.
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)));
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      setBaseSize({ width: base.width, height: base.height });
      setPageSize({ width: viewport.width, height: viewport.height });

      const ctx = canvas.getContext("2d")!;
      const task = page.render({
        canvas,
        canvasContext: ctx,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        // The main document's form fields are edited through FormLayer, so
        // leave them out of the bitmap; merged PDFs show theirs as printed.
        annotationMode: ref.doc === 0 ? pdfjs.AnnotationMode.ENABLE_FORMS : pdfjs.AnnotationMode.ENABLE,
      });
      renderTaskRef.current = task;

      if (ref.doc === 0) {
        page.getAnnotations().then((annots: unknown[]) => {
          if (token !== renderTokenRef.current) return;
          setWidgets(widgetsFromAnnotations(
            annots,
            r => viewport.convertToViewportRectangle(r),
            { width: viewport.width, height: viewport.height },
          ));
        }).catch(() => setWidgets([]));
      } else {
        setWidgets([]);
      }

      try {
        await task.promise;
      } catch (e: unknown) {
        if ((e as { name?: string })?.name !== "RenderingCancelledException") console.error(e);
      } finally {
        if (token === renderTokenRef.current) {
          renderTaskRef.current = null;
          setIsRendering(false);
        }
      }
    })().catch(err => {
      console.error(err);
      if (token === renderTokenRef.current) setIsRendering(false);
    });
  }, [currentRef, scale, docsVersion]);

  // Keep the current page valid as pages are added and removed.
  useEffect(() => {
    if (totalPages === 0 || currentPage <= totalPages) return;
    const t = setTimeout(() => setCurrentPage(totalPages));
    return () => clearTimeout(t);
  }, [totalPages, currentPage]);

  // ── Autosave ─────────────────────────────────────────────────────────

  useEffect(() => {
    if (pages.length === 0) return;
    const t = setTimeout(() => {
      saveSession({
        sources,
        signatures: signatures.map(({ id, name, blob, libraryId, kind }) => ({ id, name, blob, libraryId, kind })),
        placements, pages, formValues, flattenForm, simulateScan, currentPage,
      });
    }, 400);
    return () => clearTimeout(t);
  }, [sources, signatures, placements, pages, formValues, flattenForm, simulateScan, currentPage]);

  // ── History ──────────────────────────────────────────────────────────

  const pushSnapshot = useCallback((snap: Snapshot) => {
    setHistory(h => [...h, snap].slice(-HISTORY_LIMIT));
  }, []);

  function pushHistory() {
    pushSnapshot({ placements: placementsRef.current, pages: pagesRef.current });
  }

  function undo() {
    const h = historyRef.current;
    if (h.length === 0) return;
    const snap = h[h.length - 1];
    setPlacements(snap.placements);
    setPages(snap.pages);
    setHistory(h.slice(0, -1));
    setSelectedId(null);
    setEditingId(null);
  }

  // ── Global drag / resize listeners ───────────────────────────────────

  const handlePointerMove = useCallback((e: PointerEvent) => {
    const overlay   = overlayRef.current;
    const container = scrollContainerRef.current;
    if (!overlay) return;

    // Auto-scroll the canvas container when dragging near its top/bottom edge
    if ((dragState.current || resizeState.current) && container) {
      const rect      = container.getBoundingClientRect();
      const ZONE      = 80;
      const MAX_SPEED = 10;
      if (e.clientY > rect.bottom - ZONE && e.clientY <= rect.bottom) {
        container.scrollTop += MAX_SPEED * ((e.clientY - (rect.bottom - ZONE)) / ZONE);
      } else if (e.clientY < rect.top + ZONE && e.clientY >= rect.top) {
        container.scrollTop -= MAX_SPEED * (((rect.top + ZONE) - e.clientY) / ZONE);
      }
    }

    const gesture = dragState.current ?? resizeState.current;
    if (!gesture) return;
    const { startMouseX, startMouseY, startScrollX, startScrollY, overlayWidth, overlayHeight } = gesture;
    // Include how much the container has scrolled since the gesture started so
    // the item tracks the pointer even as the page scrolls under it.
    const scrollDX = (container?.scrollLeft ?? startScrollX) - startScrollX;
    const scrollDY = (container?.scrollTop  ?? startScrollY) - startScrollY;
    const dxPct = ((e.clientX - startMouseX) + scrollDX) / overlayWidth;
    const dyPct = ((e.clientY - startMouseY) + scrollDY) / overlayHeight;

    if (dragState.current) {
      const { id, startX, startY } = dragState.current;
      const moving = placementsRef.current.find(p => p.id === id);
      if (!moving) return;
      let next = clampPlacementToPage<Placement>({ ...moving, xPct: startX + dxPct, yPct: startY + dyPct });
      // Snap to page and neighbours (hold Alt to place freely).
      if (!e.altKey) {
        const others = placementsRef.current.filter(p => p.page === moving.page && p.id !== id);
        const snapped = snapBox(next, others, SNAP_PX / overlayWidth, SNAP_PX / overlayHeight);
        next = clampPlacementToPage<Placement>({ ...next, xPct: snapped.xPct, yPct: snapped.yPct });
        setGuides(snapped.guides);
      } else {
        setGuides({ x: [], y: [] });
      }
      setPlacements(prev => prev.map(p => (p.id === id ? next : p)));
    }

    if (resizeState.current) {
      const { id, corner, startX, startY, startW, startH, aspect, startFontSizePct } = resizeState.current;
      setPlacements(prev => prev.map(p => {
        if (p.id !== id) return p;
        const start = { ...p, xPct: startX, yPct: startY, widthPct: startW, heightPct: startH };
        const pageSizePx = { width: overlayWidth, height: overlayHeight };
        if (aspect === null) {
          return resizeFreePlacement<Placement>({ placement: start, corner, deltaXPct: dxPct, deltaYPct: dyPct, pageSizePx, minSizePx: MIN_SIZE });
        }
        const resized = resizePlacement<Placement>({
          placement: start, corner, deltaXPct: dxPct, deltaYPct: dyPct, pageSizePx, imageAspectRatio: aspect, minSizePx: MIN_SIZE,
        });
        if (!isText(resized) || startFontSizePct === undefined) return resized;
        // Text scales with its box: the font grows by the same factor as the height.
        return { ...resized, fontSizePct: startFontSizePct * (resized.heightPct / startH) };
      }));
    }
  }, []);

  const handlePointerUp = useCallback(() => {
    const wasGesture = dragState.current || resizeState.current;
    // Moving a box that is being typed into is folded into the edit's own undo
    // step (see endEditing), so an abandoned empty box leaves no history behind.
    const duringEdit = dragState.current !== null && dragState.current.id === editingIdRef.current;
    if (wasGesture && !duringEdit && gestureSnapshot.current && gestureSnapshot.current !== placementsRef.current) {
      pushSnapshot({ placements: gestureSnapshot.current, pages: pagesRef.current });
    }
    gestureSnapshot.current = null;
    dragState.current   = null;
    resizeState.current = null;
    setGuides(g => (g.x.length || g.y.length ? { x: [], y: [] } : g));
  }, [pushSnapshot]);

  useEffect(() => {
    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup",   handlePointerUp);
    document.addEventListener("pointercancel", handlePointerUp);
    return () => {
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup",   handlePointerUp);
      document.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [handlePointerMove, handlePointerUp]);

  function gestureBase(p: Placement, e: React.PointerEvent): DragState {
    return {
      id:            p.id,
      startMouseX:   e.clientX,
      startMouseY:   e.clientY,
      startScrollX:  scrollContainerRef.current?.scrollLeft ?? 0,
      startScrollY:  scrollContainerRef.current?.scrollTop  ?? 0,
      startX:        p.xPct,
      startY:        p.yPct,
      overlayWidth:  overlayRef.current?.clientWidth  || 1,
      overlayHeight: overlayRef.current?.clientHeight || 1,
    };
  }

  function handleDragStart(p: Placement) {
    return (e: React.PointerEvent) => {
      gestureSnapshot.current = placementsRef.current;
      setSelectedId(p.id);
      setPlacingStamp(null);
      dragState.current = gestureBase(p, e);
    };
  }

  function handleResizeStart(p: Placement) {
    return (e: React.PointerEvent, corner: Corner) => {
      gestureSnapshot.current = placementsRef.current;
      setSelectedId(p.id);
      const base = gestureBase(p, e);
      resizeState.current = {
        ...base,
        corner,
        startW: p.widthPct,
        startH: p.heightPct,
        ...(isRect(p) || isShape(p)
          ? { aspect: null }
          : isText(p)
            ? {
                // Keep the text's own proportions so the font scales uniformly.
                aspect: (p.widthPct * base.overlayWidth) / (p.heightPct * base.overlayHeight),
                startFontSizePct: p.fontSizePct,
              }
            : { aspect: sigAspects[signatures[p.sigIndex]?.id] ?? FALLBACK_SIGNATURE_ASPECT }),
      };
    };
  }

  // ── Keyboard ─────────────────────────────────────────────────────────

  useEffect(() => {
    function isTyping() {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
    }

    function onKeyDown(e: KeyboardEvent) {
      if (sigModal || copyOpen) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === "z") {
        if (isTyping()) return;
        e.preventDefault();
        undo();
        return;
      }
      if (isTyping()) return;

      if (e.key === "Escape") {
        setPlacingStamp(null);
        setSelectedId(null);
        return;
      }
      if (mod && key === "v") {
        if (clipboardRef.current) { e.preventDefault(); pasteItem(clipboardRef.current); }
        return;
      }

      const sel = placementsRef.current.find(p => p.id === selectedId);
      if (!sel) return;

      if (mod && key === "c") { e.preventDefault(); clipboardRef.current = sel; return; }
      if (mod && key === "x") { e.preventDefault(); clipboardRef.current = sel; deletePlacement(sel.id); return; }
      if (mod && key === "d") { e.preventDefault(); pasteItem(sel); return; }

      if (e.key === "Enter" && isText(sel) && !sel.stamp) {
        e.preventDefault();
        startEditing(sel.id);
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deletePlacement(sel.id);
        return;
      }
      if (e.key.startsWith("Arrow")) {
        e.preventDefault();
        if (!nudgingRef.current) { pushHistory(); nudgingRef.current = true; }
        const stepPx = e.shiftKey ? 10 : 1;
        const W = overlayRef.current?.clientWidth  || 1;
        const H = overlayRef.current?.clientHeight || 1;
        const dxPct = (e.key === "ArrowLeft" ? -stepPx : e.key === "ArrowRight" ? stepPx : 0) / W;
        const dyPct = (e.key === "ArrowUp"   ? -stepPx : e.key === "ArrowDown"  ? stepPx : 0) / H;
        setPlacements(prev => prev.map(p =>
          p.id === sel.id ? clampPlacementToPage<Placement>({ ...p, xPct: p.xPct + dxPct, yPct: p.yPct + dyPct }) : p,
        ));
      }
    }

    function onKeyUp(e: KeyboardEvent) {
      if (e.key.startsWith("Arrow")) nudgingRef.current = false;
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
    };
  });

  // ── Adding items ─────────────────────────────────────────────────────

  const ready = pageSize.width > 0 && !pdfError;

  /** Default top-left position for a new item, cascading so items don't stack exactly. */
  function nextPosition(extraTopPx = 0) {
    const onPage = placements.filter(p => p.page === currentPage).length;
    const offset = (onPage % 5) * 20;
    return {
      xPct: (40 + offset) / pageSize.width,
      yPct: (40 + extraTopPx + offset) / pageSize.height,
    };
  }

  function addPlacement(p: Placement, select = true) {
    pushHistory();
    setPlacements(prev => [...prev, p]);
    if (select) setSelectedId(p.id);
  }

  function placeSignature(sigIndex: number, aspect: number, kind: AssetKind = assetKind(signatures[sigIndex])) {
    const widthPx  = Math.min(DEFAULT_IMAGE_WIDTH_PX[kind] * zoom, pageSize.width * 0.45);
    const heightPx = widthPx / aspect;
    addPlacement(clampPlacementToPage<Placement>({
      id: crypto.randomUUID(),
      page: currentPage,
      sigIndex,
      ...nextPosition(),
      widthPct:  widthPx / pageSize.width,
      heightPct: heightPx / pageSize.height,
    }));
  }

  async function chooseSignature(choice: SignatureChoice) {
    const kind: SignatureMode = sigModal ?? "signature";
    setSigModal(null);
    if (choice.type === "session") {
      const sig = signatures[choice.index];
      placeSignature(choice.index, sigAspects[sig.id] ?? await imageAspect(sig.blob));
      return;
    }
    if (choice.type === "library") {
      const existing = signatures.findIndex(s => s.libraryId === choice.sig.id);
      if (existing >= 0) {
        placeSignature(existing, sigAspects[signatures[existing].id] ?? await imageAspect(signatures[existing].blob));
        return;
      }
    }
    const blob = choice.type === "library" ? choice.sig.blob : choice.blob;
    const name = choice.type === "library" ? choice.sig.name : choice.name;
    let libraryId = choice.type === "library" ? choice.sig.id : undefined;
    if (choice.type === "new" && choice.remember) {
      const id = crypto.randomUUID();
      if (await saveSignature({ id, name, blob, kind, createdAt: Date.now() })) libraryId = id;
    }
    await addAsset({ name, blob, libraryId, kind });
  }

  /** Adds an image to the document and places it on the current page. */
  async function addAsset(a: Omit<EditorSignature, "id">) {
    const asset: SigAsset = { ...a, id: crypto.randomUUID(), url: URL.createObjectURL(a.blob) };
    const aspect = await imageAspect(a.blob);
    setSigAspects(prev => ({ ...prev, [asset.id]: aspect }));
    setSignatures(prev => [...prev, asset]);
    placeSignature(signatures.length, aspect, assetKind(asset));
  }

  async function addImage(file: File) {
    if (!ready) return;
    setPlacingStamp(null);
    try {
      // Check it decodes before adding it; export re-encodes it as PNG.
      const bitmap = await createImageBitmap(file);
      bitmap.close();
    } catch {
      setNotice(`${file.name} couldn't be read. Please choose a PNG, JPEG or WebP image.`);
      return;
    }
    await addAsset({ name: file.name.replace(/\.[^.]+$/, ""), blob: file, kind: "image" });
  }

  async function saveSessionSignatureToLibrary(index: number) {
    const sig = signatures[index];
    if (!sig || sig.libraryId) return;
    const id = crypto.randomUUID();
    const kind = assetKind(sig) === "initials" ? "initials" : "signature";
    if (await saveSignature({ id, name: sig.name, blob: sig.blob, kind, createdAt: Date.now() })) {
      setSignatures(prev => prev.map((s, i) => (i === index ? { ...s, libraryId: id } : s)));
    }
  }

  function newTextBox(text: string, extra: Partial<TextPlacement> = {}): TextPlacement {
    return fitText({
      kind:        "text",
      id:          crypto.randomUUID(),
      page:        currentPage,
      text,
      fontSizePct: (DEFAULT_TEXT_SIZE_PT * scale) / pageSize.height,
      color:       textColor,
      // Leave room above the box for the move handle shown while editing.
      ...nextPosition(8),
      widthPct:    0,
      heightPct:   0,
      ...extra,
    }, pageSize);
  }

  function addText() {
    if (!ready) return;
    setPlacingStamp(null);
    const text = newTextBox("");
    // Snapshot before the box exists: if it's left empty it simply disappears,
    // otherwise adding it becomes one undo step once editing ends.
    editSnapshot.current = placementsRef.current;
    setPlacements(prev => [...prev, text]);
    setSelectedId(text.id);
    setEditingId(text.id);
  }

  function addDate() {
    if (!ready) return;
    setPlacingStamp(null);
    const iso = todayIso();
    addPlacement(newTextBox(formatDate(iso, dateFormat), { date: { iso, format: dateFormat } }));
  }

  function addWhiteout() {
    if (!ready) return;
    setPlacingStamp(null);
    addPlacement(clampPlacementToPage<Placement>({
      kind: "rect",
      id: crypto.randomUUID(),
      page: currentPage,
      color: "#ffffff",
      ...nextPosition(),
      widthPct: (160 * zoom) / pageSize.width,
      heightPct: (36 * zoom) / pageSize.height,
    }));
  }

  function addShape(shape: ShapeKind) {
    if (!ready) return;
    setPlacingStamp(null);
    const isLine = shape === "line" || shape === "arrow";
    // Sized for the page at 100% zoom, but never so small (a phone fitted to
    // the screen) that the resize handles cover the shape.
    const widthPx = Math.max((shape === "highlight" ? 180 : isLine ? 140 : 120) * zoom, pageSize.width * 0.3);
    const heightPx = Math.max((shape === "highlight" ? 18 : isLine ? 20 : 70) * zoom, isLine ? 24 : shape === "highlight" ? 14 : 48);
    addPlacement(clampPlacementToPage<Placement>({
      kind: "shape",
      id: crypto.randomUUID(),
      page: currentPage,
      shape,
      color: shape === "highlight" ? highlightColor : shapeColor,
      strokePct: (DEFAULT_STROKE_PT * scale) / pageSize.height,
      ...(isLine ? { direction: "h" as const } : {}),
      ...nextPosition(),
      widthPct: Math.min(widthPx / pageSize.width, 1),
      heightPct: Math.min(heightPx / pageSize.height, 1),
    }));
  }

  function updateSelectedShape(patch: Partial<ShapePlacement>) {
    const sel = placements.find(p => p.id === selectedId);
    if (!sel || !isShape(sel)) return;
    if (patch.color) {
      if (sel.shape === "highlight") setHighlightColor(patch.color);
      else setShapeColor(patch.color);
    }
    pushHistory();
    setPlacements(prev => prev.map(p => (p.id === sel.id && isShape(p) ? { ...p, ...patch } : p)));
  }

  function strokePt(p: ShapePlacement): number {
    return pageSize.height ? Math.round(((p.strokePct * pageSize.height) / scale) * 10) / 10 : DEFAULT_STROKE_PT;
  }

  function placeStampAt(e: React.PointerEvent) {
    const overlay = overlayRef.current;
    if (!placingStamp || !overlay || !ready) return;
    const r = overlay.getBoundingClientRect();
    const glyph = STAMPS.find(s => s.kind === placingStamp)!.glyph;
    const stamp = fitText({
      kind: "text", id: crypto.randomUUID(), page: currentPage, text: glyph, stamp: placingStamp,
      fontSizePct: (DEFAULT_STAMP_SIZE_PT * scale) / pageSize.height, color: textColor,
      xPct: 0, yPct: 0, widthPct: 0, heightPct: 0,
    }, pageSize);
    // Centre the mark on the pointer.
    const xPct = (e.clientX - r.left) / r.width - stamp.widthPct / 2;
    const yPct = (e.clientY - r.top) / r.height - stamp.heightPct / 2;
    addPlacement(clampTextToPage({ ...stamp, xPct, yPct }), false);
  }

  function pasteItem(source: Placement) {
    const W = overlayRef.current?.clientWidth || 1;
    const H = overlayRef.current?.clientHeight || 1;
    const onTarget = source.page === currentPage;
    const copy = clampPlacementToPage<Placement>({
      ...source,
      id: crypto.randomUUID(),
      page: currentPage,
      // Offset copies on the same page so they don't hide the original.
      xPct: source.xPct + (onTarget ? 16 / W : 0),
      yPct: source.yPct + (onTarget ? 16 / H : 0),
    });
    addPlacement(copy);
  }

  // ── Editing text ─────────────────────────────────────────────────────

  function startEditing(id: string) {
    const p = placementsRef.current.find(q => q.id === id);
    if (!p || !isText(p) || p.stamp) return;
    editSnapshot.current = placementsRef.current;
    setSelectedId(id);
    setEditingId(id);
  }

  function changeText(id: string, value: string) {
    const text = value.slice(0, MAX_TEXT_LENGTH);
    setPlacements(prev => prev.map(p => (p.id === id && isText(p) ? fitText({ ...p, text }, pageSize) : p)));
  }

  function endEditing() {
    const id   = editingId;
    const snap = editSnapshot.current;
    editSnapshot.current = null;
    setEditingId(null);
    if (!id) return;

    const edited = placementsRef.current.find(p => p.id === id);
    if (!edited || !isText(edited)) return;
    const before = snap?.find(p => p.id === id);

    if (edited.text.trim() === "") {
      setPlacements(prev => prev.filter(p => p.id !== id));
      setSelectedId(sel => (sel === id ? null : sel));
      // Clearing an existing box deletes it, which should be undoable; a new
      // box that was never filled in just disappears.
      if (snap && before) pushSnapshot({ placements: snap, pages: pagesRef.current });
      return;
    }

    const moved = before && (before.xPct !== edited.xPct || before.yPct !== edited.yPct);
    if (snap && (!before || !isText(before) || before.text !== edited.text || moved)) {
      pushSnapshot({ placements: snap, pages: pagesRef.current });
    }
  }

  function updateSelectedText(patch: Partial<TextPlacement>) {
    const sel = placements.find(p => p.id === selectedId);
    if (!sel || !isText(sel)) return;
    pushHistory();
    setPlacements(prev => prev.map(p => (p.id === sel.id && isText(p) ? fitText({ ...p, ...patch }, pageSize) : p)));
  }

  function updateSelectedDate(patch: Partial<NonNullable<TextPlacement["date"]>>) {
    const sel = placements.find(p => p.id === selectedId);
    if (!sel || !isText(sel) || !sel.date) return;
    const date = { ...sel.date, ...patch };
    const text = formatDate(date.iso, date.format);
    if (!text) return;
    if (patch.format) setDateFormat(patch.format);
    updateSelectedText({ text, date });
  }

  function fontSizePt(p: TextPlacement): number {
    return pageSize.height ? Math.round(((p.fontSizePct * pageSize.height) / scale) * 10) / 10 : DEFAULT_TEXT_SIZE_PT;
  }

  function setSelectedFontSizePt(pt: number) {
    if (!Number.isFinite(pt) || pageSize.height === 0) return;
    const clamped = Math.min(Math.max(pt, MIN_TEXT_SIZE_PT), MAX_TEXT_SIZE_PT);
    updateSelectedText({ fontSizePct: (clamped * scale) / pageSize.height });
  }

  function commitFontSizeInput() {
    if (fontSizeInput !== "" && selectedText) {
      const pt = parseFloat(fontSizeInput);
      if (Math.abs(pt - fontSizePt(selectedText)) > 0.05) setSelectedFontSizePt(pt);
    }
    setFontSizeInput("");
  }

  // ── Item actions ─────────────────────────────────────────────────────

  function deletePlacement(id: string) {
    pushHistory();
    setPlacements(prev => prev.filter(p => p.id !== id));
    setSelectedId(sel => (sel === id ? null : sel));
  }

  function copyToPages(targets: number[]) {
    const sel = placements.find(p => p.id === selectedId);
    setCopyOpen(false);
    if (!sel) return;
    const EPS = 0.001;
    const sameContent = (p: Placement) =>
      p.kind === sel.kind &&
      (isText(sel) ? isText(p) && p.text === sel.text
        : isSig(sel) ? isSig(p) && p.sigIndex === sel.sigIndex
        : isShape(sel) ? isShape(p) && p.shape === sel.shape
        : true);
    const additions = targets
      .filter(page => !placements.some(p =>
        p.page === page && sameContent(p) &&
        Math.abs(p.xPct - sel.xPct) < EPS && Math.abs(p.yPct - sel.yPct) < EPS,
      ))
      .map(page => ({ ...sel, id: crypto.randomUUID(), page }));
    if (additions.length === 0) return;
    pushHistory();
    setPlacements(prev => [...prev, ...additions]);
    setNotice(`Copied to ${additions.length} page${additions.length === 1 ? "" : "s"}.`);
  }

  // ── Pages ────────────────────────────────────────────────────────────

  function goToPage(n: number) {
    if (n < 1 || n > totalPages || n === currentPage) return;
    setSelectedId(null);
    setEditingId(null);
    setCurrentPage(n);
  }

  function commitPageInput() {
    const n = parseInt(pageInput, 10);
    if (!isNaN(n)) goToPage(n);
    setPageInput("");
  }

  function applyPages(next: PageRef[], nextPlacements?: Placement[]) {
    pushHistory();
    setPlacements(nextPlacements ?? remapPlacements(placements, pages, next));
    setPages(next);
    setSelectedId(null);
    setEditingId(null);
  }

  async function rotatePage(page: number) {
    const ref = pages[page - 1];
    const doc = ref && docsRef.current[ref.doc];
    if (!doc) return;
    const pdfPage = await doc.getPage(ref.index + 1);
    const view = pdfPage.getViewport({ scale: 1, rotation: (pdfPage.rotate + ref.rotation) % 360 });
    const aspect = view.width / view.height;
    const next = pages.map((p, i) => (i === page - 1 ? { ...p, rotation: nextRotation(p.rotation) } : p));
    applyPages(next, placements.map(p => {
      if (p.page !== page) return p;
      const turned = rotateBoxClockwise(p, aspect);
      // Font size and stroke width are relative to page height, which just changed.
      if (isText(turned)) return clampTextToPage({ ...turned, fontSizePct: turned.fontSizePct / aspect });
      if (isShape(turned)) {
        const line = turned.shape === "line" || turned.shape === "arrow" ? rotateLineClockwise(turned.direction, turned.reverse) : {};
        return { ...turned, ...line, strokePct: Math.min(turned.strokePct / aspect, 0.1) };
      }
      return turned;
    }));
  }

  function deletePage(page: number) {
    if (totalPages <= 1) return;
    const next = pages.filter((_, i) => i !== page - 1);
    applyPages(next);
    if (currentPage > page || currentPage === totalPages) setCurrentPage(c => Math.max(1, c - 1));
    setNotice(`Page ${page} deleted. ${isPhone ? "Tap the undo arrow" : "Press Ctrl+Z"} to bring it back.`);
  }

  function movePage(page: number, delta: -1 | 1) {
    const target = page + delta;
    if (target < 1 || target > totalPages) return;
    const next = [...pages];
    [next[page - 1], next[target - 1]] = [next[target - 1], next[page - 1]];
    applyPages(next);
    if (currentPage === page) setCurrentPage(target);
    else if (currentPage === target) setCurrentPage(page);
  }

  async function addPdf(file: File) {
    const prepared = await preparePdf(file, file.name);
    if (!prepared) return;
    const source: EditorSource = { id: crypto.randomUUID(), name: file.name, blob: prepared.blob };
    const index = sources.length;
    try {
      loadingRef.current.add(source.id);
      const doc = await loadDoc(source);
      docsRef.current[index] = doc;
      setSources(prev => [...prev, source]);
      const added = Array.from({ length: doc.numPages }, (_, i): PageRef => ({ id: crypto.randomUUID(), doc: index, index: i, rotation: 0 }));
      pushHistory();
      setPages(prev => [...prev, ...added]);
      setDocsVersion(v => v + 1);
      setNotice(`Added ${doc.numPages} page${doc.numPages === 1 ? "" : "s"} from ${file.name}${prepared.unlocked ? " (password protection removed)" : ""}.`);
    } catch (err) {
      console.error(err);
      setNotice(`${file.name} could not be opened. It may be corrupted or password protected.`);
    }
  }

  // ── Zoom ─────────────────────────────────────────────────────────────

  function zoomBy(direction: 1 | -1) {
    setZoom(z => {
      const steps = direction > 0 ? ZOOM_STEPS.filter(s => s > z + 0.001) : ZOOM_STEPS.filter(s => s < z - 0.001).reverse();
      return steps[0] ?? z;
    });
  }

  function fitWidth() {
    const available = availableWidth(scrollContainerRef.current);
    if (available > 0 && baseSize.width > 0) {
      setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, available / (baseSize.width * BASE_SCALE))));
    }
  }

  // ── Pinch to zoom (touch) ────────────────────────────────────────────
  // While fingers move, the page is scaled with a CSS transform (cheap); on
  // release the zoom is committed and the page re-rendered sharply, keeping
  // the point between the fingers in place.

  function onTouchPointerDown(e: React.PointerEvent) {
    if (e.pointerType !== "touch") return;
    touchPoints.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...touchPoints.current.values()];
    const wrap = pageWrapRef.current;
    if (pts.length !== 2 || !wrap) return;
    // A second finger turns any drag into a pinch.
    dragState.current = null;
    resizeState.current = null;
    const r = wrap.getBoundingClientRect();
    const cx = (pts[0].x + pts[1].x) / 2, cy = (pts[0].y + pts[1].y) / 2;
    pinchRef.current = {
      startDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
      startZoom: zoom, zoom, cx, cy,
      fx: (cx - r.left) / r.width, fy: (cy - r.top) / r.height,
      committed: false,
    };
    wrap.style.transformOrigin = `${cx - r.left}px ${cy - r.top}px`;
  }

  function onTouchPointerMove(e: React.PointerEvent) {
    if (e.pointerType !== "touch" || !touchPoints.current.has(e.pointerId)) return;
    touchPoints.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pinch = pinchRef.current;
    const wrap = pageWrapRef.current;
    if (!pinch || pinch.committed || !wrap || touchPoints.current.size < 2) return;
    const pts = [...touchPoints.current.values()];
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    pinch.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinch.startZoom * (dist / pinch.startDist)));
    wrap.style.transform = `scale(${pinch.zoom / pinch.startZoom})`;
  }

  function onTouchPointerEnd(e: React.PointerEvent) {
    if (e.pointerType !== "touch") return;
    touchPoints.current.delete(e.pointerId);
    const pinch = pinchRef.current;
    if (!pinch || pinch.committed || touchPoints.current.size >= 2) return;
    pinch.committed = true;
    if (Math.abs(pinch.zoom - pinch.startZoom) < 0.01) {
      if (pageWrapRef.current) pageWrapRef.current.style.transform = "";
      pinchRef.current = null;
      return;
    }
    setZoom(pinch.zoom); // the transform is removed once the new size renders
  }

  // After a pinch re-render, drop the temporary transform and scroll so the
  // pinched point stays under the fingers.
  useLayoutEffect(() => {
    const pinch = pinchRef.current;
    const wrap = pageWrapRef.current;
    const container = scrollContainerRef.current;
    if (!pinch?.committed || !wrap || !container) return;
    wrap.style.transform = "";
    const r = wrap.getBoundingClientRect();
    container.scrollLeft += r.left + pinch.fx * r.width - pinch.cx;
    container.scrollTop  += r.top  + pinch.fy * r.height - pinch.cy;
    pinchRef.current = null;
  }, [pageSize]);

  // ── Export ───────────────────────────────────────────────────────────

  const imageCounts = { signature: 0, initials: 0, image: 0 };
  for (const p of placements) if (isSig(p)) imageCounts[assetKind(signatures[p.sigIndex])]++;
  const sigCount   = placements.filter(isSig).length;
  const textCount  = placements.filter(p => isText(p) && p.text.trim() !== "").length;
  const rectCount  = placements.filter(isRect).length;
  const shapeCount = placements.filter(isShape).length;
  const itemCount  = sigCount + textCount + rectCount + shapeCount;
  const pagesChanged = pages.length > 0 && mainPageCount > 0 && !isIdentityPageOrder(pages, mainPageCount);
  const formChanged  = Object.keys(formValues).length > 0;
  const canExport    = (itemCount > 0 || pagesChanged || formChanged) && !exporting && pages.length > 0;

  async function handleExport() {
    if (!canExport) return;
    setExporting({ stage: "building" });
    setExportError("");
    const payload: SignPayload = {
      placements: placements.filter(isSig),
      texts: placements.filter(isText).filter(t => t.text.trim() !== ""),
      rects: placements.filter(isRect),
      shapes: placements.filter(isShape),
      ...(pagesChanged ? { pages } : {}),
      formValues,
      flattenForm,
      simulateScan,
    };
    try {
      // pdf-lib and the export code are loaded on first export, keeping them
      // out of the download that has to finish before the editor opens.
      const { downloadPdf, exportPdf } = await import("@/lib/browserExport");
      const bytes = await exportPdf({
        sources: sources.map(s => s.blob),
        signatures: signatures.map(s => s.blob),
        payload,
        onProgress: setExporting,
      });
      const baseName = (sources[0]?.name ?? "document").replace(/\.pdf$/i, "");
      const filename = `${baseName}_signed.pdf`;
      downloadPdf(bytes, filename);
      setLastExport(new File([bytes.slice().buffer as ArrayBuffer], filename, { type: "application/pdf" }));
    } catch (err) {
      console.error("Export failed:", err);
      setExportError(err instanceof Error ? err.message : "The PDF could not be created.");
    } finally {
      setExporting(null);
    }
  }

  const canShare = lastExport !== null && typeof navigator !== "undefined" &&
    typeof navigator.canShare === "function" && navigator.canShare({ files: [lastExport] });

  async function shareExport() {
    if (!lastExport) return;
    try {
      await navigator.share({ files: [lastExport], title: lastExport.name });
    } catch (err) {
      if ((err as DOMException)?.name !== "AbortError") setNotice("Sharing isn't available here. The PDF was downloaded instead.");
    }
  }

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // ── Derived ──────────────────────────────────────────────────────────

  const pagePlacements = placements.filter(p => p.page === currentPage);
  const selected       = placements.find(p => p.id === selectedId);
  const selectedText   = selected && isText(selected) ? selected : null;
  const editingText    = placements.find((p): p is TextPlacement => p.id === editingId && isText(p)) ?? null;
  const itemCounts     = pages.map((_, i) => placements.filter(p => p.page === i + 1).length);
  const assetAt        = (i: number) => signatures[i];
  const selectedAsset  = selected && isSig(selected) ? signatures[selected.sigIndex] : undefined;
  const selectedShape  = selected && isShape(selected) ? selected : null;
  const markCount      = placements.filter(p => isText(p) && p.stamp).length;
  const plainTextCount = textCount - markCount;
  const plural = (n: number, word: string, many = `${word}s`) => (n > 0 ? `${n} ${n === 1 ? word : many}` : "");
  const exportCounts   = [
    plural(imageCounts.signature, "sig"),
    plural(imageCounts.initials, "initial"),
    plural(imageCounts.image, "image"),
    plainTextCount > 0 ? `${plainTextCount} text${plainTextCount !== 1 ? "s" : ""}` : "",
    markCount      > 0 ? `${markCount} mark${markCount !== 1 ? "s" : ""}` : "",
    rectCount      > 0 ? `${rectCount} whiteout` : "",
    plural(shapeCount, "shape"),
  ].filter(Boolean).join(", ");

  // ── Panels (shared by the desktop sidebar and the phone sheets) ─────

  const toolsSection = (
    <>
        {/* Tools */}
        <div className="p-4 border-b border-slate-100 flex flex-col gap-2">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <button
              onClick={() => { setPlacingStamp(null); setSigModal("signature"); }}
              disabled={!ready}
              className="flex items-center justify-center gap-2 w-full py-2.5 rounded-lg bg-blue-700 hover:bg-blue-600 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed text-sm font-bold text-white transition-colors shadow-sm shadow-blue-900/20"
            >
              <SignatureIcon />
              Add Signature
            </button>
            <button onClick={() => { setPlacingStamp(null); setSigModal("initials"); }} disabled={!ready} className={`${toolBtn} px-3`} title="Add your initials">
              <InitialsIcon />Initials
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button onClick={addText} disabled={!ready} className={toolBtn}><TextIcon />Text</button>
            <button onClick={addDate} disabled={!ready} className={toolBtn}><CalendarIcon />Date</button>
            <button onClick={addWhiteout} disabled={!ready} className={toolBtn} title="Cover part of the page with white"><WhiteoutIcon />Whiteout</button>
            <button onClick={() => imageInputRef.current?.click()} disabled={!ready} className={toolBtn} title="Place a logo, company stamp or any picture"><ImageIcon />Image</button>
            <button onClick={() => addShape("highlight")} disabled={!ready} className={toolBtn} title="Highlight part of the page"><HighlightIcon />Highlight</button>
            <button onClick={() => addShape("rect")} disabled={!ready} className={toolBtn} title="Draw a box around something"><ShapeIcon />Box</button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs font-semibold text-slate-600">Shapes</span>
            <div className="flex gap-1.5">
              {SHAPE_TOOLS.map(t => (
                <button
                  key={t.shape}
                  onClick={() => addShape(t.shape)}
                  disabled={!ready}
                  aria-label={`Add ${SHAPE_LABELS[t.shape].toLowerCase()}`}
                  title={`Add ${SHAPE_LABELS[t.shape].toLowerCase()}`}
                  className="w-9 h-9 rounded-lg border-2 border-slate-200 bg-white text-lg leading-none text-slate-700 hover:border-blue-300 transition-colors disabled:opacity-40"
                >
                  {t.glyph}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs font-semibold text-slate-600">Tick boxes</span>
            <div className="flex gap-1.5">
              {STAMPS.map(s => (
                <button
                  key={s.kind}
                  onClick={() => { setPlacingStamp(p => (p === s.kind ? null : s.kind)); setSelectedId(null); }}
                  disabled={!ready}
                  aria-pressed={placingStamp === s.kind}
                  aria-label={`Place ${s.label.toLowerCase()}s`}
                  title={`Click on the page to place ${s.label.toLowerCase()}s`}
                  className={[
                    "w-9 h-9 rounded-lg border-2 text-lg leading-none transition-colors disabled:opacity-40",
                    placingStamp === s.kind ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-blue-300",
                  ].join(" ")}
                  style={{ fontFamily: "SignItText" }}
                >
                  {s.glyph}
                </button>
              ))}
            </div>
          </div>
          {placingStamp && (
            <p className="text-[11px] leading-relaxed text-blue-700 font-medium bg-blue-50 rounded-lg px-2.5 py-2">
              Click each box on the page to tick it. Press Esc or click the button again to stop.
            </p>
          )}
        </div>

    </>
  );

  const selectedSection = (
    <>
        {/* Selected item */}
        {selected && (
          <div className="px-4 py-3 border-b border-slate-100 flex flex-col gap-3">
            {selectedText?.date && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="date-picker" className="text-xs font-semibold text-slate-600">Date</label>
                  <input
                    id="date-picker"
                    type="date"
                    value={selectedText.date.iso}
                    onChange={e => { if (e.target.value) updateSelectedDate({ iso: e.target.value }); }}
                    className="tap w-[10rem] rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-300"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="date-format" className="text-xs font-semibold text-slate-600">Format</label>
                  <select
                    id="date-format"
                    value={selectedText.date.format}
                    onChange={e => updateSelectedDate({ format: e.target.value as DateFormat })}
                    className="tap w-[10rem] rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs font-semibold text-slate-700 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-300"
                  >
                    {DATE_FORMATS.map(f => (
                      <option key={f.value} value={f.value}>
                        {formatDate(selectedText.date!.iso, f.value) || f.label}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {selectedText?.stamp && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">Mark</span>
                <div className="flex gap-1.5">
                  {STAMPS.map(s => (
                    <button
                      key={s.kind}
                      onClick={() => updateSelectedText({ stamp: s.kind, text: s.glyph })}
                      aria-label={s.label}
                      className={toggleBtn(selectedText.stamp === s.kind)}
                      style={{ fontFamily: "SignItText" }}
                    >
                      {s.glyph}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selectedText && !selectedText.stamp && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">Style</span>
                <div className="flex gap-1.5">
                  <button onClick={() => updateSelectedText({ font: "sans" })} className={toggleBtn((selectedText.font ?? "sans") === "sans")} style={{ fontFamily: "SignItText" }}>Sans</button>
                  <button onClick={() => updateSelectedText({ font: "serif" })} className={toggleBtn(selectedText.font === "serif")} style={{ fontFamily: "SignItSerif" }}>Serif</button>
                  <button onClick={() => updateSelectedText({ bold: !selectedText.bold })} aria-pressed={!!selectedText.bold} aria-label="Bold" className={toggleBtn(!!selectedText.bold)}>B</button>
                  <button onClick={() => updateSelectedText({ underline: !selectedText.underline })} aria-pressed={!!selectedText.underline} aria-label="Underline" className={`${toggleBtn(!!selectedText.underline)} underline`}>U</button>
                </div>
              </div>
            )}

            {selectedText && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600">Size</span>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setSelectedFontSizePt(Math.round(fontSizePt(selectedText)) - 1)}
                      aria-label="Decrease font size"
                      className="tap w-7 h-7 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold transition-colors"
                    >
                      −
                    </button>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label="Font size in points"
                      value={fontSizeInput !== "" ? fontSizeInput : fontSizePt(selectedText)}
                      onFocus={e => { setFontSizeInput(String(fontSizePt(selectedText))); e.target.select(); }}
                      onChange={e => setFontSizeInput(e.target.value.replace(/[^\d.]/g, ""))}
                      onBlur={commitFontSizeInput}
                      onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                      className="tap w-12 text-center rounded-md border border-slate-200 bg-white py-1 text-xs font-semibold text-slate-700 tabular-nums focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-300"
                    />
                    <button
                      onClick={() => setSelectedFontSizePt(Math.round(fontSizePt(selectedText)) + 1)}
                      aria-label="Increase font size"
                      className="tap w-7 h-7 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold transition-colors"
                    >
                      +
                    </button>
                    <span className="text-[11px] text-slate-400 font-medium ml-0.5">pt</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600">Color</span>
                  <div className="flex items-center gap-1.5">
                    {TEXT_COLORS.map(c => (
                      <button
                        key={c.value}
                        onClick={() => { setTextColor(c.value); updateSelectedText({ color: c.value }); }}
                        aria-label={c.label}
                        title={c.label}
                        className={[
                          "tap-swatch w-6 h-6 rounded-full border-2 transition-all",
                          selectedText.color.toLowerCase() === c.value
                            ? "border-blue-500 ring-2 ring-blue-200"
                            : "border-white shadow-[0_0_0_1px_rgba(148,163,184,0.8)] hover:scale-110",
                        ].join(" ")}
                        style={{ backgroundColor: c.value }}
                      />
                    ))}
                  </div>
                </div>
                {!selectedText.stamp && (
                  <p className="text-[11px] leading-relaxed text-slate-400 font-medium">
                    {isPhone
                      ? selectedText.date
                        ? "Pick a day above, or tap Edit text to type it yourself. Drag a corner to resize."
                        : "Drag the text to move it, or a corner to resize it."
                      : selectedText.date
                        ? "Pick a day above, or double-click the date to type it yourself. Drag a corner to resize."
                        : "Double-click the text (or press Enter) to edit it. Drag a corner to resize."}
                  </p>
                )}
              </>
            )}

            {selectedShape && (
              <>
                {(selectedShape.shape === "line" || selectedShape.shape === "arrow") && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600">Direction</span>
                    <div className="flex gap-1.5">
                      {LINE_DIRECTIONS.map(d => (
                        <button
                          key={d.direction}
                          onClick={() => updateSelectedShape({ direction: d.direction })}
                          aria-label={d.label}
                          title={d.label}
                          aria-pressed={(selectedShape.direction ?? "h") === d.direction}
                          className={toggleBtn((selectedShape.direction ?? "h") === d.direction)}
                        >
                          {d.glyph}
                        </button>
                      ))}
                      {selectedShape.shape === "arrow" && (
                        <button onClick={() => updateSelectedShape({ reverse: !selectedShape.reverse })} title="Point the other way" className={toggleBtn(false)}>⇄</button>
                      )}
                    </div>
                  </div>
                )}
                {selectedShape.shape !== "highlight" && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600">Shape</span>
                    <div className="flex gap-1.5">
                      {SHAPE_TOOLS.map(t => (
                        <button
                          key={t.shape}
                          onClick={() => updateSelectedShape({
                            shape: t.shape,
                            ...((t.shape === "line" || t.shape === "arrow") && !selectedShape.direction ? { direction: "h" as const } : {}),
                          })}
                          aria-label={SHAPE_LABELS[t.shape]}
                          aria-pressed={selectedShape.shape === t.shape}
                          className={toggleBtn(selectedShape.shape === t.shape)}
                        >
                          {t.glyph}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {selectedShape.shape !== "highlight" && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600">Thickness</span>
                    <div className="flex gap-1.5">
                      {STROKE_WIDTHS_PT.map(pt => (
                        <button
                          key={pt}
                          onClick={() => updateSelectedShape({ strokePct: (pt * scale) / pageSize.height })}
                          aria-pressed={Math.abs(strokePt(selectedShape) - pt) < 0.05}
                          className={toggleBtn(Math.abs(strokePt(selectedShape) - pt) < 0.05)}
                        >
                          {pt} pt
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600">Color</span>
                  <div className="flex items-center gap-1.5">
                    {(selectedShape.shape === "highlight" ? HIGHLIGHT_COLORS : TEXT_COLORS).map(c => (
                      <button
                        key={c.value}
                        onClick={() => updateSelectedShape({ color: c.value })}
                        aria-label={c.label}
                        title={c.label}
                        className={[
                          "tap-swatch w-6 h-6 rounded-full border-2 transition-all",
                          selectedShape.color.toLowerCase() === c.value
                            ? "border-blue-500 ring-2 ring-blue-200"
                            : "border-white shadow-[0_0_0_1px_rgba(148,163,184,0.8)] hover:scale-110",
                        ].join(" ")}
                        style={{ backgroundColor: c.value }}
                      />
                    ))}
                  </div>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-400 font-medium">
                  {selectedShape.shape === "highlight"
                    ? "Drag a corner to cover the text you want to highlight."
                    : `Drag to move it, or a corner to resize it.${isPhone ? "" : " Hold Alt while dragging to turn off snapping."}`}
                </p>
              </>
            )}

            {selectedAsset && assetKind(selectedAsset) === "initials" && totalPages > 1 && (
              <button
                onClick={() => copyToPages(Array.from({ length: totalPages }, (_, i) => i + 1))}
                className={`${toolBtn} py-2`}
                title="Put these initials in the same place on every page"
              >
                <InitialsIcon />Initial every page
              </button>
            )}

            {isRect(selected) && (
              <p className="text-[11px] leading-relaxed text-slate-500 font-medium">
                Whiteout hides what&apos;s underneath when viewed or printed, but it isn&apos;t secure redaction:
                the original text stays in the file and can still be copied out.
              </p>
            )}

            {selectedText && !selectedText.stamp && (
              <button onClick={() => startEditing(selectedText.id)} className={`${smallBtn} w-full py-2`}>
                <TextIcon />Edit text
              </button>
            )}
            <div className="grid grid-cols-3 gap-1.5">
              <button onClick={() => setCopyOpen(true)} disabled={totalPages <= 1} className={smallBtn} title="Copy to other pages"><CopyIcon />Pages…</button>
              <button onClick={() => pasteItem(selected)} className={smallBtn} title="Duplicate (Ctrl+D)">Duplicate</button>
              <button onClick={() => deletePlacement(selected.id)} className={`${smallBtn} hover:!text-rose-600`} title="Delete (Del)"><TrashIcon />Delete</button>
            </div>
          </div>
        )}

    </>
  );

  const formSection = (
    <>
        {/* Form fields */}
        {formFieldCount > 0 && (
          <div className="px-4 py-3 border-b border-slate-100 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <FormIcon />
              This PDF has {formFieldCount} fillable field{formFieldCount === 1 ? "" : "s"}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">{isPhone ? "Tap" : "Click"} the highlighted fields on the page to fill them in.</p>
            <label className="flex items-center gap-2 text-xs text-slate-600 font-medium select-none">
              <input type="checkbox" checked={flattenForm || pagesChanged} disabled={pagesChanged} onChange={e => setFlattenForm(e.target.checked)} className="accent-blue-600" />
              Lock fields so they can&apos;t be changed later
            </label>
            {pagesChanged && (
              <p className="text-[11px] leading-relaxed text-slate-400">Fields are always locked when pages are added, removed, moved or rotated.</p>
            )}
          </div>
        )}

    </>
  );

  const listSection = (
    <>
        {/* Placement list */}
        <div className="flex-1 p-3 flex flex-col gap-1.5 min-h-24">
          {placements.length === 0 ? (
            <div className="flex flex-col items-center gap-2 mt-6 px-4 text-center">
              <p className="text-xs text-slate-400 leading-relaxed font-medium">
                Nothing placed yet.
                <br />Add a signature, text, a date or tick marks to begin.
              </p>
            </div>
          ) : (
            placements.map(p => (
              <button
                key={p.id}
                onClick={() => { setCurrentPage(p.page); setSelectedId(p.id); setEditingId(null); setSheet(null); }}
                className={[
                  "flex items-center justify-between w-full px-3 py-2 rounded-lg text-xs text-left transition-all duration-150",
                  selectedId === p.id
                    ? "bg-blue-50 border border-blue-200 text-blue-700 font-semibold"
                    : "bg-slate-50 border border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-white font-medium",
                ].join(" ")}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${selectedId === p.id ? "bg-blue-500" : "bg-slate-400"}`} />
                  <span className="truncate">{describe(p, assetAt)} — Page {p.page}</span>
                </div>
                <span
                  role="button"
                  aria-label="Remove"
                  // Not on pointer down: starting to scroll here would delete the item.
                  onClick={e => { e.stopPropagation(); deletePlacement(p.id); }}
                  className="tap -my-2 pointer-coarse:-mr-2 inline-flex items-center justify-center ml-2 shrink-0 text-slate-400 hover:text-rose-500 transition-colors leading-none text-base"
                >
                  ×
                </span>
              </button>
            ))
          )}
        </div>

    </>
  );

  const exportSection = (
    <>
        {/* Export panel */}
        <div className="p-4 border-t border-slate-100 flex flex-col gap-3 bg-white sticky bottom-0">
          <div className="flex items-center gap-3 select-none">
            <button
              type="button"
              role="switch"
              aria-checked={simulateScan}
              aria-label="Simulate scan effect"
              onClick={() => setSimulateScan(s => !s)}
              className={[
                "relative flex-none w-9 h-5 rounded-full border-0 outline-none transition-colors cursor-pointer",
                "focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2",
                simulateScan ? "bg-blue-600" : "bg-slate-300",
              ].join(" ")}
            >
              <span
                className="absolute top-0.5 left-0 w-4 h-4 rounded-full bg-white shadow-sm transition-transform"
                style={{ transform: simulateScan ? "translateX(18px)" : "translateX(2px)" }}
              />
            </button>
            <ScanIcon />
            <span className="tap flex items-center text-xs text-slate-600 font-medium cursor-pointer" onClick={() => setSimulateScan(s => !s)}>
              Simulate scan effect
            </span>
          </div>

          <button
            disabled={!canExport}
            onClick={handleExport}
            className={[
              "flex items-center justify-center gap-2 w-full py-3 rounded-xl font-bold text-sm transition-all duration-200",
              canExport
                ? "bg-blue-700 hover:bg-blue-600 text-white shadow-lg shadow-blue-900/20 active:scale-[0.98]"
                : "bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200",
            ].join(" ")}
          >
            <DownloadIcon />
            {exporting
              ? exporting.stage === "scanning" ? `Scanning page ${exporting.page} of ${exporting.total}…` : "Creating PDF…"
              : exportCounts ? `Export PDF (${exportCounts})` : "Export PDF"}
          </button>

          {exporting && (
            <div className="h-1 overflow-hidden rounded-full bg-slate-100" aria-live="polite">
              <div className="h-full w-1/2 animate-[progress_1.2s_ease-in-out_infinite] rounded-full bg-blue-500" />
            </div>
          )}

          {canShare && !exporting && (
            <button
              onClick={shareExport}
              className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-sm font-bold text-blue-700"
            >
              Share PDF…
            </button>
          )}

          {exportError && !exporting && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-600 font-medium">
              {exportError}
            </p>
          )}
          <p className="text-[10px] text-slate-400 text-center">Created on this device — your files never leave it.</p>
        </div>
    </>
  );

  // Phones open pages fitted to the screen, so "Fit" only matters after a pinch.
  const zoomedOnPhone = isPhone && pageSize.width > 0
    && Math.abs(pageSize.width + 2 * PHONE_PAGE_PADDING - window.innerWidth) > 2;

  const pageNumberInput = (
    <input
      type="text"
      inputMode="numeric"
      aria-label="Page number"
      value={pageInput !== "" ? pageInput : currentPage}
      onFocus={e => { setPageInput(String(currentPage)); e.target.select(); }}
      onChange={e => setPageInput(e.target.value.replace(/\D/g, ""))}
      onBlur={commitPageInput}
      onKeyDown={e => { if (e.key === "Enter") { commitPageInput(); (e.target as HTMLInputElement).blur(); } }}
      className="tap w-9 text-center rounded-md border border-slate-200 bg-white py-0.5 text-xs font-semibold text-slate-700 focus:border-blue-400 focus:outline-none focus:ring-1 focus:ring-blue-300"
    />
  );

  // ── Render ───────────────────────────────────────────────────────────

  return (
    <div className="flex flex-col md:flex-row h-[100dvh] bg-slate-50 text-slate-900">

      {/* ── Main column ── */}
      <div className="flex flex-col flex-1 min-w-0 min-h-0">

        {/* Top bar */}
        <header className="flex items-center gap-2 sm:gap-3 px-2 sm:px-5 py-2 sm:py-2.5 border-b border-slate-200 bg-white z-10 shadow-sm" style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}>
          <button
            onClick={onBack}
            aria-label="Back"
            className="tap flex items-center justify-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors shrink-0 px-2 py-1.5 rounded-lg hover:bg-slate-100"
          >
            <ChevronLeftIcon />
            <span className="hidden sm:inline">Back</span>
          </button>

          <div className="w-px h-4 bg-slate-200 shrink-0 hidden sm:block" />

          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="text-slate-400 shrink-0 hidden sm:inline"><FileIcon /></span>
            <span className="text-sm font-medium text-slate-700 truncate">{sources[0]?.name}</span>
          </div>

          {!isPhone && <button
            onClick={() => setShowPages(v => !v)}
            aria-pressed={showPages}
            className={`tap lg:hidden h-7 px-2 rounded-lg text-xs font-semibold shrink-0 ${showPages ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
          >
            Pages
          </button>}

          <button onClick={undo} disabled={history.length === 0} aria-label="Undo" title="Undo (Ctrl+Z)"
            className="tap w-7 h-7 flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 active:bg-slate-100 disabled:opacity-30 shrink-0">
            <UndoIcon />
          </button>

          {/* Zoom */}
          <div className="flex items-center gap-1 shrink-0" role="group" aria-label="Zoom">
            <button onClick={() => zoomBy(-1)} disabled={zoom <= MIN_ZOOM} aria-label="Zoom out"
              className="tap hidden sm:flex w-7 h-7 items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-30 text-slate-600 font-bold">−</button>
            <button onClick={() => setZoom(1)} title="Actual size"
              className="hidden sm:block w-12 text-center text-xs font-semibold text-slate-600 tabular-nums hover:text-blue-700">{Math.round(zoom * 100)}%</button>
            <button onClick={() => zoomBy(1)} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in"
              className="tap hidden sm:flex w-7 h-7 items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-30 text-slate-600 font-bold">+</button>
            {(!isPhone || zoomedOnPhone) && <button onClick={fitWidth} title="Fit page width (pinch to zoom on touch screens)" className="tap h-7 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-600">Fit</button>}
          </div>

          {/* Phones: one control for the page number and the pages strip, where
              there's room to type a page number. */}
          {isPhone && (
            <div className="flex items-center gap-1 shrink-0">
              {totalPages > 1 && (
                <button disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)} aria-label="Previous page"
                  className="w-10 h-10 flex items-center justify-center rounded-lg text-slate-600 active:bg-slate-100 disabled:opacity-30">
                  <ChevronLeftIcon />
                </button>
              )}
              <button
                onClick={() => setShowPages(v => !v)}
                aria-expanded={showPages}
                aria-label={`Pages: ${currentPage} of ${totalPages}`}
                className={`h-10 px-3 rounded-lg text-xs font-semibold tabular-nums whitespace-nowrap ${showPages ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"}`}
              >
                {totalPages > 1 ? `${currentPage} / ${totalPages}` : "Pages"}
              </button>
              {totalPages > 1 && (
                <button disabled={currentPage >= totalPages} onClick={() => goToPage(currentPage + 1)} aria-label="Next page"
                  className="w-10 h-10 flex items-center justify-center rounded-lg text-slate-600 active:bg-slate-100 disabled:opacity-30">
                  <ChevronRightIcon />
                </button>
              )}
            </div>
          )}

          {!isPhone && totalPages > 1 && (
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <button
                disabled={currentPage <= 1}
                onClick={() => goToPage(currentPage - 1)}
                aria-label="Previous page"
                className="tap w-7 h-7 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-30 transition-colors text-slate-600"
              >
                <ChevronLeftIcon />
              </button>
              <div className="flex items-center gap-1 text-xs text-slate-500 font-medium tabular-nums">
                {pageNumberInput}
                <span>/ {totalPages}</span>
              </div>
              <button
                disabled={currentPage >= totalPages}
                onClick={() => goToPage(currentPage + 1)}
                aria-label="Next page"
                className="tap w-7 h-7 flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-30 transition-colors text-slate-600"
              >
                <ChevronRightIcon />
              </button>
            </div>
          )}
        </header>

        <div className="flex flex-col lg:flex-row flex-1 min-h-0">
          {pages.length > 0 && (
            <PageThumbnails
              pages={pages}
              getDoc={getDoc}
              docsVersion={docsVersion}
              sourceIds={sources.map(s => s.id)}
              currentPage={currentPage}
              itemCounts={itemCounts}
              onSelect={goToPage}
              onRotate={rotatePage}
              onDelete={deletePage}
              onMove={movePage}
              onAddPdf={addPdf}
              paused={isRendering}
              pageJump={isPhone && totalPages > 1 ? <>{pageNumberInput}<span>of {totalPages}</span></> : undefined}
              className={showPages ? "flex" : "hidden lg:flex"}
            />
          )}

          {/* Canvas + overlay */}
          <div
            ref={scrollContainerRef}
            className="flex-1 min-h-0 overflow-auto overscroll-contain flex items-start bg-slate-100"
            // One finger scrolls natively; two-finger pinches are handled below.
            style={{ padding: isPhone ? PHONE_PAGE_PADDING : PAGE_PADDING, touchAction: "pan-x pan-y" }}
            onPointerDownCapture={onTouchPointerDown}
            onPointerMoveCapture={onTouchPointerMove}
            onPointerUpCapture={onTouchPointerEnd}
            onPointerCancelCapture={onTouchPointerEnd}
          >
            {/* Never shrink the page to fit: that would squash it horizontally and
                break the mapping between on-screen and PDF coordinates. Auto
                margins centre it while keeping wide pages fully scrollable. */}
            <div ref={pageWrapRef} style={{ position: "relative", display: "inline-block", flexShrink: 0, margin: "0 auto", width: pageSize.width || 612, height: pageSize.height || 792 }}>
              {pageSize.width === 0 && (
                <div className="absolute inset-0 rounded-lg bg-slate-200 animate-pulse shadow-lg" />
              )}
              <canvas ref={canvasRef} className="block rounded-sm shadow-xl shadow-slate-400/30 bg-white" />

              {/* Interactive overlay */}
              <div
                ref={overlayRef}
                style={{ position: "absolute", inset: 0, cursor: placingStamp ? "crosshair" : undefined }}
                onPointerDown={e => {
                  if (placingStamp) placeStampAt(e);
                  else setSelectedId(null);
                }}
              >
                <FormLayer
                  widgets={widgets}
                  values={formValues}
                  pageHeightPx={pageSize.height}
                  onChange={(name, value) => setFormValues(v => ({ ...v, [name]: value }))}
                  passThrough={placingStamp !== null}
                />
                {pagePlacements.map(p => isShape(p) ? (
                  <ShapeBox
                    key={p.id}
                    placement={p}
                    pageSizePx={pageSize}
                    isSelected={selectedId === p.id}
                    onDragStart={handleDragStart(p)}
                    onResizeStart={handleResizeStart(p)}
                    onDelete={() => deletePlacement(p.id)}
                  />
                ) : isRect(p) ? (
                  <RectBox
                    key={p.id}
                    placement={p}
                    isSelected={selectedId === p.id}
                    onDragStart={handleDragStart(p)}
                    onResizeStart={handleResizeStart(p)}
                    onDelete={() => deletePlacement(p.id)}
                  />
                ) : isText(p) ? (
                  <TextBox
                    key={p.id}
                    placement={p}
                    pageHeightPx={pageSize.height}
                    isSelected={selectedId === p.id}
                    isEditing={editingId === p.id}
                    onDragStart={handleDragStart(p)}
                    onResizeStart={handleResizeStart(p)}
                    onDelete={() => deletePlacement(p.id)}
                    onStartEdit={() => startEditing(p.id)}
                    onChangeText={value => changeText(p.id, value)}
                    onEndEdit={endEditing}
                    editInPlace={!isPhone}
                  />
                ) : (
                  <SignatureBox
                    key={p.id}
                    placement={p}
                    sigUrl={signatures[p.sigIndex]?.url ?? ""}
                    isSelected={selectedId === p.id}
                    onDragStart={handleDragStart(p)}
                    onResizeStart={handleResizeStart(p)}
                    onDelete={() => deletePlacement(p.id)}
                  />
                ))}

                {/* Alignment guides while dragging */}
                {guides.x.map(x => (
                  <div key={`gx${x}`} className="absolute top-0 bottom-0 w-px bg-fuchsia-500 pointer-events-none z-40" style={{ left: `${x * 100}%` }} />
                ))}
                {guides.y.map(y => (
                  <div key={`gy${y}`} className="absolute left-0 right-0 h-px bg-fuchsia-500 pointer-events-none z-40" style={{ top: `${y * 100}%` }} />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Sidebar (tablet / desktop) ── */}
      {!isPhone && (
        <aside className="w-72 lg:w-80 shrink-0 flex flex-col border-l border-slate-200 bg-white overflow-y-auto">
          {toolsSection}
          {selectedSection}
          {formSection}
          {listSection}
          {exportSection}
        </aside>
      )}

      {/* ── Phone: bottom sheet + toolbar ── */}
      {isPhone && !editingId && (
        <div className="shrink-0 bg-white border-t border-slate-200 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] z-20">
          {(placingStamp || selected || sheet) && (
            <div className="max-h-[46dvh] overflow-y-auto overscroll-contain">
              <div className="sticky top-0 z-10 flex items-center justify-between px-4 pt-2.5 pb-1.5 bg-white">
                <span className="min-w-0 truncate pr-2 text-xs font-bold text-slate-700">
                  {placingStamp ? "Tick boxes" : selected ? describe(selected, assetAt) : sheet === "tools" ? "More tools" : "Document"}
                </span>
                {selected && !placingStamp && (
                  <button onClick={() => deletePlacement(selected.id)} className="ml-auto mr-2 h-10 px-4 rounded-full bg-rose-50 text-xs font-bold text-rose-600">
                    Delete
                  </button>
                )}
                <button
                  onClick={() => { if (placingStamp) setPlacingStamp(null); else if (selected) setSelectedId(null); else setSheet(null); }}
                  className="shrink-0 h-10 px-4 rounded-full bg-slate-100 text-xs font-bold text-slate-600"
                >
                  {placingStamp ? "Done" : "Close"}
                </button>
              </div>
              {placingStamp ? (
                <div className="px-4 pb-3 flex flex-col gap-2">
                  <div className="flex gap-2">
                    {STAMPS.map(st => (
                      <button
                        key={st.kind}
                        onClick={() => { setPlacingStamp(st.kind); setLastStamp(st.kind); }}
                        aria-pressed={placingStamp === st.kind}
                        aria-label={`Place ${st.label.toLowerCase()}s`}
                        className={[
                          "flex-1 h-11 rounded-xl border-2 text-xl leading-none",
                          placingStamp === st.kind ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-700",
                        ].join(" ")}
                        style={{ fontFamily: "SignItText" }}
                      >
                        {st.glyph}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-500">Tap each box on the page to tick it.</p>
                </div>
              ) : selected ? (
                selectedSection
              ) : sheet === "tools" ? (
                <div className="px-4 pb-4 grid grid-cols-3 gap-2">
                  {[
                    { label: "Initials", icon: <InitialsIcon />, onClick: () => setSigModal("initials") },
                    { label: "Image", icon: <ImageIcon />, onClick: () => imageInputRef.current?.click() },
                    { label: "Whiteout", icon: <WhiteoutIcon />, onClick: addWhiteout },
                    { label: "Highlight", icon: <HighlightIcon />, onClick: () => addShape("highlight") },
                    ...SHAPE_TOOLS.map(t => ({
                      label: SHAPE_LABELS[t.shape],
                      icon: <span className="text-base leading-none">{t.glyph}</span>,
                      onClick: () => addShape(t.shape),
                    })),
                  ].map(t => (
                    <button
                      key={t.label}
                      onClick={() => { setSheet(null); t.onClick(); }}
                      disabled={!ready}
                      className="flex flex-col items-center justify-center gap-1 h-16 rounded-xl border border-slate-200 text-[11px] font-bold text-slate-600 active:bg-slate-100 disabled:opacity-40"
                    >
                      {t.icon}
                      {t.label}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  {formSection}
                  {listSection}
                  {exportSection}
                </>
              )}
            </div>
          )}

          <nav aria-label="Tools" className="grid grid-cols-6 gap-1 px-1.5 pt-1.5 pb-safe">
            {[
              { label: "Sign", icon: <SignatureIcon />, onClick: () => { setPlacingStamp(null); setSigModal("signature"); } },
              { label: "Text", icon: <TextIcon />, onClick: addText },
              { label: "Date", icon: <CalendarIcon />, onClick: addDate },
              {
                label: "Tick",
                icon: <span className="text-base leading-none" style={{ fontFamily: "SignItText" }}>✓</span>,
                onClick: () => { setSelectedId(null); setPlacingStamp(p => (p ? null : lastStamp)); },
                active: placingStamp !== null,
              },
              {
                label: "More",
                icon: <ShapeIcon />,
                onClick: () => { setSelectedId(null); setPlacingStamp(null); setSheet(v => (v === "tools" ? null : "tools")); },
                active: sheet === "tools" && !selected,
              },
            ].map(t => (
              <button
                key={t.label}
                onClick={t.onClick}
                disabled={!ready}
                aria-pressed={t.active}
                className={[
                  "flex flex-col items-center justify-center gap-0.5 h-12 rounded-xl text-[11px] font-bold transition-colors disabled:opacity-40",
                  t.active ? "bg-blue-600 text-white" : "text-slate-600 active:bg-slate-100",
                ].join(" ")}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
            <button
              onClick={() => { setSelectedId(null); setPlacingStamp(null); setSheet(v => (v === "more" ? null : "more")); }}
              aria-expanded={sheet === "more" && !selected}
              className="relative flex flex-col items-center justify-center gap-0.5 h-12 rounded-xl bg-blue-700 text-white text-[11px] font-bold"
            >
              <DownloadIcon />
              Export
              {placements.length > 0 && (
                <span className="absolute top-1 right-1.5 min-w-4 h-4 px-1 rounded-full bg-white text-blue-700 text-[9px] leading-4">{placements.length}</span>
              )}
            </button>
          </nav>
        </div>
      )}

      {/* ── Phone: typing bar above the keyboard ──
          Text on a fitted phone page is tiny, so it's typed here at a
          readable size while the box on the page updates live. */}
      {isPhone && editingText && (
        <div className="shrink-0 flex items-end gap-2 px-3 pt-2 pb-safe bg-white border-t border-slate-200 z-20">
          <textarea
            autoFocus
            rows={Math.min(4, Math.max(1, editingText.text.split("\n").length))}
            value={editingText.text}
            placeholder={TEXT_PLACEHOLDER}
            aria-label="Text box content"
            spellCheck={false}
            onChange={e => changeText(editingText.id, e.target.value)}
            onBlur={endEditing}
            onFocus={e => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
            className="flex-1 min-w-0 resize-none rounded-xl border border-slate-300 px-3 py-2 text-base leading-snug focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <button
            onMouseDown={e => e.preventDefault()}
            onClick={() => (document.activeElement as HTMLElement | null)?.blur()}
            className="h-10 px-4 rounded-full bg-blue-700 text-white text-sm font-bold shrink-0"
          >
            Done
          </button>
        </div>
      )}

      {/* Rendering / error / notice toast */}
      {(isRendering || pdfError || notice) && (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-30 flex justify-center px-4" aria-live="polite">
          <div className={[
            "rounded-xl border px-4 py-2.5 text-sm font-medium shadow-lg shadow-slate-200/80 backdrop-blur-sm",
            pdfError
              ? "border-rose-200 bg-rose-50 text-rose-600"
              : "border-slate-200 bg-white/95 text-slate-600",
          ].join(" ")}>
            {pdfError || notice || "Rendering page…"}
          </div>
        </div>
      )}

      {sigModal && (
        <SignatureModal
          mode={sigModal}
          sessionSignatures={signatures
            .map((s, index) => ({ index, kind: assetKind(s), name: s.name, url: s.url, libraryId: s.libraryId }))
            .filter(s => s.kind === sigModal)}
          onChoose={chooseSignature}
          onSaveToLibrary={saveSessionSignatureToLibrary}
          onClose={() => setSigModal(null)}
        />
      )}

      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) addImage(file);
        }}
      />

      {passwordDialog}

      {copyOpen && selected && (
        <CopyToPagesDialog
          totalPages={totalPages}
          currentPage={currentPage}
          itemLabel={
            isRect(selected) ? "this whiteout"
              : isShape(selected) ? `this ${SHAPE_LABELS[selected.shape].toLowerCase()}`
              : isText(selected) ? (selected.stamp ? "this mark" : "this text")
              : `this ${ASSET_LABELS[assetKind(selectedAsset)].toLowerCase()}`
          }
          onCopy={copyToPages}
          onClose={() => setCopyOpen(false)}
        />
      )}
    </div>
  );
}
