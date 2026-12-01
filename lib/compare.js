// Compare two saved dossiers, factor by factor. Pure code: no network, no
// model. Everything here is arithmetic on what was saved, so the same two
// dossiers always give the same comparison (and the same one-line summary).

import { FACTORS, RATING_MIN, RATING_MAX } from "./scoring.js";

const STEPS = RATING_MAX - RATING_MIN; // 4

export const INPUT_FIELDS = [
  { key: "country", label: "country" },
  { key: "category", label: "category" },
  { key: "price", label: "price" },
  { key: "marketing", label: "marketing style" },
  { key: "distribution", label: "channel" },
];

// Short label for one saved dossier, used in the picker and column heads.
export function dossierTitle(entry) {
  const i = (entry && entry.inputs) || {};
  return [i.category, i.country, ((i.currency || "") + " " + (i.price || "")).trim(), i.distribution].filter(Boolean).join(" · ");
}

function scoringVersionOf(result) {
  return (result && ((result.risk && result.risk.scoringVersion) || (result.meta && result.meta.scoringVersion))) || null;
}

// Why two dossiers can't be compared on score, or [] when they can.
export function comparabilityProblems(a, b) {
  const ra = a && a.result;
  const rb = b && b.result;
  const problems = [];
  for (const [name, r] of [["Dossier A", ra], ["Dossier B", rb]]) {
    if (!r || !r.risk || !Array.isArray(r.risk.factors) || r.risk.factors.length === 0) {
      problems.push(`${name} has no factor breakdown (it was made before the scoring rules existed).`);
    }
  }
  if (problems.length) return problems;

  const va = scoringVersionOf(ra);
  const vb = scoringVersionOf(rb);
  if (va !== vb) problems.push(`They were scored with different scoring rules (version ${va || "unknown"} vs ${vb || "unknown"}).`);

  const wa = Object.fromEntries(ra.risk.factors.map((f) => [f.key, f.weight]));
  const wb = Object.fromEntries(rb.risk.factors.map((f) => [f.key, f.weight]));
  const keys = [...new Set([...Object.keys(wa), ...Object.keys(wb)])];
  const differing = keys.filter((k) => wa[k] !== wb[k]);
  if (differing.length) problems.push(`The factor weights differ (${differing.join(", ")}).`);
  return problems;
}

// Rounds half away from zero, so +6.25 and -6.25 both show as 6.3.
function oneDecimal(n) {
  return (Math.sign(n) * Math.round(Math.abs(n) * 10)) / 10 + 0;
}

function signed(n) {
  return (n > 0 ? "+" : n < 0 ? "−" : "±") + Math.abs(n);
}

