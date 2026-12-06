// live answers: library (API) -> wiki search -> streamed answer (API)
(function (root) {
  const MAX_PAGES = 3;
  const MAX_CHARS = 5000;
  const FALLBACK_WIKI = "en.wikipedia.org";

  async function post(api, path, body) {
    const res = await fetch(api.replace(/\/$/, "") + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  async function mw(base, params) {
    const url = base + "?" + new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...params });
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    return res.json();
  }

  // find the api.php of a wiki domain
  async function findApi(domain) {
    for (const path of ["/api.php", "/w/api.php"]) {
      const base = "https://" + domain + path;
      try {
        const data = await mw(base, { action: "query", meta: "siteinfo" });
        if (data.query) return { base, server: "https://" + domain, articlePath: data.query.general.articlepath || "/wiki/$1" };
      } catch {}
    }
    return null;
  }

  async function search(api, query) {
    const data = await mw(api.base, { action: "query", list: "search", srsearch: query, srlimit: String(MAX_PAGES), srnamespace: "0" });
    return (data.query && data.query.search || []).map(r => r.title).filter(t => !/\/[a-z]{2}(-[a-z]+)?$/.test(t));
  }

  function pageUrl(api, title) {
    return api.server + api.articlePath.replace("$1", encodeURIComponent(title.replace(/ /g, "_")).replace(/%2F/g, "/"));
  }

  // page html -> plain text, keeping the paragraphs that match the question best
  function pageText(html, words) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script, style, sup.reference, .navbox, .mw-editsection, .toc, .reference, .gallery, noscript").forEach(n => n.remove());
    const blocks = [...doc.querySelectorAll("p, li, td, th, h2, h3, dd")]
      .map(n => n.textContent.replace(/\s+/g, " ").trim())
      .filter(t => t.length > 25);
    const unique = [...new Set(blocks)];
    const scored = unique.map((text, i) => {
      const lower = text.toLowerCase();
      const score = words.reduce((s, w) => s + (lower.includes(w) ? 1 : 0), 0) + (i < 4 ? 0.5 : 0);
      return { text, i, score };
    });
    const picked = [];
    let size = 0;
    for (const b of scored.slice().sort((a, b) => b.score - a.score)) {
      if (size + b.text.length > MAX_CHARS) continue;
      picked.push(b);
      size += b.text.length;
    }
    return picked.sort((a, b) => a.i - b.i).map(b => b.text).join("\n");
  }

  async function fetchPage(api, title, words) {
    const data = await mw(api.base, { action: "parse", page: title, prop: "text", redirects: "1", disablelimitreport: "1" });
    if (!data.parse) return null;
    return { title: data.parse.title, url: pageUrl(api, data.parse.title), text: pageText(data.parse.text, words) };
  }

  async function gatherSources(plan, question) {
    const words = (plan.query + " " + question).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2);
    const domains = [...plan.wikis, FALLBACK_WIKI];
    for (const domain of domains) {
      const api = await findApi(domain);
      if (!api) continue;
      const query = domain === FALLBACK_WIKI ? `${plan.game} ${plan.query}` : plan.query;
      let titles = [];
      try { titles = await search(api, query); } catch {}
      if (!titles.length) continue;
      const pages = (await Promise.all(titles.map(t => fetchPage(api, t, words).catch(() => null))))
        .filter(p => p && p.text.length > 100);
      if (pages.length) return pages;
    }
    return [];
  }

  // streams the answer text into onText, returns the full text
  async function streamAnswer(api, body, onText) {
    const res = await fetch(api.replace(/\/$/, "") + "/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || "Request failed");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (!"NOT_FOUND".startsWith(text.trim().slice(0, 9))) onText(text);
    }
    return text.trim();
  }

  function finish(text, game, sources) {
    if (!text || text.includes("NOT_FOUND")) return { found: false, game, reason: "not_in_sources", sources };
    const cited = [...new Set([...text.matchAll(/\[(\d)\]/g)].map(m => Number(m[1])))].filter(n => n >= 1 && n <= sources.length);
    return { found: true, game, answer: text, sources, cited };
  }

  // last = { question, game, sources } of the previous answer
  async function ask(api, question, last, onText) {
    const first = await post(api, "/ask", { question, previousGame: last && last.game, previousQuestion: last && last.question });
    if (first.hit) {
      onText(first.hit.answer);
      return { ...finish(first.hit.answer, first.hit.game, first.hit.sources), question };
    }
    const plan = first.plan;
    if (plan.wants_detail && last) return detail(api, last, onText);
    if (!plan.is_game) return { found: false, reason: "not_game" };

    const sources = await gatherSources(plan, question);
    if (!sources.length) return { found: false, game: plan.game, reason: "no_sources" };
    const text = await streamAnswer(api, { question, game: plan.game, lang: plan.lang, query: plan.query, sources }, onText);
    return { ...finish(text, plan.game, sources), question };
  }

  async function detail(api, last, onText) {
    let sources = last.sources && last.sources[0] && last.sources[0].text ? last.sources : null;
    if (!sources) {
      const plan = await post(api, "/plan", { question: last.question, previousGame: last.game });
      sources = await gatherSources(plan, last.question);
    }
    if (!sources.length) return { found: false, game: last.game, reason: "no_sources" };
    const text = await streamAnswer(api, { question: last.question, game: last.game, sources, detail: true }, onText);
    return { ...finish(text, last.game, sources), question: last.question };
  }

  root.GloslyLive = { ask, detail, gatherSources };
})(window);
