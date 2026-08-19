import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-sonnet-4-6";
const MAX_TOKENS = 1800;
const MAX_ATTEMPTS = 2; // 1 initial call + 1 retry on bad JSON, per spec — retries cost money

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const SYSTEM_PROMPT = `You are a beauty-industry market-entry research analyst. You have a web_search tool available.

Rules:
- Do AT MOST 2 web searches total, no more. Use them to verify CURRENT, real, currently-active competitor brands and CURRENT, real, currently-operating retailers for the exact distribution channel and country given. Retail is volatile — a chain that existed a year ago may have closed, exited the market, or dropped the category. Verify, don't assume.
- Judge the price tier (budget / accessible / premium / luxury) using real knowledge of what that price means in that specific country's currency and market. Do not apply a fixed USD threshold converted at face value — a price that is "accessible" in one market's currency and cost of living can be "premium" in another's.
- Your FINAL message must contain ONLY the raw JSON object described below. No markdown code fences, no prose before or after it, no commentary, no "Here is the dossier:" preamble. This is a strict format requirement — your output must be directly parseable by JSON.parse().

Required JSON shape (all fields required):
{
  "riskScore": <integer 0-100>,
  "riskLabel": "LOW RISK" | "MODERATE RISK" | "HIGH RISK" | "VERY HIGH RISK",
  "reasons": [<up to 4 short reasons, each under 20 words>],
  "positioning": "<1-2 sentence positioning read>",
  "competitors": [<5-7 real, currently active named competitor brands>],
  "retailers": [<4-6 real, currently operating named retailers for this exact channel and country>],
  "retailerNote": "<1 sentence on the state of this retail channel right now>",
  "channels": [<3-4 short marketing channel suggestions>],
  "contentStrategy": [<3-4 short content strategy bullets matching the marketing style>],
  "creators": [<3 short creator-type suggestions>],
  "cacLow": <integer>,
  "cacHigh": <integer>,
  "cacCurrency": "<e.g. GBP>",
  "cacNote": "<1 short sentence caveat>",
  "commonMistakes": [<3-4 short common mistakes to avoid>],
  "sources": [<1-3 short source names relied on>]
}`;

function buildUserPrompt({ country, category, price, currency, marketing, distribution }) {
  return `Research and file a market-entry dossier for a beauty brand with these parameters:
- Target country: ${country}
- Product category: ${category}
- Retail price: ${price} ${currency}
- Marketing style: ${marketing}
- Distribution channel: ${distribution}

Produce the dossier JSON described in your instructions. Do not skip the web searches — the competitor and retailer lists must reflect the current state of this market, not general knowledge that may be stale.`;
}

function extractText(message) {
  return (message.content || [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function parseDossierJSON(text) {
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

async function callClaude(fields) {
  return client.messages.create({
    model: MODEL,
    max_tokens: MAX_TOKENS,
    system: SYSTEM_PROMPT,
    tools: [{ type: "web_search_20250305", name: "web_search" }],
    messages: [{ role: "user", content: buildUserPrompt(fields) }],
  });
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: "Server is missing ANTHROPIC_API_KEY" });
  }

  const { country, category, price, currency, marketing, distribution } = req.body || {};
  if (!country || !category || !price || !currency || !marketing || !distribution) {
    return res.status(400).json({ error: "Missing one or more required fields" });
  }

  let lastRawText = "";

  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const message = await callClaude({ country, category, price, currency, marketing, distribution });
      lastRawText = extractText(message);

      try {
        const dossier = parseDossierJSON(lastRawText);
        return res.status(200).json(dossier);
      } catch (parseErr) {
        if (attempt === MAX_ATTEMPTS) {
          return res.status(502).json({
            error: "The model did not return valid JSON, even after a retry.",
            rawText: lastRawText.slice(0, 500),
          });
        }
        // otherwise fall through and retry once
      }
    }
  } catch (err) {
    return res.status(500).json({ error: err.message || "Unexpected server error while generating the dossier" });
  }
}
