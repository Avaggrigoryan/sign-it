"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PageRef } from "@/lib/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PdfDoc = any;

interface Props {
  pages: PageRef[];
  /** Loaded pdf.js documents, by source index */
  getDoc: (doc: number) => PdfDoc | undefined;
  /** Bumps whenever a new source document finishes loading */
  docsVersion: number;
  /** Stable ids of the source documents, for caching thumbnails */
  sourceIds: string[];
  currentPage: number;
  itemCounts: number[];
  onSelect: (page: number) => void;
  onRotate: (page: number) => void;
  onDelete: (page: number) => void;
  onMove: (page: number, delta: -1 | 1) => void;
  onAddPdf: (file: File) => void;
  /**
   * Hold off rendering thumbnails, e.g. while the main page renders: pdf.js
   * renders one page at a time, so thumbnails would delay the page in view.
   */
  paused?: boolean;
  /** Page number box, shown beside the page actions on phones */
  pageJump?: ReactNode;
  className?: string;
}

const THUMB_WIDTH = 104;
const thumbCache = new Map<string, string>();

function Thumbnail({ pageRef, getDoc, docsVersion, sourceId, paused }: { pageRef: PageRef; getDoc: Props["getDoc"]; docsVersion: number; sourceId: string; paused: boolean }) {
  const key = `${sourceId}:${pageRef.index}:${pageRef.rotation}`;
  const holderRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [rendered, setRendered] = useState<{ key: string; url: string } | null>(null);
  const url = rendered?.key === key ? rendered.url : thumbCache.get(key);

  useEffect(() => {
    const el = holderRef.current;
    if (!el) return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setVisible(true); io.disconnect(); }
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || paused || thumbCache.has(key)) return;
    const doc = getDoc(pageRef.doc);
    if (!doc) return;
    let cancelled = false;
    (async () => {
      const page = await doc.getPage(pageRef.index + 1);
      const rotation = (page.rotate + pageRef.rotation) % 360;
      const base = page.getViewport({ scale: 1, rotation });
      const viewport = page.getViewport({ scale: (THUMB_WIDTH * 2) / base.width, rotation });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.7);
      thumbCache.set(key, dataUrl);
      if (!cancelled) setRendered({ key, url: dataUrl });
    })().catch(err => console.warn("[thumbnail]", err));
    return () => { cancelled = true; };
  }, [visible, paused, key, pageRef, getDoc, docsVersion]);

  return (
    <div ref={holderRef} className="w-full bg-white min-h-[60px] flex items-center justify-center">
      {url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={url} alt="" className="block w-full h-auto" draggable={false} />
        : <div className="w-full aspect-[3/4] bg-slate-100 animate-pulse" />}
    </div>
  );
}

const iconBtn = "w-6 h-6 flex items-center justify-center rounded-md bg-white/95 border border-slate-200 text-slate-600 hover:text-blue-700 hover:border-blue-300 disabled:opacity-30 disabled:pointer-events-none shadow-sm";

