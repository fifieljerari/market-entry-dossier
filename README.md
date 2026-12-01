# Market Entry Dossier — Beauty Market-Entry Research Report

Researches a new country and category live, then generates a launch-risk
report: current competitors, current retailers, regulatory notes,
positioning, content strategy, and estimated customer acquisition cost.

**Live:** https://market-entry-dossier.vercel.app/

**Model:** Claude (Anthropic), with live web search — chosen because this
report is only useful if the competitors and retailers in it are real and
currently active. Retail is volatile (chains close, brands exit markets),
so the model is instructed to actually search rather than rely on stored
knowledge, which is why each report takes 10–20 seconds to generate.

Built with AI-assisted development — I directed the strategy, content,
and architecture; AI executed the code under my review.

---

## How the risk score works

The score is **computed by the app, not written by the model**, so it means
the same thing on every run.

1. The model rates five factors from **1 (lowest risk) to 5 (highest
   risk)**, each against written definitions, and gives one evidence line
   per factor.
2. The app applies fixed weights and adds them up:

| Factor | Weight | Question |
|---|---|---|
| Regulation | 20% | How hard is it to get this product legally on shelf here? |
| Competition | 25% | How crowded is this category at this price point? |
| Distribution / retail access | 20% | How hard is it for a new brand to get listed in this channel? |
| Acquisition cost (CAC) | 20% | How expensive is it to win a customer, relative to the price? |
| Price-to-positioning fit | 15% | Does this price match the positioning and channel here? |

**0** = every factor rated 1. **100** = every factor rated 5. A factor rated
3 adds half its weight.

| Score | Band |
|---|---|
| 0–24 | LOW RISK |
| 25–49 | MODERATE RISK |
| 50–74 | HIGH RISK |
| 75–100 | VERY HIGH RISK |

The weights, bands and factor definitions live in one file,
`lib/scoring.js`. The prompt's factor definitions are generated from the
same file, so the prompt and the scoring can't drift apart. Change a weight
there (keeping the total at 100) and run `npm test`.

The page shows the per-factor breakdown, a "How to read this score" legend,
and a line saying the score is a directional estimate, not verified data.
Open `/?sample=1` to see a hand-written offline sample scored by the same
code, with no API call.

---

## Limitations

- **The score is directional.** The arithmetic is fixed, but each factor
  rating is still the model's judgement from at most two web searches. Two
  runs on the same inputs can rate a factor differently (and so score
  differently); the breakdown shows exactly which factor moved.
- **Weights are a judgement call**, not derived from data. They're
  visible and editable in `lib/scoring.js`.
- **Sources are not yet verifiable.** "Sources referenced" are names the
  model writes, not links captured from the search results.
- **Results are not saved.** Each dossier is shown once and lost on reload.
- **The 5-per-day limit is a soft cap** stored in the visitor's browser.

---

## Part 1 — Get it running on your Mac

### Step 1: Install Node.js (if you haven't already)
Go to https://nodejs.org, download the **LTS** version, run the installer.

### Step 2: Get your Anthropic API key
1. Go to https://console.anthropic.com (platform.claude.com)
2. Sign in or create an account
3. Create an API key and copy it

This key is billed per use (not free like Shelf Copy's Gemini key) — usage
here is light, but keep an eye on it if you share the tool widely.

### Step 3: Unzip the project and open Terminal there
1. Unzip this project (double-click the zip in Downloads)
2. Open **Terminal** (Cmd+Space, type "Terminal", Enter)
3. Type `cd ` (with a space after), then drag the unzipped
   `market-entry-dossier` folder into the Terminal window, then press Enter
4. Double check you're in the right place — type `pwd` and press Enter.
   It should print the path ending in `/market-entry-dossier`

### Step 4: Install the app's building blocks
```
npm install
```
Wait for it to finish (1-3 minutes, lots of text scrolling is normal).

### Step 5: Add your key
```
cp .env.example .env.local
open -a TextEdit .env.local
```
In the TextEdit window, replace `your-anthropic-key-here` with your real
key. Save (Cmd+S) and close.

### Step 6: Start the app
```
npx vercel dev
```
First time, it'll ask a few questions — press Enter to accept each default.
Wait for a line like `Ready! Available at http://localhost:3000`.

### Step 7: Open it
In your browser, go to:
```
localhost:3000
```

---

## Part 2 — Make it a real link you can send to anyone

1. Create a free account at https://vercel.com
2. In Terminal, in the project folder, run:
   ```
   npx vercel
   ```
   Accept the defaults it suggests.
3. Add your key to the deployed version:
   ```
   npx vercel env add ANTHROPIC_API_KEY
   ```
   Paste your key, choose "Production" (and the others if it asks).
4. Deploy for real:
   ```
   npx vercel --prod
   ```
5. You'll get a URL like `https://market-entry-dossier-yourname.vercel.app`.

---

## If something goes wrong

Copy the exact red error text from Terminal and send it back — that's all
that's needed to figure out the fix. Don't try to guess-fix errors yourself.

---

## If you want to keep improving this later

Install Claude Code (`npm install -g @anthropic-ai/claude-code`), `cd` into
this folder, run `claude`, and just describe changes in plain English.

---

## What's in this folder
- `index.html` — the app itself (single-page, no build step)
- `api/generate.js` — the backend piece that safely calls Claude with web
  search using your key (your key never reaches anyone's browser)
- `lib/scoring.js` — the risk scale: factors, weights, bands, and the
  function that turns ratings into a score (used by both server and page)
- `lib/dossier.js` — the prompt and the code that checks the model's
  answer and adds the computed score
- `tests/` — unit tests (`npm test`) and a hand-written offline sample
- `.env.example` — template for your key (copy to `.env.local`, never
  share the real one)
