"use client";

import type { AssetKind, FormValue, PageRef, Placement } from "@/lib/types";

/**
 * On-device persistence (IndexedDB): the current editing session, so a
 * reload doesn't lose work, and a library of saved signatures. Nothing is
 * sent anywhere. Every call degrades to a no-op if storage is unavailable
 * (private windows, blocked site data).
 */

const DB_NAME = "sign-it";
const DB_VERSION = 1;
const FILES = "files";           // id -> StoredFile (blobs are written once)
const SIGNATURES = "signatures"; // id -> LibrarySignature
const SESSION = "session";       // "current" -> SessionRecord

export type StoredFile = { id: string; name: string; blob: Blob };

export type LibrarySignature = {
  id: string; name: string; blob: Blob; createdAt: number;
  /** Older entries have none: they are signatures */
  kind?: "signature" | "initials";
};

export type SessionState = {
  placements: Placement[];
  pages: PageRef[];
  formValues: Record<string, FormValue>;
  flattenForm: boolean;
  simulateScan: boolean;
  currentPage: number;
};

export type Session = SessionState & {
  sources: StoredFile[];
  signatures: (StoredFile & { libraryId?: string; kind?: AssetKind })[];
  updatedAt: number;
};

type SessionRecord = SessionState & {
  sourceIds: string[];
  signatures: { id: string; libraryId?: string; kind?: AssetKind }[];
  updatedAt: number;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of [FILES, SIGNATURES, SESSION]) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function run<T>(stores: string[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb().then(db => new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const req = fn(tx);
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

async function safely<T>(fallback: T, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    console.warn("[storage]", err);
    return fallback;
  }
}

// ── Session ──────────────────────────────────────────────────────────────

const writtenFiles = new Set<string>();

export function saveSession(session: Omit<Session, "updatedAt">): Promise<void> {
  return safely(undefined, async () => {
    const files = [...session.sources, ...session.signatures].filter(f => !writtenFiles.has(f.id));
    const record: SessionRecord = {
      placements: session.placements,
      pages: session.pages,
      formValues: session.formValues,
      flattenForm: session.flattenForm,
      simulateScan: session.simulateScan,
      currentPage: session.currentPage,
      sourceIds: session.sources.map(s => s.id),
      signatures: session.signatures.map(s => ({ id: s.id, libraryId: s.libraryId, kind: s.kind })),
      updatedAt: Date.now(),
    };
    const keep = new Set([...record.sourceIds, ...record.signatures.map(s => s.id)]);
    await run([FILES, SESSION], "readwrite", tx => {
      const fileStore = tx.objectStore(FILES);
      for (const f of files) fileStore.put({ id: f.id, name: f.name, blob: f.blob } satisfies StoredFile, f.id);
      tx.objectStore(SESSION).put(record, "current");
      // Drop files that belonged to an earlier session.
      const keys = fileStore.getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result) if (!keep.has(String(key))) fileStore.delete(key);
      };
    });
    for (const f of files) writtenFiles.add(f.id);
  });
}

export function loadSession(): Promise<Session | null> {
  return safely(null, async () => {
    const record = await run<SessionRecord>([SESSION], "readonly", tx => tx.objectStore(SESSION).get("current"));
    if (!record) return null;
    const ids = [...record.sourceIds, ...record.signatures.map(s => s.id)];
    const files = await run<StoredFile[]>([FILES], "readonly", tx => tx.objectStore(FILES).getAll());
    const byId = new Map((files ?? []).map(f => [f.id, f]));
    if (ids.some(id => !byId.has(id))) return null;
    for (const id of ids) writtenFiles.add(id);
    return {
      placements: record.placements,
      pages: record.pages,
      formValues: record.formValues ?? {},
      flattenForm: record.flattenForm ?? false,
      simulateScan: record.simulateScan ?? false,
      currentPage: record.currentPage ?? 1,
      sources: record.sourceIds.map(id => byId.get(id)!),
      signatures: record.signatures.map(s => ({ ...byId.get(s.id)!, libraryId: s.libraryId, kind: s.kind })),
      updatedAt: record.updatedAt,
    };
  });
}

export function clearSession(): Promise<void> {
  return safely(undefined, async () => {
    await run([FILES, SESSION], "readwrite", tx => {
      tx.objectStore(FILES).clear();
      tx.objectStore(SESSION).delete("current");
    });
    writtenFiles.clear();
  });
}

// ── Signature library ────────────────────────────────────────────────────

export function listSavedSignatures(kind: "signature" | "initials" = "signature"): Promise<LibrarySignature[]> {
  return safely([], async () => {
    const all = await run<LibrarySignature[]>([SIGNATURES], "readonly", tx => tx.objectStore(SIGNATURES).getAll());
    return (all ?? []).filter(s => (s.kind ?? "signature") === kind).sort((a, b) => b.createdAt - a.createdAt);
  });
}

export function saveSignature(sig: LibrarySignature): Promise<boolean> {
  return safely(false, async () => {
    await run([SIGNATURES], "readwrite", tx => { tx.objectStore(SIGNATURES).put(sig, sig.id); });
    return true;
  });
}

export function deleteSavedSignature(id: string): Promise<void> {
  return safely(undefined, async () => {
    await run([SIGNATURES], "readwrite", tx => { tx.objectStore(SIGNATURES).delete(id); });
  });
}