const rowBtn = "w-11 h-10 flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-600 active:bg-slate-100 disabled:opacity-30";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export default function PageThumbnails({
  pages, getDoc, docsVersion, sourceIds, currentPage, itemCounts, onSelect, onRotate, onDelete, onMove, onAddPdf, paused = false, pageJump, className = "flex",
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [currentPage]);

  return (
    <nav
      aria-label="Pages"
      className={`${className} flex-col bg-slate-50 border-b lg:border-b-0 lg:border-r border-slate-200 lg:w-40 shrink-0 min-h-0`}
    >
      <div className="flex lg:flex-col gap-3 overflow-x-auto lg:overflow-x-hidden lg:overflow-y-auto overscroll-contain p-3 lg:flex-1 lg:min-h-0">
        {pages.map((ref, i) => {
          const page = i + 1;
          const active = page === currentPage;
          return (
            <div
              key={ref.id}
              ref={active ? activeRef : undefined}
              className="group relative shrink-0 w-[88px] lg:w-full flex flex-col items-center gap-1"
            >
              <button
                onClick={() => onSelect(page)}
                aria-label={`Go to page ${page}`}
                aria-current={active ? "page" : undefined}
                className={[
                  "w-full overflow-hidden rounded-md border-2 transition-colors",
                  active ? "border-blue-500 shadow-md" : "border-slate-200 hover:border-slate-300",
                ].join(" ")}
              >
                <Thumbnail pageRef={ref} getDoc={getDoc} docsVersion={docsVersion} sourceId={sourceIds[ref.doc] ?? String(ref.doc)} paused={paused} />
              </button>
              <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 tabular-nums">
                {page}
                {itemCounts[i] > 0 && (
                  <span className="rounded-full bg-blue-100 text-blue-700 px-1.5 text-[10px]" title={`${itemCounts[i]} item(s) placed`}>
                    {itemCounts[i]}
                  </span>
                )}
              </div>
              <div className={`absolute top-1 right-1 hidden lg:flex flex-col gap-1 ${active ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"} transition-opacity`}>
                <button className={iconBtn} onClick={() => onRotate(page)} aria-label={`Rotate page ${page}`} title="Rotate clockwise">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></svg>
                </button>
                <button className={iconBtn} onClick={() => onMove(page, -1)} disabled={page === 1} aria-label={`Move page ${page} earlier`} title="Move earlier">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="18 15 12 9 6 15" /></svg>
                </button>
                <button className={iconBtn} onClick={() => onMove(page, 1)} disabled={page === pages.length} aria-label={`Move page ${page} later`} title="Move later">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9" /></svg>
                </button>
                <button className={`${iconBtn} hover:!text-rose-600 hover:!border-rose-300`} onClick={() => onDelete(page)} disabled={pages.length === 1} aria-label={`Delete page ${page}`} title="Delete page">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></svg>
                </button>
              </div>
            </div>
          );
        })}
        <button
          onClick={() => fileRef.current?.click()}
          className="shrink-0 w-[88px] lg:w-full min-h-[80px] rounded-md border-2 border-dashed border-slate-300 hover:border-blue-400 hover:bg-blue-50 text-[11px] font-bold text-slate-500 hover:text-blue-700 flex flex-col items-center justify-center gap-1 p-2 transition-colors"
        >
          <span className="text-lg leading-none">+</span>
          Add PDF
        </button>
      </div>
      {/* Small screens: finger-sized actions for the current page, instead of
          tiny buttons on top of its thumbnail. */}
      <div className="lg:hidden flex items-center gap-1.5 px-3 pb-2.5">
        <div className="flex items-center gap-1.5 flex-1 text-xs font-semibold text-slate-500 whitespace-nowrap">
          {pageJump ?? `Page ${currentPage}`}
        </div>
        <button className={rowBtn} onClick={() => onMove(currentPage, -1)} disabled={currentPage === 1} aria-label="Move page earlier">
          <Icon><path d="M19 12H5M12 19l-7-7 7-7" /></Icon>
        </button>
        <button className={rowBtn} onClick={() => onMove(currentPage, 1)} disabled={currentPage === pages.length} aria-label="Move page later">
          <Icon><path d="M5 12h14M12 5l7 7-7 7" /></Icon>
        </button>
        <button className={rowBtn} onClick={() => onRotate(currentPage)} aria-label="Rotate page">
          <Icon><polyline points="23 4 23 10 17 10" /><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" /></Icon>
        </button>
        <button className={`${rowBtn} !text-rose-600`} onClick={() => onDelete(currentPage)} disabled={pages.length === 1} aria-label="Delete page">
          <Icon><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /></Icon>
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".pdf,application/pdf"
        className="sr-only"
        onChange={e => {
          const f = e.target.files?.[0];
          if (f) onAddPdf(f);
          e.target.value = "";
        }}
      />
    </nav>
  );
}
