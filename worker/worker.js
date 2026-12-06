// Glosly API (Cloudflare Worker)
// POST /ask    { question, previousGame, previousQuestion } -> { hit } | { plan }
// POST /answer { question, game, sources, detail } -> text stream, saved to the library
// env: AI (Workers AI), LIBRARY (KV), GROQ_API_KEY / GROQ_MODEL (optional)

const ALLOWED_ORIGINS = [
  "https://luisdtk.github.io",
  "http://localhost",
  "http://127.0.0.1",
];
const CF_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_QUESTION = 300;
const MAX_SOURCE_CHARS = 5000;
const MAX_SOURCES = 3;

const PLAN_PROMPT = `You route questions for Glosly, a library of video game answers. Questions can be in any language.
Reply with a JSON object only, with these keys:
- "is_game": true if the message is about a video game (gameplay, items, bosses, quests, builds, lore, settings, performance), else false.
- "wants_detail": true if the message only asks to expand or explain the previous answer (like "more details", "explain more", "mais detalhes", "más detalles"), else false.
- "lang": the ISO 639-1 code of the message's language.
- "game": the official title of the game, or "" if unclear.
- "query": a short wiki search query IN ENGLISH (2 to 6 words) for the thing asked about, without the game's name.
- "wikis": up to 3 domains of MediaWiki wikis that cover this game, best first. Prefer official or community wikis such as
  minecraft.wiki, terraria.wiki.gg, eldenring.wiki.gg, <name>.fandom.com. Never Fextralife. Use [] if you don't know.
If the message doesn't name a game but continues the previous game, use that game.`;

const ANSWER_SHORT = `You are Glosly, the library of the gaming world.
Answer using ONLY the numbered sources. Never use outside knowledge.
- Reply in the same language as the question.
- Give only the direct answer to what was asked: 1 or 2 short sentences, at most 40 words. No intro, no extra tips.
- Put the source number in brackets after the fact, like [1].
- The sources usually contain the answer, even if worded differently. Only if nothing in them relates to the question, reply with exactly: NOT_FOUND`;

const ANSWER_DETAIL = `You are Glosly, the library of the gaming world.
The player asked for more detail. Answer using ONLY the numbered sources. Never use outside knowledge.
- Reply in the same language as the question.
- Start with the direct answer, then give the useful details: steps, requirements, locations, numbers, tips. At most 8 short sentences or numbered steps.
- Put the source number in brackets after each fact, like [1] or [2].
- The sources usually contain the answer, even if worded differently. Only if nothing in them relates to the question, reply with exactly: NOT_FOUND`;

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request.headers.get("Origin") || "");
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/") return json({ ok: true, name: "Glosly API" }, 200, cors);
    if (request.method !== "POST" || !["/ask", "/plan", "/answer"].includes(path)) {
      return json({ error: "Not found" }, 404, cors);
    }

    let body;
    try { body = await request.json(); } catch { return json({ error: "Send JSON" }, 400, cors); }
    const question = String(body.question || "").trim().slice(0, MAX_QUESTION);
    if (!question) return json({ error: "Missing question" }, 400, cors);

    const cacheKey = new Request("https://cache.glosly/v2" + path + "/" + (await sha256(JSON.stringify(body))));
    const cached = await caches.default.match(cacheKey);
    if (cached) return withHeaders(cached, cors);

    try {
      if (path === "/ask") {
        const hit = await libraryGet(env, questionKey(question));
        if (hit) return json({ hit }, 200, cors);
        const p = await plan(env, question, body);
        const topicHit = p.is_game && !p.wants_detail ? await libraryGet(env, topicKey(p)) : null;
        if (topicHit) return json({ hit: topicHit }, 200, cors);
        return json({ plan: p }, 200, cors);
      }
      if (path === "/plan") {
        const result = await plan(env, question, body);
        const response = json(result, 200, { ...cors, "Cache-Control": "public, max-age=86400" });
        ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
        return response;
      }
      return await answer(env, ctx, cacheKey, cors, question, body);
    } catch (err) {
      const busy = err.status === 429;
      return json({ error: busy ? "Glosly is busy, try again in a minute." : "Something went wrong." }, busy ? 429 : 502, cors);
    }
  },
};

