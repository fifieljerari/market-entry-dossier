// Launch-risk scoring: the ONE place the scale, weights and bands live.
//
// The model never writes the score. It rates five factors from 1 to 5, each
// with a one-line evidence note. This file turns those ratings into a 0-100
// score with fixed weights, so the same ratings always give the same score.
//
// Shared by the server (api/generate.js) and the page (index.html imports it
// as a browser module for the legend), so they can't drift apart.

export const SCORING_VERSION = "2026-12-01";

// Rating scale for every factor: 1 = lowest risk, 5 = highest risk.
export const RATING_MIN = 1;
export const RATING_MAX = 5;

// Weights are whole percentages and must add up to 100.
// To change how much a factor matters, change its weight here (and keep the
// total at 100: a unit test checks it).
export const FACTORS = [
  {
    key: "regulation",
    label: "Regulation",
    weight: 20,
    question: "How hard is it to get this product legally on shelf in this country?",
    anchors: {
      1: "No product registration or special claims rules beyond standard cosmetics labelling.",
      3: "Some extra steps (notification, local responsible person, ingredient or claims limits) that take planning.",
      5: "Product is regulated as a drug or quasi-drug, or needs approval/testing that takes many months.",
    },
  },
  {
    key: "competition",
    label: "Competition",
    weight: 25,
    question: "How crowded is this category at this price point in this country?",
    anchors: {
      1: "Few established brands at this price; clear room for a newcomer.",
      3: "Several established brands; a newcomer needs a clear point of difference.",
      5: "Saturated with strong local and global brands; heavy promotion is the norm.",
    },
  },
  {
    key: "distribution",
    label: "Distribution / retail access",
    weight: 20,
    question: "How hard is it for a new brand to get listed in (or sell through) this channel?",
    anchors: {
      1: "Easy to list or sell directly; low fees, no gatekeeper.",
      3: "Listing is possible but selective, or needs a distributor or marketplace fees.",
      5: "Few retailers control the channel, listings are rare for new brands, or the channel is shrinking.",
    },
  },
  {
    key: "cac",
    label: "Acquisition cost (CAC)",
    weight: 20,
    question: "How expensive is it to win a customer here, relative to the price?",
    anchors: {
      1: "Estimated CAC is a small share of the retail price; organic reach is realistic.",
      3: "CAC is close to the price of one unit; repeat purchases needed to pay it back.",
      5: "CAC is several times the price of one unit; paid media is crowded and costly.",
    },
  },
  {
    key: "priceFit",
    label: "Price-to-positioning fit",
    weight: 15,
    question: "Does this price match the chosen positioning and channel in this market?",
    anchors: {
      1: "Price sits squarely where shoppers expect this positioning and channel.",
      3: "Price is somewhat high or low for the positioning; needs justification.",
      5: "Price clearly contradicts the positioning or channel (e.g. luxury price in mass retail).",
    },
  },
];

// Bands, from lowest to highest. A score belongs to the first band whose
// `max` it does not exceed.
export const BANDS = [
  { label: "LOW RISK", min: 0, max: 24, meaning: "Few serious obstacles. Standard launch planning should cover them." },
  { label: "MODERATE RISK", min: 25, max: 49, meaning: "Real obstacles in one or two areas. Workable with a specific plan for them." },
  { label: "HIGH RISK", min: 50, max: 74, meaning: "Several factors work against this launch. Rethink price, channel or country before committing budget." },
  { label: "VERY HIGH RISK", min: 75, max: 100, meaning: "Most factors work against this launch as specified. Expect it to fail without major changes." },
];

export const SCALE_TEXT = {
  zero: "0 means every factor was rated 1 (the lowest risk on every count).",
  hundred: "100 means every factor was rated 5 (the highest risk on every count).",
  formula:
    "Each factor's rating is turned into a share of its weight (rating 1 = none of it, 5 = all of it), and the five shares are added up.",
};

export function bandFor(score) {
  if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error(`Score out of range: ${score}`);
  return BANDS.find((b) => score <= b.max).label;
}

// Checks the model's factor ratings. Returns a list of problems (empty = OK).
export function validateFactors(riskFactors) {
  const problems = [];
  if (!riskFactors || typeof riskFactors !== "object" || Array.isArray(riskFactors)) {
    return ["riskFactors must be an object with one entry per factor"];
  }
  for (const f of FACTORS) {
    const entry = riskFactors[f.key];
    if (!entry || typeof entry !== "object") {
      problems.push(`riskFactors.${f.key} is missing`);
      continue;
    }
    if (!Number.isInteger(entry.rating) || entry.rating < RATING_MIN || entry.rating > RATING_MAX) {
      problems.push(`riskFactors.${f.key}.rating must be a whole number from ${RATING_MIN} to ${RATING_MAX}`);
    }
    if (typeof entry.evidence !== "string" || entry.evidence.trim() === "") {
      problems.push(`riskFactors.${f.key}.evidence must be a short sentence`);
    }
  }
  return problems;
}

// ratings -> score. Pure and deterministic: same ratings, same score.
// Arithmetic stays in whole numbers until the final rounding, so there are no
// floating-point surprises at band edges.
export function computeRisk(riskFactors) {
  const problems = validateFactors(riskFactors);
  if (problems.length) throw new Error("Invalid factor ratings: " + problems.join("; "));

  const steps = RATING_MAX - RATING_MIN; // 4
  let numerator = 0;
  const factors = FACTORS.map((f) => {
    const { rating, evidence } = riskFactors[f.key];
    const part = f.weight * (rating - RATING_MIN); // out of weight * 4
    numerator += part;
    return {
      key: f.key,
      label: f.label,
      weight: f.weight,
      rating,
      evidence: evidence.trim(),
      points: Math.round((part / steps) * 10) / 10, // contribution to the score, 1 decimal
    };
  });
  const score = Math.round(numerator / steps);
  return { score, band: bandFor(score), factors, scoringVersion: SCORING_VERSION };
}

// The factor section of the model prompt, generated from FACTORS so the
// prompt and the code always describe the same scale.
export function factorPromptText() {
  return FACTORS.map(
    (f) =>
      `- "${f.key}" (${f.label}): ${f.question}\n` +
      Object.entries(f.anchors)
        .map(([r, text]) => `    ${r} = ${text}`)
        .join("\n") +
      "\n    (2 and 4 are in between.)"
  ).join("\n");
}
