"use client";

import { useEffect, useState } from "react";
import UploadZone from "@/components/UploadZone";
import { usePdfUnlock } from "@/components/PasswordDialog";
import type PdfEditorType from "@/components/PdfEditor";
import type { EditorInit } from "@/components/PdfEditor";
import { clearSession, loadSession, type Session } from "@/lib/storage";

// The editor is browser-only and large, so it's loaded on demand (and warmed
// up early, below). It is rendered directly once loaded rather than through
// next/dynamic: a lazy component makes React hold back the reveal for ~300 ms.
let editorModule: Promise<typeof import("@/components/PdfEditor")> | null = null;
function loadEditor() {
  editorModule ??= import("@/components/PdfEditor");
  editorModule.catch(() => { editorModule = null; });
  return editorModule;
}

const REPO_URL = "https://github.com/Avaggrigoryan/sign-it";

/* ── SVG icon helpers ── */
const PdfIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="16" y1="13" x2="8" y2="13" />
    <line x1="16" y1="17" x2="8" y2="17" />
    <polyline points="10 9 9 9 8 9" />
  </svg>
);
const SignatureIcon = () => (
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 17c3-3 4-9 7-9s2 6 5 6 3-4 5-4" />
    <line x1="3" y1="21" x2="21" y2="21" />
  </svg>
);
const ArrowRightIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="5" y1="12" x2="19" y2="12" />
    <polyline points="12 5 19 12 12 19" />
  </svg>
);
const CheckIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);
const ShieldIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  </svg>
);

function StepBadge({ n, done }: { n: number; done: boolean }) {
  return (
    <div className={[
      "flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold shrink-0 transition-all duration-200",
      done ? "bg-blue-600 text-white shadow-sm shadow-blue-200" : "bg-slate-200 text-slate-500",
    ].join(" ")}>
      {done ? <CheckIcon /> : n}
    </div>
  );
}

type Resumable = { session: Session; summary: string };

function timeAgo(ms: number): string {
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(ms).toLocaleDateString();
}

