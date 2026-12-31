"use client";

import { useRef, useState, DragEvent, ChangeEvent } from "react";

interface UploadZoneProps {
  label: string;
  subLabel: string;
  accept: string;
  icon: React.ReactNode;
  onClear: () => void;
  // Single-file mode (default)
  file?: File | null;
  onFileSelect?: (file: File) => void;
  // Multi-file mode
  multiple?: boolean;
  files?: File[];
  onFilesSelect?: (files: File[]) => void;
}

const UploadIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="16 16 12 12 8 16" />
    <line x1="12" y1="12" x2="12" y2="21" />
    <path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3" />
  </svg>
);

export default function UploadZone({
  label,
  subLabel,
  accept,
  icon,
  onClear,
  file = null,
  onFileSelect,
  multiple = false,
  files = [],
  onFilesSelect,
}: UploadZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");

  const MAX_FILE_SIZE = 50 * 1024 * 1024;

  const acceptsFile = (f: File) => {
    const tokens = accept.split(",").map((t) => t.trim().toLowerCase());
    const name = f.name.toLowerCase();
    const type = f.type.toLowerCase();
    return tokens.some((t) => {
      if (t.startsWith(".")) return name.endsWith(t);
      if (t.endsWith("/*")) return type.startsWith(t.slice(0, -1));
      return t === type;
    });
  };

  const handleFile = (f: File) => {
    setError("");
    if (!acceptsFile(f)) {
      setError(`Unsupported file type. Expected ${accept.replaceAll(",", " or ")}.`);
      return;
    }
    if (f.size > MAX_FILE_SIZE) {
      setError(`File too large (${formatBytes(f.size)}). Max 50 MB.`);
      return;
    }
    onFileSelect?.(f);
  };

  const handleFiles = (incoming: File[]) => {
    setError("");
    const valid = incoming.filter(f => acceptsFile(f) && f.size <= MAX_FILE_SIZE);
    if (valid.length === 0) {
      setError(`No valid files. Expected ${accept.replaceAll(",", " or ")}, max 50 MB each.`);
      return;
    }
    onFilesSelect?.(valid);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (multiple) {
      handleFiles(Array.from(e.dataTransfer.files));
    } else {
      const dropped = e.dataTransfer.files[0];
      if (dropped) handleFile(dropped);
    }
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (multiple) {
      handleFiles(Array.from(e.target.files ?? []));
    } else {
      const selected = e.target.files?.[0];
      if (selected) handleFile(selected);
    }
    e.target.value = "";
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const isFilled = multiple ? files.length > 0 : Boolean(file);

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => !isFilled && inputRef.current?.click()}
      className={[
        "relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed",
        "transition-all duration-200 select-none min-h-[150px] sm:min-h-[210px] p-5 sm:p-8 gap-4",
        isFilled
          ? "border-transparent bg-blue-50 cursor-default"
          : dragging
          ? "border-blue-400 bg-blue-50 scale-[1.01] cursor-copy"
          : "border-slate-300 bg-white hover:bg-blue-50/60 hover:border-blue-300 cursor-pointer",
      ].join(" ")}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={handleChange}
      />

      {isFilled ? (
        /* ── Filled state ── */
        <div className="flex flex-col items-center gap-3 w-full text-center">
          <div className="p-3 rounded-xl bg-white border border-blue-100 text-blue-600 shadow-sm">
            {icon}
          </div>
          {multiple ? (
            <div className="flex flex-col gap-1 w-full">
              <p className="font-semibold text-sm text-slate-800">
                {files.length} signature{files.length !== 1 ? "s" : ""} selected
              </p>
              <div className="flex flex-col gap-0.5 max-h-24 overflow-y-auto">
                {files.map((f, i) => (
                  <p key={`${i}-${f.name}`} className="text-xs text-slate-400 truncate">{f.name}</p>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              <p className="font-semibold text-sm text-slate-800 break-all max-w-[240px] leading-snug">
                {file!.name}
              </p>
              <p className="text-xs text-slate-400">{formatBytes(file!.size)}</p>
            </div>
          )}
          <button
            onClick={(e) => { e.stopPropagation(); onClear(); }}
            className="tap px-3 text-xs text-slate-500 hover:text-rose-500 transition-colors underline underline-offset-2"
          >
            {multiple ? "Clear all" : "Remove file"}
          </button>
        </div>
      ) : (
        /* ── Empty state ── */
        <div className="flex flex-col items-center gap-3 text-center pointer-events-none">
          <div className="hidden sm:block p-4 rounded-2xl bg-blue-50 border border-blue-100 text-blue-600">
            {icon}
          </div>
          <div className="flex flex-col gap-1">
            <p className="font-semibold text-slate-700 text-sm">{label}</p>
            <p className="text-xs text-slate-400">{subLabel}</p>
          </div>
          <span className="flex items-center gap-1.5 px-5 py-3 sm:px-3.5 sm:py-1.5 rounded-xl sm:rounded-lg text-sm sm:text-xs font-semibold bg-blue-700 text-white sm:bg-blue-50 sm:text-blue-600 sm:border sm:border-blue-200 shadow-sm">
            <UploadIcon />
            <span className="only-mouse">Click or drop here</span>
            <span className="only-touch">Choose a file</span>
          </span>
          {error && (
            <span className="mt-1 text-xs leading-relaxed text-rose-500 font-medium">
              {error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
