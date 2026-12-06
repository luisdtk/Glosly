// Builds Glosly's library: downloads the most important pages of each game's wiki,
// turns them into short passages and writes public/library/*.json.
// node tools/build-library.mjs [gameId ...]

import { readFile, writeFile, mkdir } from "node:fs/promises";

const PAGES_PER_GAME = Number(process.env.PAGES_PER_GAME || 350);
const CHUNKS_PER_PAGE = 10;
const CHUNK_CHARS = 450;
const CONCURRENCY = 3;
const HEADERS = { "User-Agent": "GloslyLibraryBuilder/1.0 (+https://luisdtk.github.io/Glosly/)" };

const games = JSON.parse(await readFile("library/games.json", "utf8"));
const only = process.argv.slice(2);
await mkdir("public/library", { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(base, params, tries = 3) {
  const url = base + "?" + new URLSearchParams({ format: "json", formatversion: "2", ...params });
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      if (res.status === 429 || res.status >= 500) { await sleep(2000 * (i + 1)); continue; }
      if (!res.ok) throw new Error(res.status);
      return await res.json();
    } catch (err) {
      if (i === tries - 1) throw err;
      await sleep(1000 * (i + 1));
    }
  }
}

async function workingApi(game) {
  for (const base of [game.api, game.fallback].filter(Boolean)) {
    try {
      const data = await api(base, { action: "query", meta: "siteinfo" });
      if (data.query) {
        const g = data.query.general;
        return { base, article: g.server.replace(/^\/\//, "https://") + g.articlepath.replace("$1", "") };
      }
    } catch {}
  }
  return null;
}

async function pickPages(wiki, game) {
  const titles = new Set();
  if (game.search) {
    let offset = 0;
    while (titles.size < PAGES_PER_GAME && offset < 1000) {
      const data = await api(wiki.base, { action: "query", list: "search", srsearch: game.search, srlimit: "100", sroffset: String(offset), srnamespace: game.namespaces || "0", srwhat: "text" });
      const hits = (data.query && data.query.search) || [];
      hits.forEach(h => titles.add(h.title));
      if (hits.length < 100) break;
      offset += 100;
    }
  } else {
    const data = await api(wiki.base, { action: "query", list: "querypage", qppage: "Mostlinked", qplimit: "500" });
    const results = (data.query && data.query.querypage && data.query.querypage.results) || [];
    for (const r of results) if (r.ns === 0 || r.ns === undefined && !r.title.includes(":")) titles.add(r.title);
    if (titles.size < 50) {
      const all = await api(wiki.base, { action: "query", list: "allpages", aplimit: "500", apfilterredir: "nonredirects", apminsize: "3000" });
      ((all.query && all.query.allpages) || []).forEach(p => titles.add(p.title));
    }
  }
  return [...titles].filter(t => !/^(Main Page|.*Wiki)$/i.test(t)).slice(0, PAGES_PER_GAME);
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " ", ndash: "–", mdash: "—", times: "×" };

function htmlToLines(html) {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, "")
    .replace(/<sup[\s\S]*?<\/sup>/gi, "")
    .replace(/<(table|div)[^>]*class="[^"]*(navbox|toc|mw-references|reflist|gallery)[^"]*"[\s\S]*?<\/\1>/gi, "")
    .replace(/<span class="mw-editsection[\s\S]*?<\/span>\s*<\/span>/gi, "")
    .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, "\n== $1 ==\n")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<\/(tr|p|li|dd|dt|div)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#?\w+);/g, (m, e) => ENTITIES[e] || (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1))) : m))
    .split("\n");
}

function chunk(title, lines) {
  const out = [];
  let section = "", buf = "";
  const push = () => { if (buf.trim().length > 60) out.push([section, buf.trim()]); buf = ""; };
  for (let line of lines) {
    line = line.replace(/\s+/g, " ").replace(/(\s\|\s)+$/, "").trim();
    const h = line.match(/^==+\s*(.*?)\s*==+$/);
    if (h) { push(); section = h[1]; continue; }
    if (line.length < 25) continue;
    if (/^(see also|references|external links|navigation|gallery|trivia)$/i.test(section)) continue;
    if ((line.match(/\|/g) || []).length > 12) continue;
    if (buf.length + line.length > CHUNK_CHARS) push();
    buf += (buf ? " " : "") + line;
  }
  push();
  return out.slice(0, CHUNKS_PER_PAGE);
}

async function pageText(wiki, title) {
  try {
    const data = await api(wiki.base, { action: "query", prop: "extracts", explaintext: "1", titles: title, redirects: "1" });
    const page = data.query && data.query.pages && data.query.pages[0];
    if (page && page.extract && page.extract.length > 200 && !data.warnings) return { title: page.title, lines: page.extract.split("\n") };
  } catch {}
  const data = await api(wiki.base, { action: "parse", page: title, prop: "text", redirects: "1", disablelimitreport: "1" });
  if (!data.parse) return null;
  return { title: data.parse.title, lines: htmlToLines(data.parse.text) };
}

async function buildGame(game) {
  const wiki = await workingApi(game);
  if (!wiki) { console.log(`${game.id}: wiki not reachable, skipped`); return null; }
  const titles = await pickPages(wiki, game);
  const pages = [];
  const passages = [];
  let next = 0;
  async function worker() {
    while (next < titles.length) {
      const title = titles[next++];
      try {
        const page = await pageText(wiki, title);
        if (!page) continue;
        const chunks = chunk(page.title, page.lines);
        if (!chunks.length) continue;
        const idx = pages.push([page.title, page.title.replace(/ /g, "_")]) - 1;
        for (const [section, text] of chunks) passages.push([idx, section, text]);
      } catch {}
      await sleep(150);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const file = { id: game.id, name: game.name, source: wiki.article, license: "CC BY-SA", built: new Date().toISOString().slice(0, 10), pages, passages };
  await writeFile(`public/library/${game.id}.json`, JSON.stringify(file));
  console.log(`${game.id}: ${pages.length} pages, ${passages.length} passages`);
  return { id: game.id, name: game.name, aliases: game.aliases, pages: pages.length, titles: pages.map(p => p[0]) };
}

const index = [];
let previous = [];
try { previous = JSON.parse(await readFile("public/library/index.json", "utf8")).games || []; } catch {}
for (const game of games) {
  if (only.length && !only.includes(game.id)) {
    const old = previous.find(g => g.id === game.id);
    if (old) index.push(old);
    continue;
  }
  const built = await buildGame(game).catch(err => { console.log(`${game.id}: failed (${err.message})`); return null; });
  if (built) index.push(built);
  else { const old = previous.find(g => g.id === game.id); if (old) index.push(old); }
}
await writeFile("public/library/index.json", JSON.stringify({ built: new Date().toISOString().slice(0, 10), games: index }));
console.log(`index: ${index.length} games`);
