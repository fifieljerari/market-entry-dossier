// Verifiable sources for the dossier. No network calls: everything here works
// on the content blocks of one API response, so it is unit-tested offline.
//
// Where the sources come from:
//   - Each web search the model runs comes back in the response as a
//     `web_search_tool_result` block listing the pages the search returned,
//     each with a real `url` and `title` (and sometimes `page_age`).
//   - Text the model writes can carry `citations` of type
//     `web_search_result_location`, each with the URL and up to 150
//     characters quoted from that page (`cited_text`).
// Only those are shown as sources. URLs or source names the model writes in
// its own answer are never shown as links.

export const SOURCES_VERSION = "2026-12-03";

const MAX_QUOTES_PER_SOURCE = 3;

// Same page, written slightly differently, counts once: lower-case host, no
// "www.", no #fragment, no trailing slash. Returns null for anything that
// isn't an http(s) URL.
export function normalizeUrl(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname.replace(/\/+$/, "");
  return `${host}${path}${u.search}`;
}

export function domainOf(raw) {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

// content: the `content` array of one API message.
// Returns:
//   sources:  [{ n, url, title, domain, pageAge, queries, quotes, cited }]
//             numbered from 1, in the order the search returned them
//   searches: [{ query, results, error }]  one per web search the model ran
export function extractSearchSources(content) {
  const blocks = Array.isArray(content) ? content : [];
  const queryById = new Map();
  for (const b of blocks) {
    if (b && b.type === "server_tool_use" && b.name === "web_search") {
      queryById.set(b.id, b.input && typeof b.input.query === "string" ? b.input.query : "");
    }
  }

  const byKey = new Map();
  const sources = [];
  const searches = [];

  function add(url, title, pageAge, query) {
    const key = normalizeUrl(url);
    if (!key) return null;
    let s = byKey.get(key);
    if (!s) {
      s = {
        n: sources.length + 1,
        url: url.trim(),
        title: typeof title === "string" && title.trim() ? title.trim() : domainOf(url),
        domain: domainOf(url),
        pageAge: typeof pageAge === "string" && pageAge.trim() ? pageAge.trim() : null,
        queries: [],
        quotes: [],
        cited: false,
      };
      byKey.set(key, s);
      sources.push(s);
    }
    if (query && !s.queries.includes(query)) s.queries.push(query);
    return s;
  }

  for (const b of blocks) {
    if (!b || b.type !== "web_search_tool_result") continue;
    const query = queryById.get(b.tool_use_id) || "";
    if (Array.isArray(b.content)) {
      let count = 0;
      for (const r of b.content) {
        if (r && r.type === "web_search_result" && add(r.url, r.title, r.page_age, query)) count += 1;
      }
      searches.push({ query, results: count, error: null });
    } else {
      // A failed search is a single error object, not a list.
      searches.push({ query, results: 0, error: (b.content && b.content.error_code) || "unknown_error" });
    }
  }

  // Quotes from citations. A citation can only point at a page the search
  // returned; anything else is ignored.
  for (const b of blocks) {
    if (!b || b.type !== "text" || !Array.isArray(b.citations)) continue;
    for (const c of b.citations) {
      if (!c || c.type !== "web_search_result_location") continue;
      const s = byKey.get(normalizeUrl(c.url));
      if (!s) continue;
      s.cited = true;
      const q = typeof c.cited_text === "string" ? c.cited_text.trim() : "";
      if (q && !s.quotes.includes(q) && s.quotes.length < MAX_QUOTES_PER_SOURCE) s.quotes.push(q);
    }
  }

  return { sources, searches };
}

function contains(haystack, name) {
  if (!haystack || !name) return false;
  const h = haystack.toLowerCase();
  const n = name.toLowerCase().trim();
  return n.length >= 3 && h.includes(n);
}

// The part of a name before any bracket, e.g. "LloydsPharmacy (online)" ->
// "LloydsPharmacy", so a title that names the retailer still matches.
function coreName(name) {
  return name.replace(/\s*[([].*$/, "").trim();
}

// Ties each competitor or retailer to a search result.
// items: what the model returned, either plain names (older answers) or
//        { name, sourceUrl } objects.
// Returns [{ name, source, basis }]:
//   source: the number of a search result, or null
//   basis:  why it is linked, in plain words, or null when it isn't:
//     "named in the quoted text"  the page's quoted text names it (checked by code)
//     "named in the page title"   the result's title names it (checked by code)
//     "model's link"              the model pointed to this search result; the
//                                 app can't read the page to confirm the name
export function linkItems(items, sources) {
  const list = Array.isArray(items) ? items : [];
  const byKey = new Map(sources.map((s) => [normalizeUrl(s.url), s]));
  return list
    .map((item) => {
      const name = typeof item === "string" ? item.trim() : item && typeof item.name === "string" ? item.name.trim() : "";
      if (!name) return null;
      const core = coreName(name);
      const claimed = item && typeof item === "object" ? byKey.get(normalizeUrl(item.sourceUrl)) : undefined;
      const named = (s) => contains(s.quotes.join(" "), core) || contains(s.title, core);
      const why = (s) => (contains(s.quotes.join(" "), core) ? "named in the quoted text" : contains(s.title, core) ? "named in the page title" : null);

      // 1. The model's link, when it points at a real search result.
      if (claimed) return { name, source: claimed.n, basis: why(claimed) || "model's link" };
      // 2. Otherwise, a search result whose title or quoted text names it.
      const found = sources.find(named);
      if (found) return { name, source: found.n, basis: why(found) };
      return { name, source: null, basis: null };
    })
    .filter(Boolean);
}

// One line for the page when there is nothing to link to.
export function noSourcesText(searches) {
  if (!searches.length) {
    return "No web search ran for this dossier, so there are no sources to show. The competitor and retailer names come from the model's own knowledge and haven't been checked.";
  }
  const errors = searches.filter((s) => s.error).map((s) => s.error);
  const why = errors.length ? ` (${errors.length === searches.length ? "every search failed" : "some searches failed"}: ${[...new Set(errors)].join(", ")})` : "";
  return `The web search ran ${searches.length === 1 ? "once" : `${searches.length} times`} but returned no usable pages${why}. The competitor and retailer names come from the model's own knowledge and haven't been checked.`;
}
