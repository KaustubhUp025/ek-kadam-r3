// Local storage for the learner session, in the exact shapes r3/ui writes:
// - ek.session      (turn.js:50, store.set("session", log))
// - ek.sessionMeta  (account.js:22-37 sessionMeta / markFirst, turn.js:556 reminded)
// Kept inside src/learner/ on purpose: src/lib/storage.ts is owned by another slice.
// Same semantics as state.js `store`: JSON, "ek." prefix, failures ignored (private mode).

import type { SessionLog } from "./machine";

export interface SessionMeta {
  id: string;
  startedAt: string;
  firstBreakMs: number | null;
  firstDriftMs: number | null;
  reminded?: boolean;
}

export type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): KeyValueStorage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function readKey<T>(key: string, fallback: T, storage: KeyValueStorage | null = defaultStorage()): T {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem("ek." + key);
    if (raw === null) return fallback;
    return (JSON.parse(raw) as T) ?? fallback;
  } catch { return fallback; }
}

export function writeKey(key: string, value: unknown, storage: KeyValueStorage | null = defaultStorage()): void {
  if (!storage) return;
  try { storage.setItem("ek." + key, JSON.stringify(value)); } catch { /* private mode */ }
}

export const readSession = (storage?: KeyValueStorage | null): unknown => readKey<unknown>("session", [], storage);
export const writeSession = (log: SessionLog, storage?: KeyValueStorage | null): void => writeKey("session", log, storage);

function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  return (c?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).slice(0, 40);
}

/** sessionMeta() (account.js:22-30): creates and stores one if there is none. */
export function readSessionMeta(storage?: KeyValueStorage | null, now: () => number = Date.now): SessionMeta {
  let meta = readKey<SessionMeta | null>("sessionMeta", null, storage);
  if (!meta?.id) {
    meta = { id: newId(), startedAt: new Date(now()).toISOString(), firstBreakMs: null, firstDriftMs: null };
    writeKey("sessionMeta", meta, storage);
  }
  return meta;
}

/** markFirst (account.js:32-37): the first break / first drift, in ms since the start. */
export function markFirst(name: "firstBreakMs" | "firstDriftMs", storage?: KeyValueStorage | null,
  now: () => number = Date.now): SessionMeta {
  const meta = readSessionMeta(storage, now);
  if (meta[name] != null) return meta;
  meta[name] = Math.max(0, now() - Date.parse(meta.startedAt));
  writeKey("sessionMeta", meta, storage);
  return meta;
}

/** turn.js:556 — the break reminder is offered once per session. */
export function setReminded(storage?: KeyValueStorage | null, now: () => number = Date.now): SessionMeta {
  const meta = { ...readSessionMeta(storage, now), reminded: true };
  writeKey("sessionMeta", meta, storage);
  return meta;
}

/** ms until the break reminder is due, or null if none applies (turn.js:548-552). */
export function reminderDelay(breakAfterMin: number, meta: SessionMeta, now: number): number | null {
  const minutes = Number(breakAfterMin) || 0;
  if (!minutes || meta.reminded) return null;
  return Math.max(0, Date.parse(meta.startedAt) + minutes * 60_000 - now);
}
