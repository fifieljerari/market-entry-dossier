import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extractSearchSources, linkItems, normalizeUrl, noSourcesText } from "../lib/sources.js";
import { buildDossierResponse, answerText as joinAnswer } from "../lib/dossier.js";

const blocks = JSON.parse(readFileSync(new URL("./fixtures/sample-search-blocks.json", import.meta.url), "utf8")).content;
const answerText = readFileSync(new URL("./fixtures/sample-model-answer.json", import.meta.url), "utf8");
// The full content of one response: search blocks, then the final JSON answer.
const content = [...blocks, { type: "text", text: answerText, citations: null }];

test("sources are the pages the web search returned, numbered, deduplicated", () => {
  const { sources, searches } = extractSearchSources(content);
  assert.deepEqual(
    sources.map((s) => [s.n, s.url]),
    [
      [1, "https://example.com/uk-pharmacy-spf-brands"],
      [2, "https://example.org/sun-care-shelf-report"],
      [3, "https://www.example.net/retail/retailer-a-beauty"],
      [4, "https://example.com/retail/listings#how-it-works"],
    ]
  );
  assert.equal(sources[0].title, "Placeholder: Brand A and Brand B lead UK pharmacy SPF");
  assert.equal(sources[0].domain, "example.com");
  assert.equal(sources[0].pageAge, "March 3, 2026");
  assert.deepEqual(sources[0].queries, ["UK pharmacy SPF brands 2026"]);
  assert.deepEqual(searches, [
    { query: "UK pharmacy SPF brands 2026", results: 4, error: null },
    { query: "UK pharmacy chains new brand listings", results: 1, error: null },
  ]);
});

test("quotes come only from citations that point at a returned page", () => {
  const { sources } = extractSearchSources(content);
  assert.deepEqual(sources[1].quotes, ["Brand C and Brand D are also stocked across both national pharmacy chains."]);
  assert.equal(sources[1].cited, true);
  assert.equal(sources.some((s) => s.url.includes("not-a-result")), false);
});

test("competitors and retailers are tied to sources, and the reason is stated", () => {
  const out = buildDossierResponse(answerText, { model: "t", content });
  assert.deepEqual(out.competitors, [
    { name: "Brand A", source: 1, basis: "named in the page title" },
    { name: "Brand B", source: 1, basis: "named in the page title" }, // model gave no URL; code found it
    { name: "Brand C", source: 2, basis: "named in the quoted text" },
    { name: "Brand D", source: 2, basis: "named in the quoted text" },
    { name: "Brand E", source: null, basis: null }, // model's URL wasn't a search result: not linked
  ]);
  assert.deepEqual(out.retailers, [
    { name: "Retailer A", source: 3, basis: "named in the page title" },
    { name: "Retailer B", source: 4, basis: "named in the page title" }, // URL matched despite the #fragment
    { name: "Retailer C", source: 2, basis: "model's link" }, // real result, name not visible to the app
    { name: "Retailer D", source: null, basis: null }, // plain name, nothing names it
  ]);
});

test("the model's own source names and URLs never reach the page", () => {
  const withNames = JSON.stringify({ ...JSON.parse(answerText), sources: ["Some Report 2025"] });
  const out = buildDossierResponse(withNames, { model: "t", content });
  assert.deepEqual(out.sources.map((s) => s.n), [1, 2, 3, 4]);
  assert.equal(JSON.stringify(out).includes("Some Report 2025"), false);
  assert.equal(JSON.stringify(out).includes("invented.example"), false);
});

test("no search blocks: no sources, and the page can say why", () => {
  const out = buildDossierResponse(answerText, { model: "t", content: [{ type: "text", text: answerText }] });
  assert.deepEqual(out.sources, []);
  assert.deepEqual(out.searches, []);
  assert.ok(out.competitors.every((c) => c.source === null));
  assert.match(noSourcesText(out.searches), /^No web search ran for this dossier/);
});

