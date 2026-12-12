// Words a learner typed on a link but has not checked or saved yet (offline problem 2).
// Kept in this browser only and never sent on their own. Cleared after a successful check or
// save, on "Delete all progress" and on sign-out,
// including when the server answers 401. A network error or any other server error keeps them.
const PREFIX = "ek.draft.";
const keyOf = (sheetId: string, linkId: number) => `${PREFIX}${sheetId}.${linkId}`;

function storage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

export function readDraft(sheetId: string, linkId: number): string | null {
  try { return storage()?.getItem(keyOf(sheetId, linkId)) ?? null; } catch { return null; }
}

export function writeDraft(sheetId: string, linkId: number, text: string): void {
  const s = storage();
  if (!s) return;
  try {
    if (text.trim()) s.setItem(keyOf(sheetId, linkId), text);
    else s.removeItem(keyOf(sheetId, linkId));
  } catch { /* private mode or full */ }
}

export function clearDraft(sheetId: string, linkId: number): void {
  try { storage()?.removeItem(keyOf(sheetId, linkId)); } catch { /* ignore */ }
}

export function clearAllDrafts(): void {
  const s = storage();
  if (!s) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(PREFIX)) keys.push(k); }
    keys.forEach((k) => s.removeItem(k));
  } catch { /* ignore */ }
}
