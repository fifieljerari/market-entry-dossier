import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDossierResponse } from "../lib/dossier.js";
import { makeEntry } from "../lib/savedResults.js";
import { compareDossiers, comparabilityProblems, defaultPair, summarise } from "../lib/compare.js";

const UK_INPUTS = { country: "United Kingdom", category: "SPF / Sun Care", price: "24", currency: "GBP", marketing: "Clinical / Dermatological", distribution: "Pharmacy / Drugstore" };

const live = JSON.parse(readFileSync(new URL("./fixtures/live/2026-12-01-uk-spf-pharmacy.json", import.meta.url), "utf8"));
const sample = buildDossierResponse(readFileSync(new URL("./fixtures/sample-model-answer.json", import.meta.url), "utf8"), { model: "offline-sample" });

const entry = (result, inputs = UK_INPUTS, now = 1) => makeEntry({ app: "market-entry-dossier", inputs, result, now, id: "e" + now });
const clone = (x) => JSON.parse(JSON.stringify(x));

// A copy of a result with some factor ratings changed, re-scored the same way.
function withRatings(result, ratings) {
  const raw = { riskFactors: Object.fromEntries(result.risk.factors.map((f) => [f.key, { rating: ratings[f.key] ?? f.rating, evidence: f.evidence }])) };
  return buildDossierResponse(JSON.stringify(raw), { model: "test" });
}

test("sample (48) vs live (59): gap, rows and biggest differences", () => {
  const c = compareDossiers(entry(sample), entry(live, UK_INPUTS, 2));
  assert.equal(c.comparable, true);
  assert.equal(c.scoreA, 48);
  assert.equal(c.scoreB, 59);
  assert.equal(c.gap, 11);
  const row = (k) => c.rows.find((r) => r.key === k);
  // sample ratings: 2,4,3,3,2   live: 2,5,4,3,2
  assert.equal(row("regulation").pointsDiff, 0);
  assert.equal(row("competition").ratingDiff, 1);
  assert.equal(row("competition").pointsDiff, 6.3); // 25 * 1 / 4 = 6.25
  assert.equal(row("distribution").pointsDiff, 5);
  assert.deepEqual(c.rows.filter((r) => r.biggest).map((r) => r.key), ["competition", "distribution"]);
  assert.equal(c.inputDiffs.length, 0);
});

test("summary line is computed from the numbers", () => {
  const c = compareDossiers(entry(sample), entry(live, UK_INPUTS, 2));
  assert.equal(
    c.summary,
    "Dossier B's risk score is 11 points higher (48 → 59, MODERATE → HIGH), mostly from Competition (rating 4 → 5, +6.3 pts) and Distribution / retail access (rating 3 → 4, +5 pts). Same inputs both times."
  );
  const back = compareDossiers(entry(live), entry(sample, UK_INPUTS, 2));
  assert.match(back.summary, /^Dossier B's risk score is 11 points lower \(59 → 48, HIGH → MODERATE\), mostly from Competition \(rating 5 → 4, −6\.3 pts\)/);
});

test("identical ratings: same score, no highlight", () => {
  const c = compareDossiers(entry(live), entry(clone(live), { ...UK_INPUTS, country: "Germany", currency: "EUR", price: "29" }, 2));
  assert.equal(c.gap, 0);
  assert.equal(c.rows.some((r) => r.biggest), false);
  assert.equal(c.summary, "Same rating on all five factors, so the same score (59, HIGH). Inputs differ in country and price.");
  assert.deepEqual(c.inputDiffs.map((d) => [d.key, d.a, d.b]), [["country", "United Kingdom", "Germany"], ["price", "GBP 24", "EUR 29"]]);
});

test("equal scores with opposite moves are explained, not called identical", () => {
  // competition 5 -> 1 (-25 pts) is too big; use cac +1 (+5) and distribution -1 (-5).
  const b = withRatings(live, { cac: 4, distribution: 3 });
  const c = compareDossiers(entry(live), entry(b, UK_INPUTS, 2));
  assert.equal(c.gap, 0);
  assert.match(c.summary, /^Same score \(59, HIGH\), but the ratings moved in opposite directions: biggest moves /);
  assert.equal(c.rows.filter((r) => r.biggest).length, 2);
});

test("ties at the cut-off are all highlighted", () => {
  const b = withRatings(live, { regulation: 3, distribution: 5, cac: 4 }); // three factors of weight 20, each +5 pts
  const c = compareDossiers(entry(live), entry(b, UK_INPUTS, 2));
  assert.deepEqual(c.rows.filter((r) => r.biggest).map((r) => r.key), ["regulation", "distribution", "cac"]);
});

test("different scoring version: warning, no gap, no points difference", () => {
  const old = clone(live);
  old.risk.scoringVersion = "2026-11-01";
  old.meta.scoringVersion = "2026-11-01";
  const c = compareDossiers(entry(old), entry(live, UK_INPUTS, 2));
  assert.equal(c.comparable, false);
  assert.equal(c.gap, null);
  assert.ok(c.rows.every((r) => r.pointsDiff === null && !r.biggest));
  assert.match(c.problems[0], /different scoring rules \(version 2026-11-01 vs 2026-12-01\)/);
  assert.match(c.summary, /^No score gap shown: they were scored with different scoring rules/);
});

test("different weights (same version label) are also caught", () => {
  const w = clone(live);
  w.risk.factors.find((f) => f.key === "competition").weight = 30;
  assert.match(comparabilityProblems(entry(live), entry(w, UK_INPUTS, 2)).join(" "), /factor weights differ \(competition\)/);
});

test("a result without a factor breakdown can't be scored against another", () => {
  const legacy = { riskScore: 40, riskLabel: "MODERATE RISK" };
  const c = compareDossiers(entry(legacy), entry(live, UK_INPUTS, 2));
  assert.equal(c.comparable, false);
  assert.match(c.problems[0], /Dossier A has no factor breakdown/);
  assert.equal(c.rows.length, 5);
  assert.equal(c.rows[0].a, null);
});

test("defaultPair picks the two newest, older one as A; null below two", () => {
  assert.equal(defaultPair([]), null);
  assert.equal(defaultPair([{ id: "x" }]), null);
  assert.deepEqual(defaultPair([{ id: "new" }, { id: "old" }, { id: "older" }]), { a: "old", b: "new" });
});

test("summary is a single line", () => {
  const c = compareDossiers(entry(sample), entry(live, UK_INPUTS, 2));
  assert.equal(summarise(c).includes("\n"), false);
});