async function plan(env, question, body) {
  const context = [
    body.previousGame ? `Previous game: ${String(body.previousGame).slice(0, 80)}` : "",
    body.previousQuestion ? `Previous question: ${String(body.previousQuestion).slice(0, 200)}` : "",
    `Message: ${question}`,
  ].filter(Boolean).join("\n");
  const text = await complete(env, [
    { role: "system", content: PLAN_PROMPT },
    { role: "user", content: context },
  ], 150, true);
  let data = {};
  try { data = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch {}
  return {
    is_game: data.is_game !== false,
    wants_detail: data.wants_detail === true,
    lang: String(data.lang || "en").toLowerCase().slice(0, 5),
    game: String(data.game || "").slice(0, 80),
    query: String(data.query || question).slice(0, 80),
    wikis: (Array.isArray(data.wikis) ? data.wikis : [])
      .map(w => String(w).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
      .filter(w => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(w))
      .slice(0, 3),
  };
}

async function answer(env, ctx, cacheKey, cors, question, body) {
  const sources = (Array.isArray(body.sources) ? body.sources : []).slice(0, MAX_SOURCES).map((s, i) =>
    `[${i + 1}] ${String(s.title || "").slice(0, 120)}\n` + String(s.text || "").slice(0, MAX_SOURCE_CHARS)
  );
  const headers = { ...cors, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=86400" };
  if (!sources.length) return new Response("NOT_FOUND", { headers });

  const game = String(body.game || "").slice(0, 80);
  const messages = [
    { role: "system", content: body.detail ? ANSWER_DETAIL : ANSWER_SHORT },
    { role: "user", content: `Game: ${game}\nQuestion: ${question}\n\nSources:\n\n${sources.join("\n\n")}` },
  ];
  const upstream = await stream(env, messages, body.detail ? 450 : 120);

  // forward plain text, keep a copy for the cache
  let full = "";
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = "";
  const out = new TransformStream({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const text = deltaText(line);
        if (text) { full += text; controller.enqueue(encoder.encode(text)); }
      }
    },
    flush() {
      if (!full || full.includes("NOT_FOUND")) return;
      ctx.waitUntil(caches.default.put(cacheKey, new Response(full, { headers })));
      if (!body.detail && !full.includes("NOT_FOUND")) ctx.waitUntil(librarySave(env, question, body, full).catch(() => {}));
    },
  });
  return new Response(upstream.pipeThrough(out), { headers: { ...headers, "Cache-Control": "no-store" } });
}

function normalize(text) {
  return String(text).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function questionKey(question) {
  return "q:" + normalize(question).slice(0, 200);
}

function topicKey(p) {
  return "t:" + [p.lang, normalize(p.game), normalize(p.query)].join("|").slice(0, 200);
}

// answers already in the library come back right away
async function libraryGet(env, key) {
  if (!env.LIBRARY) return null;
  return env.LIBRARY.get(key, "json");
}

async function librarySave(env, question, body, text) {
  if (!env.LIBRARY) return;
  const sources = (Array.isArray(body.sources) ? body.sources : []).slice(0, MAX_SOURCES)
    .map(s => ({ title: String(s.title || "").slice(0, 120), url: String(s.url || "").slice(0, 300) }));
  const entry = JSON.stringify({ answer: text.slice(0, 2000), game: String(body.game || "").slice(0, 80), sources });
  await env.LIBRARY.put(questionKey(question), entry);
  if (body.query && body.lang) await env.LIBRARY.put(topicKey({ lang: body.lang, game: body.game, query: body.query }), entry);
}

// one SSE line from Workers AI or Groq -> text
function deltaText(line) {
  if (!line.startsWith("data:")) return "";
  const data = line.slice(5).trim();
  if (!data || data === "[DONE]") return "";
  try {
    const obj = JSON.parse(data);
    if (typeof obj.response === "string") return obj.response;
    return (obj.choices && obj.choices[0] && obj.choices[0].delta && obj.choices[0].delta.content) || "";
  } catch { return ""; }
}

async function groq(env, messages, maxTokens, extra) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "Authorization": `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: env.GROQ_MODEL || "llama-3.3-70b-versatile", messages, temperature: 0.2, max_tokens: maxTokens, ...extra }),
  });
  if (res.ok) return res;
  if (res.status === 429 && env.AI) return null;
  throw Object.assign(new Error("Groq " + res.status), { status: res.status });
}

async function complete(env, messages, maxTokens, wantJson) {
  if (env.GROQ_API_KEY) {
    const res = await groq(env, messages, maxTokens, wantJson ? { response_format: { type: "json_object" } } : {});
    if (res) return (await res.json()).choices[0].message.content || "";
  }
  if (!env.AI) throw Object.assign(new Error("No AI"), { status: 500 });
  const out = await env.AI.run(CF_MODEL, { messages, max_tokens: maxTokens, temperature: 0.2 });
  return typeof out.response === "string" ? out.response : JSON.stringify(out.response || "");
}

async function stream(env, messages, maxTokens) {
  if (env.GROQ_API_KEY) {
    const res = await groq(env, messages, maxTokens, { stream: true });
    if (res) return res.body;
  }
  if (!env.AI) throw Object.assign(new Error("No AI"), { status: 500 });
  return env.AI.run(CF_MODEL, { messages, max_tokens: maxTokens, temperature: 0.2, stream: true });
}

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.some(o => origin === o || origin.startsWith(o + ":"));
  return {
    "Access-Control-Allow-Origin": allowed ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });
}

function withHeaders(response, headers) {
  const copy = new Response(response.body, response);
  for (const [k, v] of Object.entries(headers)) copy.headers.set(k, v);
  return copy;
}

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}
