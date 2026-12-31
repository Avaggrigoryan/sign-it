"use client";

import { useCallback, useRef, useState } from "react";
import { decryptPdf } from "@/lib/pdfDecrypt";

type Request = { fileName: string; wrong: boolean; resolve: (password: string | null) => void };

export type PreparedPdf = {
  blob: Blob;
  /** The file was encrypted and has been opened (decrypted) on this device */
  unlocked: boolean;
};

/**
 * Opens password-protected PDFs before they reach the editor: files that only
 * restrict printing or editing open straight away; files that need a
 * password to open ask for it. Returns the `prepare` function and the dialog
 * to render.
 */
export function usePdfUnlock(): { prepare: (file: File | Blob, fileName: string) => Promise<PreparedPdf | null>; dialog: React.ReactNode } {
  const [request, setRequest] = useState<Request | null>(null);

  const ask = useCallback((fileName: string, wrong: boolean) =>
    new Promise<string | null>(resolve => setRequest({ fileName, wrong, resolve })), []);

  const prepare = useCallback(async (file: File | Blob, fileName: string): Promise<PreparedPdf | null> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let result = await decryptPdf(bytes, "");
    let wrong = false;
    while (result.status === "password") {
      const password = await ask(fileName, wrong);
      if (password === null) return null;
      result = await decryptPdf(bytes, password);
      wrong = true;
    }
    if (result.status === "ok") {
      return { blob: new Blob([result.bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }), unlocked: true };
    }
    // Not encrypted, or a protection we can't remove: let the viewer try as is.
    return { blob: file, unlocked: false };
  }, [ask]);

  const dialog = request && (
    <PasswordDialog
      key={`${request.fileName}-${request.wrong}`}
      fileName={request.fileName}
      wrong={request.wrong}
      onSubmit={password => { setRequest(null); request.resolve(password); }}
      onCancel={() => { setRequest(null); request.resolve(null); }}
    />
  );

  return { prepare, dialog };
}

function PasswordDialog({ fileName, wrong, onSubmit, onCancel }: {
  fileName: string;
  wrong: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm sm:p-3" onPointerDown={onCancel}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Password needed"
        className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl p-5 pb-safe flex flex-col gap-3 w-full sm:max-w-sm"
        onPointerDown={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); onSubmit(password); }}
        onKeyDown={e => { if (e.key === "Escape") onCancel(); }}
      >
        <h2 className="text-sm font-bold text-slate-800">This PDF is password protected</h2>
        <p className="text-xs leading-relaxed text-slate-500">
          Enter the password to open <span className="font-semibold text-slate-700 break-all">{fileName}</span>.
          It&apos;s checked on this device only. The exported copy won&apos;t need a password.
        </p>
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            autoFocus
            type={show ? "text" : "password"}
            value={password}
            onChange={e => setPassword(e.target.value)}
            aria-label="Password"
            aria-invalid={wrong}
            autoComplete="off"
            className={[
              "flex-1 min-w-0 rounded-lg border px-3 py-2 text-base sm:text-sm focus:outline-none focus:ring-1",
              wrong ? "border-rose-300 focus:border-rose-400 focus:ring-rose-300" : "border-slate-200 focus:border-blue-400 focus:ring-blue-300",
            ].join(" ")}
          />
          <button
            type="button"
            onClick={() => { setShow(v => !v); inputRef.current?.focus(); }}
            className="tap rounded-lg bg-slate-100 hover:bg-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600"
          >
            {show ? "Hide" : "Show"}
          </button>
        </div>
        {wrong && <p className="text-xs font-medium text-rose-600">That password didn&apos;t work. Please try again.</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onCancel} className="tap rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button type="submit" disabled={!password} className="tap rounded-lg bg-blue-700 hover:bg-blue-600 disabled:bg-slate-200 disabled:text-slate-400 px-4 py-2 text-xs font-bold text-white">
            Open
          </button>
        </div>
      </form>
    </div>
  );
}
