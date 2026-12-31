"use client";

import { useEffect, useState } from "react";
import { selectPages, type PageSelection } from "@/lib/pageModel";

interface Props {
  totalPages: number;
  currentPage: number;
  itemLabel: string;
  onCopy: (pages: number[]) => void;
  onClose: () => void;
}

const OPTIONS: { value: PageSelection; label: string }[] = [
  { value: "all",    label: "All pages" },
  { value: "odd",    label: "Odd pages (1, 3, 5…)" },
  { value: "even",   label: "Even pages (2, 4, 6…)" },
  { value: "custom", label: "Pages…" },
];

export default function CopyToPagesDialog({ totalPages, currentPage, itemLabel, onCopy, onClose }: Props) {
  const [selection, setSelection] = useState<PageSelection>("all");
  const [custom, setCustom] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pages = selectPages(selection, totalPages, custom);
  const targets = pages?.filter(p => p !== currentPage) ?? null;
  const invalid = selection === "custom" && custom.trim() !== "" && pages === null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm sm:p-3" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Copy to pages"
        className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl p-5 pb-safe flex flex-col gap-4 w-full sm:max-w-sm"
        onPointerDown={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-800">Copy {itemLabel} to…</h2>
          <button onClick={onClose} aria-label="Close" className="tap -my-2 -mr-2 px-2 text-slate-400 hover:text-slate-700 text-lg leading-none">×</button>
        </div>
        <div className="flex flex-col gap-2">
          {OPTIONS.map(o => (
            <label key={o.value} className="flex items-center gap-2 py-2 sm:py-0 text-sm text-slate-700 select-none">
              <input
                type="radio"
                name="copy-pages"
                checked={selection === o.value}
                onChange={() => setSelection(o.value)}
                className="accent-blue-600"
              />
              {o.label}
            </label>
          ))}
          {selection === "custom" && (
            <input
              autoFocus
              value={custom}
              onChange={e => setCustom(e.target.value)}
              placeholder={`e.g. 1-3, 5, 8-${totalPages}`}
              aria-label="Page numbers"
              aria-invalid={invalid}
              className={[
                "ml-6 rounded-lg border px-3 py-1.5 text-base sm:text-sm focus:outline-none focus:ring-1",
                invalid ? "border-rose-300 focus:ring-rose-300" : "border-slate-200 focus:border-blue-400 focus:ring-blue-300",
              ].join(" ")}
            />
          )}
        </div>
        <p className="text-xs text-slate-500 min-h-4">
          {invalid
            ? `Use page numbers between 1 and ${totalPages}, like 1-3, 5.`
            : targets && targets.length > 0
              ? `Adds a copy in the same spot on ${targets.length} page${targets.length === 1 ? "" : "s"}.`
              : targets ? "No other pages selected." : ""}
        </p>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="tap rounded-lg bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-semibold text-slate-600">
            Cancel
          </button>
          <button
            disabled={!targets || targets.length === 0}
            onClick={() => targets && onCopy(targets)}
            className="tap rounded-lg bg-blue-700 hover:bg-blue-600 disabled:bg-slate-200 disabled:text-slate-400 px-4 py-2 text-xs font-bold text-white"
          >
            Copy
          </button>
        </div>
      </div>
    </div>
  );
}
