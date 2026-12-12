// Optional family account (server: web/app/accounts.py). Without one, everything stays in this
// browser as before. With one, finished sessions and notes are also kept in Mumbai (Firestore,
// asia-south1) for 90 days, without audio or raw transcripts, so a teacher link can show them.
const account = () => store.get("account", null);   // { family, token, nickname }

async function accountApi(path, { method = "GET", body, token } = {}) {
  const sign = token || account()?.token;
  const headers = { "x-device": deviceId(), ...(sign ? { authorization: `Bearer ${sign}` } : {}),
    ...(body ? { "content-type": "application/json" } : {}) };
  const { code, codeRejected } = settings();
  if (code && !codeRejected) headers["x-access-code"] = code;
  const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined,
    keepalive: method !== "GET" });
  const reply = await response.json().catch(() => ({}));
  if (response.status === 401 && !token) store.remove("account");   // signed out elsewhere, or expired
  if (!response.ok) throw Object.assign(new Error(reply.detail || `Request failed (${response.status})`),
    { status: response.status });
  return reply;
}

// The session being done now: a random id, and when it started, its first break and first drift.
function sessionMeta() {
  let meta = store.get("sessionMeta", null);
  if (!meta?.id) {
    meta = { id: (crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`).slice(0, 40),
      startedAt: new Date().toISOString(), firstBreakMs: null, firstDriftMs: null };
    store.set("sessionMeta", meta);
  }
  return meta;
}

function markFirst(name) {   // "firstBreakMs" | "firstDriftMs"
  const meta = sessionMeta();
  if (meta[name] != null) return;
  meta[name] = Math.max(0, Date.now() - Date.parse(meta.startedAt));
  store.set("sessionMeta", meta);
}

// Keep the current session in the family account, if there is one. Never blocks the child.
async function saveSessionOnline() {
  if (!account()) return "local";
  const entries = store.get("session", []).filter(Boolean);
  if (!entries.length) return "empty";
  const meta = sessionMeta();
  try {
    await accountApi("/api/sessions", { method: "POST", body: {
      id: meta.id, startedAt: meta.startedAt, lang: lang(),
      entries: entries.map(({ heard, cleaned, diff, heardBy, ...kept }) => kept),   // stay here
      meta: { firstBreakMs: meta.firstBreakMs, firstDriftMs: meta.firstDriftMs },
      notes: store.get("sessionNotes", {}) } });
    return "saved";
  } catch {
    return "failed";
  }
}