export default function Home() {
  const [editor, setEditor]     = useState<{ key: string; init: EditorInit } | null>(null);
  const [pdfFile, setPdfFile]   = useState<File | null>(null);
  const [sigFiles, setSigFiles] = useState<File[]>([]);
  const [resumable, setResumable] = useState<Resumable | null>(null);
  const [showSigUpload, setShowSigUpload] = useState(false);
  const [opening, setOpening]   = useState(false);
  const [PdfEditor, setPdfEditor] = useState<typeof PdfEditorType | null>(null);
  const { prepare: preparePdf, dialog: passwordDialog } = usePdfUnlock();

  // Signatures are optional: a PDF alone is enough to add text or fill forms.
  const canOpenEditor = pdfFile !== null;

  // Everyone who lands here opens a PDF next, so fetch the editor and boot
  // pdf.js (~3 MB in all) while they pick a file, once the page has settled,
  // instead of making them wait for it after clicking "Open Editor".
  useEffect(() => {
    const warmUp = () => {
      loadEditor().catch(() => undefined);
      import("@/lib/pdfjs").then(m => m.warmUpPdfjs()).catch(() => undefined);
    };
    if ("requestIdleCallback" in window) {
      const id = requestIdleCallback(warmUp, { timeout: 1500 });
      return () => cancelIdleCallback(id);
    }
    const t = setTimeout(warmUp, 300);
    return () => clearTimeout(t);
  }, []);

  // Offer to pick up where the user left off (saved on this device only).
  useEffect(() => {
    if (editor) return;
    let cancelled = false;
    loadSession().then(session => {
      if (cancelled || !session) return;
      const n = session.placements.length;
      const summary = `${session.sources[0]?.name ?? "PDF"} · ${n} item${n === 1 ? "" : "s"} · saved ${timeAgo(session.updatedAt)}`;
      setResumable({ session, summary });
    });
    return () => { cancelled = true; };
  }, [editor]);

  async function openNew() {
    if (!pdfFile || opening) return;
    setOpening(true);
    try {
      // Password-protected PDFs are opened (decrypted) here, on the device.
      const [prepared, editorMod] = await Promise.all([preparePdf(pdfFile, pdfFile.name), loadEditor()]);
      if (!prepared) return;
      setPdfEditor(() => editorMod.default);
      setEditor({
        key: crypto.randomUUID(),
        init: {
          sources: [{ id: crypto.randomUUID(), name: pdfFile.name, blob: prepared.blob }],
          signatures: sigFiles.map(f => ({ id: crypto.randomUUID(), name: f.name.replace(/\.[^.]+$/, ""), blob: f, kind: "signature" as const })),
          notice: prepared.unlocked ? "Password protection removed so the PDF can be edited. The exported copy won't need a password." : undefined,
        },
      });
    } finally {
      setOpening(false);
    }
  }

  async function resume() {
    if (!resumable) return;
    const { sources, signatures, placements, pages, formValues, flattenForm, simulateScan, currentPage } = resumable.session;
    const editorMod = await loadEditor();
    setPdfEditor(() => editorMod.default);
    setEditor({
      key: crypto.randomUUID(),
      init: { sources, signatures, state: { placements, pages, formValues, flattenForm, simulateScan, currentPage } },
    });
  }

  async function discard() {
    await clearSession();
    setResumable(null);
  }

  /* ── Editor view ── */
  if (editor && PdfEditor) {
    return <PdfEditor key={editor.key} init={editor.init} onBack={() => setEditor(null)} />;
  }

  /* ── Upload view ── */
  return (
    <div className="flex flex-col min-h-screen bg-[#F5F9FF]">

      {/* ── Header ── */}
      <header className="flex flex-wrap gap-2 items-center justify-between px-4 sm:px-8 py-2.5 sm:py-4 border-b border-slate-200 sticky top-0 z-10 bg-white/90 backdrop-blur-sm shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-blue-700 shadow-sm">
            <span className="text-white"><CheckIcon /></span>
          </div>
          <span className="font-bold text-slate-900 tracking-tight text-lg">Sign It</span>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium">
          <ShieldIcon />
          <span className="hidden sm:inline">100% local — your files never leave this device</span>
          <span className="sm:hidden">Files stay on this device</span>
        </div>
      </header>

      {/* ── Main ── */}
      <main className="flex flex-col flex-1 items-center px-4 sm:px-6 py-6 sm:py-16 gap-6 sm:gap-14">

        {/* ── Hero ── */}
        <div className="flex flex-col items-center gap-3 sm:gap-4 text-center max-w-xl">
          <div className="hidden sm:inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-blue-200 bg-blue-50 text-blue-700 text-xs font-semibold mb-1 shadow-sm">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
            Free &amp; open source · no account needed
          </div>
          <h1 className="text-[clamp(1.5rem,8vw,1.875rem)] sm:text-5xl font-bold tracking-tight text-slate-900 leading-tight">
            Sign your PDF
            <span className="text-blue-600"> your way</span>
          </h1>
          <p className="text-slate-500 text-sm sm:text-base leading-relaxed max-w-md">
            <span className="sm:hidden">
              Sign, fill in and rearrange PDFs right on your phone. Free, with no account.
            </span>
            <span className="hidden sm:inline">
              Upload a PDF, then draw, type or upload your signature and initials.
              Add text, dates, tick marks, images and highlights, fill in forms,
              rearrange pages, and export — all on your device, with an optional
              scan look.
            </span>
          </p>
        </div>

        {/* ── Step tracker ── */}
        <div className="hidden sm:flex flex-wrap items-center justify-center gap-3 text-sm">
          <StepBadge n={1} done={canOpenEditor} />
          <span className={`font-medium ${canOpenEditor ? "text-slate-700" : "text-slate-400"}`}>Upload files</span>
          <div className="w-10 h-px bg-slate-200 hidden sm:block" />
          <StepBadge n={2} done={false} />
          <span className="text-slate-400 font-medium">Sign &amp; fill</span>
          <div className="w-10 h-px bg-slate-200 hidden sm:block" />
          <StepBadge n={3} done={false} />
          <span className="text-slate-400 font-medium">Export PDF</span>
        </div>

        {/* ── Upload zones ── */}
        <div className="w-full max-w-3xl flex flex-col gap-5">
          {resumable && (
            <div className="flex flex-wrap items-center gap-3 justify-between rounded-xl border border-blue-200 bg-blue-50 px-4 py-3.5 shadow-sm">
              <div className="flex flex-col min-w-0">
                <span className="text-sm font-bold text-blue-900">Continue where you left off</span>
                <span className="text-xs text-blue-800/80 truncate">{resumable.summary}</span>
              </div>
              <div className="flex gap-2 shrink-0">
                <button onClick={discard} className="tap rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-white/70">
                  Discard
                </button>
                <button onClick={resume} className="tap rounded-lg bg-blue-700 hover:bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm">
                  Continue
                </button>
              </div>
            </div>
          )}

          <p className="hidden sm:block text-[11px] font-bold uppercase tracking-widest text-slate-400">
            Step 1 — Upload your files
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <label className="text-sm font-semibold text-slate-700">PDF Document</label>
              <UploadZone
                label="Upload your PDF"
                subLabel="Any PDF document to sign"
                accept=".pdf,application/pdf"
                icon={<PdfIcon />}
                file={pdfFile}
                onFileSelect={setPdfFile}
                onClear={() => setPdfFile(null)}
              />
            </div>
            {/* On phones the optional signature upload is folded away: signatures
                are easier to draw or type in the editor there. */}
            {!showSigUpload && sigFiles.length === 0 && (
              <button
                onClick={() => setShowSigUpload(true)}
                className="tap sm:hidden text-sm font-semibold text-blue-700 py-2"
              >
                + Upload signature images (optional)
              </button>
            )}
            <div className={`flex-col gap-2 ${showSigUpload || sigFiles.length > 0 ? "flex" : "hidden sm:flex"}`}>
              <label className="text-sm font-semibold text-slate-700">
                Signature Images <span className="font-medium text-slate-400">(optional)</span>
              </label>
              <UploadZone
                label="Upload your signatures"
                subLabel="PNG or JPEG — or draw one in the editor"
                accept="image/png,image/jpeg,image/jpg"
                icon={<SignatureIcon />}
                multiple
                files={sigFiles}
                onFilesSelect={setSigFiles}
                onClear={() => setSigFiles([])}
              />
            </div>
          </div>

          {/* ── File summary strip ── */}
          {(pdfFile || sigFiles.length > 0) && (
            <div className="hidden sm:flex flex-wrap gap-4 px-4 py-3.5 rounded-xl bg-white border border-slate-200 text-xs text-slate-500 shadow-sm">
              {pdfFile && (
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0" />
                  <span className="text-slate-700 font-semibold">{pdfFile.name}</span>
                  <span className="text-slate-400">{(pdfFile.size / 1024).toFixed(1)} KB</span>
                </div>
              )}
              {pdfFile && sigFiles.length > 0 && <div className="w-px bg-slate-200 self-stretch" />}
              {sigFiles.length > 0 && (
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-400 shrink-0" />
                  <span className="text-slate-700 font-semibold">
                    {sigFiles.length === 1 ? sigFiles[0].name : `${sigFiles.length} signatures`}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* ── CTA (pinned to the bottom of the screen on phones once a PDF is chosen) ── */}
          <div className={canOpenEditor ? "sticky bottom-0 -mx-4 px-4 pt-2 pb-safe bg-[#F5F9FF]/95 backdrop-blur sm:static sm:m-0 sm:p-0 sm:bg-transparent" : "hidden sm:block"}>
          <button
            disabled={!canOpenEditor}
            onClick={openNew}
            className={[
              "flex items-center justify-center gap-2.5 w-full py-4 rounded-xl font-bold text-sm transition-all duration-200",
              canOpenEditor
                ? "bg-blue-700 hover:bg-blue-600 text-white shadow-lg shadow-blue-900/20 active:scale-[0.98]"
                : "bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200",
            ].join(" ")}
          >
            {canOpenEditor
              ? opening ? "Opening…" : (<>Open Editor <ArrowRightIcon /></>)
              : "Upload a PDF to continue"}
          </button>
          </div>
        </div>

        {/* ── Feature pills ── */}
        <div className="flex flex-wrap items-center justify-center gap-2.5 max-w-xl">
          {[
            "Draw, type or upload signatures",
            "Initials on every page",
            "Text, dates & tick marks",
            "Images, shapes & highlights",
            "Opens password-protected PDFs",
            "Fill PDF forms",
            "Rotate, reorder & merge pages",
            "Scan simulation",
            "Autosaves on this device",
            "No server upload",
          ].map((f) => (
            <span key={f} className="px-3 py-1.5 rounded-full text-xs text-slate-500 border border-slate-200 bg-white shadow-sm font-medium">
              {f}
            </span>
          ))}
        </div>
      </main>

      <footer className="py-5 text-center text-xs text-slate-400 border-t border-slate-200 bg-white">
        Sign It · Built with Next.js, Rust/WebAssembly, pdf-lib &amp; pdf.js ·{" "}
        <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-block py-2 font-semibold text-blue-700 hover:underline">
          Source code
        </a>
      </footer>
      {passwordDialog}
    </div>
  );
}
