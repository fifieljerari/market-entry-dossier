import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT, buildUserPrompt, buildDossierResponse, answerText } from "../lib/dossier.js";

const MODEL = "claude-sonnet-4-6";
const MAX_TOKENS = 2500; // room for the per-name source URLs (billed only for tokens used)
const MAX_ATTEMPTS = 2; // 1 initial call + 1 retry on bad JSON or invalid factor ratings — retries cost money

let client;
function getClient() {
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

async function callClaude(fields) {
  return getClient().messages.create({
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
  let lastStopReason = null;

  try {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const message = await callClaude({ country, category, price, currency, marketing, distribution });
      lastRawText = answerText(message.content);
      lastStopReason = message.stop_reason || null;

      try {
        const dossier = buildDossierResponse(lastRawText, { model: MODEL, content: message.content });
        res.setHeader("X-Claude-Attempts", String(attempt));
        return res.status(200).json(dossier);
      } catch (parseErr) {
        if (attempt === MAX_ATTEMPTS) {
          return res.status(502).json({
            error: "The model did not return a usable dossier (valid JSON with all five factor ratings), even after a retry.",
            // Start and end of the answer, and why the model stopped
            // ("max_tokens" means the answer was cut off).
            rawText: lastRawText.slice(0, 500) + (lastRawText.length > 1000 ? "\n[…]\n" + lastRawText.slice(-500) : lastRawText.length > 500 ? lastRawText.slice(500) : ""),
            stopReason: lastStopReason,
          });
        }
        // otherwise fall through and retry once
      }
    }
  } catch (err) {
    return res.status(500).json({ error: err.message || "Unexpected server error while generating the dossier" });
  }
}
