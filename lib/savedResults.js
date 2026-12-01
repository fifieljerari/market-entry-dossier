// Saved results, kept ONLY in the visitor's own browser (localStorage).
// Nothing here talks to a server. The same file is used by Market Entry
// Dossier and Campaign Analyser; storage and the clock are passed in so the
// logic can be unit-tested with a fake storage (including a full or
// unavailable one).
//
// Every function returns a status instead of throwing, so a full or blocked
// storage never breaks the page: the result is still shown, just not saved.

export const SCHEMA_VERSION = 1;

// Returns window.localStorage if it can actually be written to, else null
// (private mode, blocked cookies, or storage switched off).
export function openStorage() {
  try {
    const s = window.localStorage;
    const probe = "__saved_results_probe__";
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

function isQuotaError(err) {
  return (
    err &&
    (err.name === "QuotaExceededError" ||
      err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      err.code === 22 ||
      err.code === 1014)
  );
}

function newId(now) {
  return now.toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

// One saved result. `result` is the full response exactly as the page
// received it (minus anything the caller chose not to keep).
export function makeEntry({ app, appVersion, model, promptVersion, inputs, result, sources, now = Date.now(), id }) {
  return {
    schema: SCHEMA_VERSION,
    id: id || newId(now),
    savedAt: new Date(now).toISOString(),
    app,
    appVersion: appVersion || null,
    model: model || null,
    promptVersion: promptVersion || null,
    inputs,
    result,
    sources: Array.isArray(sources) ? sources : [],
  };
}

function isEntry(e) {
  return e && typeof e === "object" && typeof e.id === "string" && typeof e.savedAt === "string" && e.result && typeof e.result === "object";
}

// Reads the saved list, newest first.
// status: "ok" | "unavailable" (no storage) | "corrupt" (unreadable data, ignored)
// Entries older than maxAgeMs (if given) are dropped and the list re-written.
export function loadSaved(storage, { key, maxAgeMs, now = Date.now() } = {}) {
  if (!storage) return { status: "unavailable", entries: [], expired: 0 };
  let raw;
  try {
    raw = storage.getItem(key);
  } catch {
    return { status: "unavailable", entries: [], expired: 0 };
  }
  if (!raw) return { status: "ok", entries: [], expired: 0 };
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: "corrupt", entries: [], expired: 0 };
  }
  if (!Array.isArray(parsed)) return { status: "corrupt", entries: [], expired: 0 };
  const valid = parsed.filter(isEntry);
  const fresh = maxAgeMs ? valid.filter((e) => now - Date.parse(e.savedAt) <= maxAgeMs) : valid;
  const expired = valid.length - fresh.length;
  if (expired > 0) {
    try {
      storage.setItem(key, JSON.stringify(fresh));
    } catch {
      // can't rewrite: still hide the expired ones from the list
    }
  }
  fresh.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
  return { status: valid.length === parsed.length ? "ok" : "corrupt", entries: fresh, expired };
}

function write(storage, key, entries) {
  try {
    storage.setItem(key, JSON.stringify(entries));
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: isQuotaError(err) ? "full" : "error" };
  }
}

// Adds an entry. Never deletes older results to make room: if storage is
// full, it says so and the visitor decides what to delete or export.
// reason: "unavailable" | "full" | "error"
export function saveEntry(storage, entry, { key, maxAgeMs, now = Date.now() } = {}) {
  if (!storage) return { ok: false, reason: "unavailable" };
  const { entries } = loadSaved(storage, { key, maxAgeMs, now });
  const result = write(storage, key, [entry, ...entries.filter((e) => e.id !== entry.id)]);
  return result.ok ? { ok: true, entry } : result;
}

export function deleteEntry(storage, id, { key, maxAgeMs, now = Date.now() } = {}) {
  if (!storage) return { ok: false, reason: "unavailable" };
  const { entries } = loadSaved(storage, { key, maxAgeMs, now });
  return write(storage, key, entries.filter((e) => e.id !== id));
}

export function getEntry(storage, id, opts) {
  return loadSaved(storage, opts).entries.find((e) => e.id === id) || null;
}

// Plain-English message for a failed save, shown on the page.
export function saveProblemText(reason) {
  if (reason === "unavailable") return "Not saved: this browser isn't allowing the page to store data (private mode or blocked storage). The result is still shown here.";
  if (reason === "full") return "Not saved: this browser's storage for this site is full. Export and delete some saved results to make room for future ones. This result is still shown here.";
  return "Not saved: the browser refused to store this result. It is still shown here.";
}

// A downloadable JSON file for one or more entries.
export function exportPayload(entries, { app, now = Date.now() } = {}) {
  const stamp = new Date(now).toISOString().slice(0, 10);
  const name = entries.length === 1 ? `${app}-${entries[0].id}.json` : `${app}-saved-results-${stamp}.json`;
  const body = { exportedAt: new Date(now).toISOString(), app, schema: SCHEMA_VERSION, results: entries };
  return { filename: name, json: JSON.stringify(body, null, 2) };
}

// Triggers the download in the browser (not unit-tested: needs a DOM).
export function downloadJson({ filename, json }) {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