// a, b: saved entries ({ inputs, result, savedAt, ... }). A is the "before"
// side and B the "after" side of every difference.
export function compareDossiers(a, b) {
  const problems = comparabilityProblems(a, b);
  const ra = a.result;
  const rb = b.result;
  const hasFactors = (r) => r && r.risk && Array.isArray(r.risk.factors);

  const byKey = (r) => Object.fromEntries((hasFactors(r) ? r.risk.factors : []).map((f) => [f.key, f]));
  const fa = byKey(ra);
  const fb = byKey(rb);
  const keys = [...FACTORS.map((f) => f.key), ...Object.keys(fa), ...Object.keys(fb)].filter((k, i, all) => all.indexOf(k) === i);

  const rows = keys.map((key) => {
    const x = fa[key];
    const y = fb[key];
    const label = (x && x.label) || (y && y.label) || (FACTORS.find((f) => f.key === key) || {}).label || key;
    const row = {
      key,
      label,
      a: x ? { rating: x.rating, weight: x.weight, points: x.points, evidence: x.evidence } : null,
      b: y ? { rating: y.rating, weight: y.weight, points: y.points, evidence: y.evidence } : null,
      ratingDiff: x && y ? y.rating - x.rating : null,
      pointsDiff: null,
      biggest: false,
    };
    // Points difference in whole-number arithmetic, then one decimal.
    if (x && y && problems.length === 0) {
      row.pointsDiff = oneDecimal((y.weight * (y.rating - RATING_MIN) - x.weight * (x.rating - RATING_MIN)) / STEPS);
    }
    return row;
  });

  // Biggest differences: the (up to) two factors that moved the score most.
  // Only when the scores are comparable; ties at the cut-off are included.
  if (problems.length === 0) {
    const moved = rows.filter((r) => r.pointsDiff).sort((p, q) => Math.abs(q.pointsDiff) - Math.abs(p.pointsDiff));
    if (moved.length) {
      const cutoff = Math.abs(moved[Math.min(1, moved.length - 1)].pointsDiff);
      for (const r of moved) if (Math.abs(r.pointsDiff) >= cutoff) r.biggest = true;
    }
  }

  const inputsA = a.inputs || {};
  const inputsB = b.inputs || {};
  const inputDiffs = INPUT_FIELDS.filter((f) => {
    if (f.key === "price") return String(inputsA.price) !== String(inputsB.price) || inputsA.currency !== inputsB.currency;
    return inputsA[f.key] !== inputsB[f.key];
  }).map((f) => {
    const val = (i) => (f.key === "price" ? ((i.currency || "") + " " + (i.price || "")).trim() : i[f.key]);
    return { key: f.key, label: f.label, a: val(inputsA), b: val(inputsB) };
  });

  const comparable = problems.length === 0;
  const scoreA = ra && ra.riskScore != null ? ra.riskScore : null;
  const scoreB = rb && rb.riskScore != null ? rb.riskScore : null;
  const result = {
    comparable,
    problems,
    scoreA,
    scoreB,
    bandA: (ra && ra.riskLabel) || null,
    bandB: (rb && rb.riskLabel) || null,
    gap: comparable && scoreA != null && scoreB != null ? scoreB - scoreA : null,
    rows,
    inputDiffs,
    promptVersionDiffers: !!(ra && rb && ra.meta && rb.meta && ra.meta.promptVersion !== rb.meta.promptVersion),
  };
  result.summary = summarise(result);
  return result;
}

function band(label) {
  return String(label || "").replace(" RISK", "");
}

function listJoin(items) {
  if (items.length <= 1) return items.join("");
  return items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
}

// The one-line "what changed", built only from the numbers above.
export function summarise(c) {
  const inputs = c.inputDiffs.length
    ? `Inputs differ in ${listJoin(c.inputDiffs.map((d) => d.label))}.`
    : "Same inputs both times.";

  if (!c.comparable) {
    const why = c.problems[0].replace(/\.$/, "");
    return `No score gap shown: ${why[0].toLowerCase() + why.slice(1)}, so the two scores aren't on the same scale. ${inputs}`;
  }

  const moved = c.rows.filter((r) => r.ratingDiff);
  if (moved.length === 0) {
    return `Same rating on all five factors, so the same score (${c.scoreA}, ${band(c.bandA)}). ${inputs}`;
  }

  let head;
  if (c.gap === 0) head = `Same score (${c.scoreA}, ${band(c.bandA)}), but the ratings moved in opposite directions`;
  else {
    const dir = c.gap > 0 ? "higher" : "lower";
    const bandPart = c.bandA === c.bandB ? `both ${band(c.bandA)}` : `${band(c.bandA)} → ${band(c.bandB)}`;
    head = `Dossier B's risk score is ${Math.abs(c.gap)} point${Math.abs(c.gap) === 1 ? "" : "s"} ${dir} (${c.scoreA} → ${c.scoreB}, ${bandPart})`;
  }
  const drivers = c.rows
    .filter((r) => r.biggest)
    .map((r) => `${r.label} (rating ${r.a.rating} → ${r.b.rating}, ${signed(r.pointsDiff)} pts)`);
  const mostly = c.gap === 0 ? `: biggest moves ${listJoin(drivers)}.` : `, mostly from ${listJoin(drivers)}.`;
  return `${head}${mostly} ${inputs}`;
}

// Picker defaults: the two newest, with the older one as A.
export function defaultPair(entries) {
  if (!Array.isArray(entries) || entries.length < 2) return null;
  return { a: entries[1].id, b: entries[0].id };
}
