// Glosly API (Cloudflare Worker)
// POST /plan   { question, previousGame } -> { is_game, game, query, wikis }
// POST /answer { question, game, sources } -> { answer, cited }
// env: GROQ_API_KEY (secret), GROQ_MODEL (optional), AI (optional Workers AI binding)

const ALLOWED_ORIGINS = [
  "https://luisdtk.github.io",
  "http://localhost",
  "http://127.0.0.1",
];
const FALLBACK_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_QUESTION = 300;
const MAX_SOURCE_CHARS = 5000;
const MAX_SOURCES = 3;

const PLAN_PROMPT = `You route questions for Glosly, a library of video game answers.
Reply with a JSON object only, with these keys:
- "is_game": true if the question is about a video game (gameplay, items, bosses, quests, builds, lore, settings), else false.
- "game": the official title of the game, or "" if unclear.
- "query": a short wiki search query (2 to 6 words) for the thing asked about, without the game's name.
- "wikis": up to 3 domains of MediaWiki wikis that cover this game, best first. Prefer official or community wikis such as
  minecraft.wiki, terraria.wiki.gg, eldenring.wiki.gg, <name>.fandom.com. Never Fextralife. Use [] if you don't know.
If the question doesn't name a game but clearly continues the previous game, use that game.`;

const ANSWER_PROMPT = `You are Glosly, the library of the gaming world.
Answer the player's question using ONLY the numbered sources below. Never use outside knowledge.
- Write in English, even if the question is in another language.
- Be concrete and short: 2 to 6 sentences, or a few numbered steps. Give names, places and numbers from the sources.
- Put the source number in brackets after each fact, like [1] or [2].
- If the sources don't answer the question, reply with exactly: NOT_FOUND`;

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin") || "";
    const cors = corsHeaders(origin);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const path = new URL(request.url).pathname;
    if (request.method === "GET" && path === "/") return json({ ok: true, name: "Glosly API" }, 200, cors);
    if (request.method !== "POST" || !["/plan", "/answer"].includes(path)) {
      return json({ error: "Not found" }, 404, cors);
    }

    let body;
    try { body = await request.json(); } catch { return json({ error: "Send JSON" }, 400, cors); }
    const question = String(body.question || "").trim().slice(0, MAX_QUESTION);
    if (!question) return json({ error: "Missing question" }, 400, cors);

    // cache identical requests
    const cacheKey = new Request("https://cache.glosly/" + path + "/" + (await sha256(JSON.stringify(body))));
    const cached = await caches.default.match(cacheKey);
    if (cached) return withHeaders(cached, cors);

    let result;
    try {
      result = path === "/plan" ? await plan(env, question, body.previousGame) : await answer(env, question, body);
    } catch (err) {
      const busy = err.status === 429;
      return json({ error: busy ? "Glosly is busy, try again in a minute." : "Something went wrong." }, busy ? 429 : 502, cors);
    }

    const response = json(result, 200, { ...cors, "Cache-Control": "public, max-age=86400" });
    ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return response;
  },
};

async function plan(env, question, previousGame) {
  const user = previousGame ? `Previous game: ${String(previousGame).slice(0, 80)}\nQuestion: ${question}` : question;
  const text = await chat(env, [
    { role: "system", content: PLAN_PROMPT },
    { role: "user", content: user },
  ], { json: true, maxTokens: 200 });
  let data = {};
  try { data = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch {}
  return {
    is_game: data.is_game !== false,
    game: String(data.game || "").slice(0, 80),
    query: String(data.query || question).slice(0, 80),
    wikis: (Array.isArray(data.wikis) ? data.wikis : [])
      .map(w => String(w).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
      .filter(w => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(w))
      .slice(0, 3),
  };
}

async function answer(env, question, body) {
  const sources = (Array.isArray(body.sources) ? body.sources : []).slice(0, MAX_SOURCES).map((s, i) =>
    `[${i + 1}] ${String(s.title || "").slice(0, 120)} (${String(s.url || "").slice(0, 200)})\n` +
    String(s.text || "").slice(0, MAX_SOURCE_CHARS)
  );
  if (!sources.length) return { answer: "NOT_FOUND", cited: [] };

  const game = String(body.game || "").slice(0, 80);
  const text = await chat(env, [
    { role: "system", content: ANSWER_PROMPT },
    { role: "user", content: `Game: ${game}\nQuestion: ${question}\n\nSources:\n\n${sources.join("\n\n")}` },
  ], { maxTokens: 500 });

  const reply = text.trim();
  if (!reply || reply.includes("NOT_FOUND")) return { answer: "NOT_FOUND", cited: [] };
  const cited = [...new Set([...reply.matchAll(/\[(\d)\]/g)].map(m => Number(m[1])))]
    .filter(n => n >= 1 && n <= sources.length);
  return { answer: reply, cited };
}

// Groq first, Workers AI on 429
async function chat(env, messages, { json: wantJson = false, maxTokens = 400 } = {}) {
  if (env.GROQ_API_KEY) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: env.GROQ_MODEL || "llama-3.3-70b-versatile",
        messages,
        temperature: 0.2,
        max_tokens: maxTokens,
        ...(wantJson ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    if (res.ok) return (await res.json()).choices[0].message.content || "";
    if (!(res.status === 429 && env.AI)) throw Object.assign(new Error("Groq " + res.status), { status: res.status });
  }
  if (env.AI) {
    const out = await env.AI.run(FALLBACK_MODEL, { messages, max_tokens: maxTokens, temperature: 0.2 });
    return typeof out.response === "string" ? out.response : JSON.stringify(out.response || "");
  }
  throw Object.assign(new Error("No AI configured"), { status: 500 });
}

function corsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.some(o => origin === o || origin.startsWith(o + ":"));
  return {
    "Access-Control-Allow-Origin": allowed ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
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
