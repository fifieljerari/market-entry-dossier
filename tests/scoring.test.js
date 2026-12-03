import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FACTORS, BANDS, bandFor, computeRisk, validateFactors } from "../lib/scoring.js";
import { buildDossierResponse, SYSTEM_PROMPT, PROMPT_VERSION } from "../lib/dossier.js";
import { SOURCES_VERSION } from "../lib/sources.js";

const fixture = readFileSync(new URL("./fixtures/sample-model-answer.json", import.meta.url), "utf8");

function allRated(rating) {
  return Object.fromEntries(FACTORS.map((f) => [f.key, { rating, evidence: "x" }]));
}

test("weights add up to 100", () => {
  assert.equal(FACTORS.reduce((s, f) => s + f.weight, 0), 100);
});

test("all factors rated 1 = 0, all rated 5 = 100, all rated 3 = 50", () => {
  assert.equal(computeRisk(allRated(1)).score, 0);
  assert.equal(computeRisk(allRated(5)).score, 100);
  assert.equal(computeRisk(allRated(3)).score, 50);
});

test("same ratings always give the same score", () => {
  const ratings = JSON.parse(fixture).riskFactors;
  const first = computeRisk(ratings);
  for (let i = 0; i < 50; i++) assert.deepEqual(computeRisk(ratings), first);
});

test("fixture ratings give the hand-computed score", () => {
  // regulation 2 (20%) -> 5, competition 4 (25%) -> 18.75, distribution 3 (20%) -> 10,
  // cac 3 (20%) -> 10, priceFit 2 (15%) -> 3.75. Total 47.5 -> rounds to 48.
  const r = computeRisk(JSON.parse(fixture).riskFactors);
  assert.equal(r.score, 48);
  assert.equal(r.band, "MODERATE RISK");
  assert.deepEqual(r.factors.map((f) => f.points), [5, 18.8, 10, 10, 3.8]);
});

test("band thresholds land on the right side of every edge", () => {
  const cases = [
    [0, "LOW RISK"], [24, "LOW RISK"],
    [25, "MODERATE RISK"], [49, "MODERATE RISK"],
    [50, "HIGH RISK"], [74, "HIGH RISK"],
    [75, "VERY HIGH RISK"], [100, "VERY HIGH RISK"],
  ];
  for (const [score, band] of cases) assert.equal(bandFor(score), band, `score ${score}`);
});

test("bands cover 0-100 with no gaps or overlaps", () => {
  assert.equal(BANDS[0].min, 0);
  assert.equal(BANDS.at(-1).max, 100);
  for (let i = 1; i < BANDS.length; i++) assert.equal(BANDS[i].min, BANDS[i - 1].max + 1);
});

test("every possible combination of ratings gives an integer score in 0-100 and a band", () => {
  const keys = FACTORS.map((f) => f.key);
  let count = 0;
  const walk = (i, acc) => {
    if (i === keys.length) {
      const r = computeRisk(acc);
      assert.ok(Number.isInteger(r.score) && r.score >= 0 && r.score <= 100);
      assert.ok(BANDS.some((b) => b.label === r.band));
      count++;
      return;
    }
    for (let rating = 1; rating <= 5; rating++) walk(i + 1, { ...acc, [keys[i]]: { rating, evidence: "x" } });
  };
  walk(0, {});
  assert.equal(count, 5 ** 5);
});

test("invalid ratings are rejected, not guessed", () => {
  assert.ok(validateFactors(undefined).length > 0);
  const missing = allRated(3);
  delete missing.cac;
  assert.match(validateFactors(missing).join(), /cac is missing/);
  assert.match(validateFactors({ ...allRated(3), regulation: { rating: 6, evidence: "x" } }).join(), /regulation.rating/);
  assert.match(validateFactors({ ...allRated(3), regulation: { rating: 2.5, evidence: "x" } }).join(), /regulation.rating/);
  assert.match(validateFactors({ ...allRated(3), competition: { rating: 3, evidence: " " } }).join(), /competition.evidence/);
  assert.throws(() => computeRisk(missing));
});

test("response uses the code's score, never the model's", () => {
  const withModelScore = JSON.stringify({ ...JSON.parse(fixture), riskScore: 5, riskLabel: "LOW RISK" });
  const out = buildDossierResponse(withModelScore, { model: "test-model" });
  assert.equal(out.riskScore, 48);
  assert.equal(out.riskLabel, "MODERATE RISK");
  assert.equal(out.risk.score, 48);
  assert.equal(out.riskFactors, undefined);
  assert.deepEqual(out.meta, { model: "test-model", promptVersion: PROMPT_VERSION, scoringVersion: out.risk.scoringVersion, sourcesVersion: SOURCES_VERSION });
});

test("response with missing factor ratings throws (so the server retries once)", () => {
  const bad = JSON.parse(fixture);
  delete bad.riskFactors.priceFit;
  assert.throws(() => buildDossierResponse(JSON.stringify(bad)), /priceFit is missing/);
  assert.throws(() => buildDossierResponse("not json at all"));
});

test("prompt asks for every factor and no longer asks for a score", () => {
  for (const f of FACTORS) assert.ok(SYSTEM_PROMPT.includes(`"${f.key}"`), f.key);
  assert.ok(!SYSTEM_PROMPT.includes('"riskScore"'));
  assert.ok(!SYSTEM_PROMPT.includes('"riskLabel"'));
});

test("saved live answer (2026-12-01, UK SPF pharmacy) has the new shape and a reproducible score", () => {
  const live = JSON.parse(readFileSync(new URL("./fixtures/live/2026-12-01-uk-spf-pharmacy.json", import.meta.url), "utf8"));
  assert.equal(live.riskFactors, undefined);
  assert.deepEqual(live.risk.factors.map((f) => f.key), FACTORS.map((f) => f.key));
  const ratings = Object.fromEntries(live.risk.factors.map((f) => [f.key, { rating: f.rating, evidence: f.evidence }]));
  const again = computeRisk(ratings);
  assert.equal(again.score, live.risk.score);
  assert.equal(again.band, live.riskLabel);
  assert.equal(live.riskScore, live.risk.score);
});
