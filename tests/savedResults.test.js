import { test } from "node:test";
import assert from "node:assert/strict";
import { deleteEntry, exportPayload, getEntry, loadSaved, makeEntry, saveEntry, saveProblemText } from "../lib/savedResults.js";

const KEY = "test_saved";
const DAY = 24 * 60 * 60 * 1000;

// In-memory stand-in for localStorage. `limit` = max characters stored, to
// simulate a full browser storage; `broken` = every call throws.
export function fakeStorage({ limit = Infinity, broken = false } = {}) {
  const data = new Map();
  return {
    data,
    getItem(k) {
      if (broken) throw new Error("SecurityError");
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      if (broken) throw new Error("SecurityError");
      if (String(v).length > limit) {
        const e = new Error("quota");
        e.name = "QuotaExceededError";
        throw e;
      }
      data.set(k, String(v));
    },
    removeItem(k) {
      data.delete(k);
    },
  };
}

const entry = (n, now = 1_000_000 + n) =>
  makeEntry({ app: "test", appVersion: "1.1.0", model: "m", promptVersion: "p", inputs: { n }, result: { n }, sources: [{ uri: "https://x" }], now, id: "id" + n });

test("a saved result keeps inputs, result, sources, timestamp, model, prompt and app version", () => {
  const s = fakeStorage();
  assert.equal(saveEntry(s, entry(1), { key: KEY }).ok, true);
  const got = getEntry(s, "id1", { key: KEY });
  assert.deepEqual(got.inputs, { n: 1 });
  assert.deepEqual(got.result, { n: 1 });
  assert.deepEqual(got.sources, [{ uri: "https://x" }]);
  assert.equal(got.model, "m");
  assert.equal(got.promptVersion, "p");
  assert.equal(got.appVersion, "1.1.0");
  assert.equal(got.savedAt, new Date(1_000_001).toISOString());
});

test("list is newest first; delete removes only that entry", () => {
  const s = fakeStorage();
  saveEntry(s, entry(1), { key: KEY });
  saveEntry(s, entry(2), { key: KEY });
  saveEntry(s, entry(3), { key: KEY });
  assert.deepEqual(loadSaved(s, { key: KEY }).entries.map((e) => e.id), ["id3", "id2", "id1"]);
  assert.equal(deleteEntry(s, "id2", { key: KEY }).ok, true);
  assert.deepEqual(loadSaved(s, { key: KEY }).entries.map((e) => e.id), ["id3", "id1"]);
});

test("full storage: save fails with reason 'full', existing results are kept untouched", () => {
  const s = fakeStorage({ limit: 700 });
  assert.equal(saveEntry(s, entry(1), { key: KEY }).ok, true);
  const before = s.data.get(KEY);
  const big = makeEntry({ app: "test", inputs: {}, result: { text: "x".repeat(2000) }, now: 5, id: "big" });
  assert.deepEqual(saveEntry(s, big, { key: KEY }), { ok: false, reason: "full" });
  assert.equal(s.data.get(KEY), before);
  assert.match(saveProblemText("full"), /full/);
});

test("unavailable storage: nothing throws, everything reports 'unavailable'", () => {
  assert.deepEqual(saveEntry(null, entry(1), { key: KEY }), { ok: false, reason: "unavailable" });
  assert.equal(loadSaved(null, { key: KEY }).status, "unavailable");
  const broken = fakeStorage({ broken: true });
  assert.equal(loadSaved(broken, { key: KEY }).status, "unavailable");
  assert.equal(saveEntry(broken, entry(1), { key: KEY }).ok, false);
  assert.equal(deleteEntry(null, "x", { key: KEY }).reason, "unavailable");
});

test("corrupt stored data is ignored, not fatal", () => {
  const s = fakeStorage();
  s.setItem(KEY, "{not json");
  assert.deepEqual(loadSaved(s, { key: KEY }), { status: "corrupt", entries: [], expired: 0 });
  s.setItem(KEY, JSON.stringify([{ junk: true }, entry(1)]));
  const r = loadSaved(s, { key: KEY });
  assert.equal(r.status, "corrupt");
  assert.deepEqual(r.entries.map((e) => e.id), ["id1"]);
});

test("entries older than maxAgeMs are dropped and removed from storage", () => {
  const s = fakeStorage();
  const now = 1000 * DAY;
  saveEntry(s, entry(1, now - 800 * DAY), { key: KEY });
  saveEntry(s, entry(2, now - 10 * DAY), { key: KEY });
  const r = loadSaved(s, { key: KEY, maxAgeMs: 730 * DAY, now });
  assert.deepEqual(r.entries.map((e) => e.id), ["id2"]);
  assert.equal(r.expired, 1);
  assert.equal(JSON.parse(s.data.get(KEY)).length, 1);
});

test("export holds the full entries as JSON with a sensible filename", () => {
  const one = exportPayload([entry(1)], { app: "test", now: 0 });
  assert.equal(one.filename, "test-id1.json");
  assert.deepEqual(JSON.parse(one.json).results[0].result, { n: 1 });
  assert.equal(exportPayload([entry(1), entry(2)], { app: "test", now: 0 }).filename, "test-saved-results-1970-01-01.json");
});

test("APP_VERSION matches package.json", async () => {
  const { readFileSync } = await import("node:fs");
  const { APP_VERSION } = await import("../lib/version.js");
  assert.equal(APP_VERSION, JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
});