test("failed searches are recorded with their error code", () => {
  const failed = [
    { type: "server_tool_use", id: "a", name: "web_search", input: { query: "q1" } },
    { type: "web_search_tool_result", tool_use_id: "a", content: { type: "web_search_tool_result_error", error_code: "too_many_requests" } },
    { type: "server_tool_use", id: "b", name: "web_search", input: { query: "q2" } },
    { type: "web_search_tool_result", tool_use_id: "b", content: [] },
  ];
  const { sources, searches } = extractSearchSources(failed);
  assert.equal(sources.length, 0);
  assert.deepEqual(searches, [
    { query: "q1", results: 0, error: "too_many_requests" },
    { query: "q2", results: 0, error: null },
  ]);
  assert.equal(
    noSourcesText(searches),
    "The web search ran 2 times but returned no usable pages (some searches failed: too_many_requests). The competitor and retailer names come from the model's own knowledge and haven't been checked."
  );
});

test("only http(s) URLs count; small differences in writing are the same page", () => {
  assert.equal(normalizeUrl("javascript:alert(1)"), null);
  assert.equal(normalizeUrl("not a url"), null);
  assert.equal(normalizeUrl("https://WWW.Example.com/a/"), normalizeUrl("https://example.com/a#x"));
  assert.notEqual(normalizeUrl("https://example.com/a?id=1"), normalizeUrl("https://example.com/a?id=2"));
  const { sources } = extractSearchSources([
    { type: "web_search_tool_result", tool_use_id: "x", content: [{ type: "web_search_result", url: "javascript:alert(1)", title: "bad" }] },
  ]);
  assert.equal(sources.length, 0);
});

test("older answers with plain names still work, and short names aren't matched loosely", () => {
  const sources = [{ n: 1, url: "https://example.com/x", title: "Boots expands beauty", quotes: [] }];
  assert.deepEqual(linkItems(["Boots", "Bo", "LloydsPharmacy (online)"], sources), [
    { name: "Boots", source: 1, basis: "named in the page title" },
    { name: "Bo", source: null, basis: null }, // under 3 letters: not matched
    { name: "LloydsPharmacy (online)", source: null, basis: null },
  ]);
  assert.deepEqual(linkItems(["Lloyds (online)"], [{ n: 1, url: "https://e.com", title: "Lloyds closes stores", quotes: [] }]), [
    { name: "Lloyds (online)", source: 1, basis: "named in the page title" },
  ]);
});

test("an answer split into cited pieces is joined back exactly, so its JSON still parses", () => {
  // The way the API splits text around a citation: preamble, then the JSON
  // cut in the middle of a string, the cited part in its own block.
  const cut1 = answerText.indexOf("Brand C");
  const cut2 = cut1 + "Brand C".length;
  const split = [
    ...blocks,
    { type: "text", text: "I now have current data. Assembling the dossier.\n" },
    { type: "text", text: answerText.slice(0, cut1) },
    { type: "text", text: answerText.slice(cut1, cut2), citations: [{ type: "web_search_result_location", url: "https://example.org/sun-care-shelf-report", title: "x", cited_text: "Brand C" }] },
    { type: "text", text: answerText.slice(cut2) },
  ];
  const joined = joinAnswer(split);
  assert.doesNotThrow(() => buildDossierResponse(joined, { model: "t", content: split }));
  // Joining with line breaks (the old behaviour) breaks a JSON string.
  const old = split.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  assert.throws(() => JSON.parse(old.slice(old.indexOf("{"), old.lastIndexOf("}") + 1)));
});

test("saved live answer (2026-12-03): every link points at a real, numbered search result", () => {
  const live = JSON.parse(readFileSync(new URL("./fixtures/live/2026-12-03-uk-spf-pharmacy-sources.json", import.meta.url), "utf8"));
  const ns = new Set(live.sources.map((s) => s.n));
  assert.ok(live.sources.length > 0);
  assert.ok(live.sources.every((s) => /^https?:\/\//.test(s.url)));
  for (const i of [...live.competitors, ...live.retailers]) {
    if (i.source === null) assert.equal(i.basis, null);
    else assert.ok(ns.has(i.source), i.name);
  }
  assert.equal(live.meta.sourcesVersion, "2026-12-03");
});
