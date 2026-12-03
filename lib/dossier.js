// Prompt text and response shaping for the dossier. No network calls here,
// so everything in this file can be unit-tested offline.

import { FACTORS, computeRisk, factorPromptText, validateFactors, SCORING_VERSION } from "./scoring.js";
import { SOURCES_VERSION, extractSearchSources, linkItems } from "./sources.js";

// Bump when the prompt or the answer format changes, so saved results can
// say which version produced them.
export const PROMPT_VERSION = "2026-12-03.sources";

export const SYSTEM_PROMPT = `You are a beauty-industry market-entry research analyst. You have a web_search tool available.

Rules:
- Do AT MOST 2 web searches total, no more. Use them to verify CURRENT, real, currently-active competitor brands and CURRENT, real, currently-operating retailers for the exact distribution channel and country given. Retail is volatile — a chain that existed a year ago may have closed, exited the market, or dropped the category. Verify, don't assume.
- Judge the price tier (budget / accessible / premium / luxury) using real knowledge of what that price means in that specific country's currency and market. Do not apply a fixed USD threshold converted at face value — a price that is "accessible" in one market's currency and cost of living can be "premium" in another's.
- Do NOT give an overall risk score or risk label. Instead, rate each of the five risk factors below from 1 (lowest risk) to 5 (highest risk), using these definitions, and give a one-sentence evidence line for each (under 25 words, stating the specific fact behind the rating). The app computes the overall score from your ratings.
${factorPromptText()}
- For every competitor and retailer, give "sourceUrl": the exact URL of the web search result where you found that name, copied character for character from the search results. If no search result names it, use null. Never invent or rebuild a URL.
- Your FINAL message must contain ONLY the raw JSON object described below. No markdown code fences, no prose before or after it, no commentary, no "Here is the dossier:" preamble. This is a strict format requirement — your output must be directly parseable by JSON.parse().

Required JSON shape (all fields required):
{
  "riskFactors": {
${FACTORS.map((f) => `    "${f.key}": { "rating": <integer 1-5>, "evidence": "<one sentence>" }`).join(",\n")}
  },
  "reasons": [<up to 4 short reasons, each under 20 words>],
  "positioning": "<1-2 sentence positioning read>",
  "competitors": [<5-7 objects: { "name": "<real, currently active competitor brand>", "sourceUrl": "<exact search result URL, or null>" }>],
  "retailers": [<4-6 objects: { "name": "<real, currently operating retailer for this exact channel and country>", "sourceUrl": "<exact search result URL, or null>" }>],
  "retailerNote": "<1 sentence on the state of this retail channel right now>",
  "channels": [<3-4 short marketing channel suggestions>],
  "contentStrategy": [<3-4 short content strategy bullets matching the marketing style>],
  "creators": [<3 short creator-type suggestions>],
  "cacLow": <integer>,
  "cacHigh": <integer>,
  "cacCurrency": "<e.g. GBP>",
  "cacNote": "<1 short sentence caveat>",
  "commonMistakes": [<3-4 short common mistakes to avoid>]
}`;

export function buildUserPrompt({ country, category, price, currency, marketing, distribution }) {
  return `Research and file a market-entry dossier for a beauty brand with these parameters:
- Target country: ${country}
- Product category: ${category}
- Retail price: ${price} ${currency}
- Marketing style: ${marketing}
- Distribution channel: ${distribution}

Produce the dossier JSON described in your instructions. Do not skip the web searches — the competitor and retailer lists must reflect the current state of this market, not general knowledge that may be stale.`;
}

// The model's answer as one string. When the model cites a search result,
// the API splits its text into several blocks, often in the middle of a
// sentence (or a JSON string). The pieces are contiguous, so they are joined
// exactly as they are: adding anything between them could break the JSON.
export function answerText(content) {
  return (Array.isArray(content) ? content : [])
    .filter((b) => b && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("")
    .trim();
}

export function parseDossierJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) {
      throw new Error("No JSON object found in model response");
    }
    return JSON.parse(text.slice(start, end + 1));
  }
}

// Model text -> the response the page receives. Throws (so the caller can
// retry once) when the JSON is unreadable or the factor ratings are invalid.
// The score and band are always computed here; any score or label the model
// adds anyway is dropped, never shown.
//
// content: the full content blocks of the same API response. Sources come
// only from its web search results (see lib/sources.js); any "sources" list
// or URL the model writes itself is dropped.
export function buildDossierResponse(modelText, { model, content } = {}) {
  const raw = parseDossierJSON(modelText);
  const problems = validateFactors(raw.riskFactors);
  if (problems.length) throw new Error("Invalid factor ratings: " + problems.join("; "));

  const risk = computeRisk(raw.riskFactors);
  const { sources, searches } = extractSearchSources(content);
  const {
    riskScore: _ignoredScore,
    riskLabel: _ignoredLabel,
    riskFactors: _factors,
    sources: _modelSourceNames,
    competitors,
    retailers,
    ...rest
  } = raw;
  return {
    ...rest,
    competitors: linkItems(competitors, sources),
    retailers: linkItems(retailers, sources),
    risk,
    // Kept for anything that still reads the old flat fields.
    riskScore: risk.score,
    riskLabel: risk.band,
    sources,
    searches,
    meta: { model: model || null, promptVersion: PROMPT_VERSION, scoringVersion: SCORING_VERSION, sourcesVersion: SOURCES_VERSION },
  };
}
