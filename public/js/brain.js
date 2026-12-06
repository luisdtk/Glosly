// Answers from the built library (public/library/*.json), all in the browser.

(function (root) {
  const { SearchIndex, tokenize } = typeof module !== "undefined" ? require("./search.js") : root.GloslySearch;

  const MIN_SCORE = 4.0;
  const MIN_COVERAGE = 0.5;
  const SHORT_CHARS = 260;

  // common question words in other languages -> english
  const WORDS = {
    onde: "where", donde: "where", ou: "where", wo: "where",
    como: "how", comment: "how", wie: "how",
    derrotar: "beat", vencer: "beat", matar: "kill", battre: "beat", tuer: "kill", besiegen: "beat", toten: "kill",
    chefe: "boss", jefe: "boss", chef: "boss",
    arma: "weapon", armas: "weapon", arme: "weapon", waffe: "weapon",
    espada: "sword", epee: "sword", schwert: "sword",
    escudo: "shield", bouclier: "shield", schild: "shield",
    armadura: "armor", armure: "armor", rustung: "armor",
    conseguir: "get", pegar: "get", obter: "get", obtener: "get", obtenir: "get", bekommen: "get",
    achar: "find", encontrar: "find", trouver: "find", finden: "find",
    fazer: "craft", hacer: "craft", fabriquer: "craft", craften: "craft", construir: "build",
    desbloquear: "unlock", debloquer: "unlock", freischalten: "unlock",
    melhorar: "upgrade", mejorar: "upgrade", ameliorer: "upgrade", verbessern: "upgrade",
    nivel: "level", niveau: "level",
    mapa: "map", carte: "map", karte: "map",
    cavalo: "horse", caballo: "horse", cheval: "horse", pferd: "horse",
    chave: "key", llave: "key", cle: "key", schlussel: "key",
    personagem: "character", personaje: "character", personnage: "character",
    habilidade: "ability", habilidad: "ability", competence: "ability", fahigkeit: "ability",
    missao: "quest", mision: "quest", quete: "quest", aufgabe: "quest",
    final: "ending", fin: "ending", ende: "ending",
    dano: "damage", dano_: "damage", degats: "damage", schaden: "damage",
    vida: "health", vie: "health", leben: "health",
    magia: "magic", magie: "magic", feitico: "spell", hechizo: "spell", sort: "spell", zauber: "spell",
    pocao: "potion", pocion: "potion",
    loja: "shop", tienda: "shop", boutique: "shop", laden: "shop",
    melhor: "best", mejor: "best", meilleur: "best", beste: "best",
    inimigo: "enemy", enemigo: "enemy", ennemi: "enemy", gegner: "enemy",
    dragao: "dragon", dragon_: "dragon", drache: "dragon",
  };

  function normalize(text) {
    return String(text).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  }

  function translate(question) {
    return normalize(question).split(" ").map(w => WORDS[w] || w).join(" ");
  }

  function sentences(text) {
    return text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).map(s => s.trim()).filter(Boolean);
  }

  function createBrain(fetchJson) {
    let catalog = null;
    const games = new Map();

    async function loadCatalog() {
      if (!catalog) catalog = await fetchJson("library/index.json");
      return catalog;
    }

    async function loadGame(id) {
      if (!games.has(id)) {
        games.set(id, fetchJson(`library/${id}.json`).then(file => {
          const entries = file.passages.map(([page, section, text]) => {
            const title = file.pages[page][0];
            return { title, slug: file.pages[page][1], section, q: title + " " + section, tags: title, a: text };
          });
          return { file, index: new SearchIndex(entries) };
        }));
      }
      return games.get(id);
    }

    // the game named in the question, else the last one, else the game whose page titles match
    function detectGame(question, lastGame) {
      const q = " " + normalize(question) + " ";
      let best = null;
      for (const g of catalog.games) {
        for (const alias of g.aliases.concat(normalize(g.name))) {
          if (q.includes(" " + alias + " ") && (!best || alias.length > best.len)) best = { game: g, alias, len: alias.length };
        }
      }
      if (best) return best;
      if (lastGame) {
        const g = catalog.games.find(x => x.id === lastGame);
        if (g) return { game: g, alias: "" };
      }
      let hit = null;
      for (const g of catalog.games) {
        for (const title of g.titles) {
          const t = normalize(title);
          if (t.length >= 6 && q.includes(" " + t + " ") && (!hit || t.length > hit.len)) hit = { game: g, alias: "", len: t.length };
        }
      }
      return hit;
    }

    function shortAnswer(index, entry, query) {
      const own = new Set(tokenize(query));
      const list = sentences(entry.a);
      let bestI = 0, bestScore = -1;
      list.forEach((s, i) => {
        const words = new Set(tokenize(s));
        let score = 0;
        for (const t of own) if (words.has(t)) score += index.idf(t);
        if (score > bestScore) { bestScore = score; bestI = i; }
      });
      let text = list[bestI] || entry.a;
      if (text.length < 120 && list[bestI + 1]) text += " " + list[bestI + 1];
      if (text.length > SHORT_CHARS) text = text.slice(0, SHORT_CHARS).replace(/\s+\S*$/, "") + "…";
      return text;
    }

    async function ask(question, lastGame) {
      await loadCatalog();
      const found = detectGame(question, lastGame);
      if (!found) return { found: false, reason: "no_game", games: catalog.games.map(g => g.name) };
      const { file, index } = await loadGame(found.game.id);
      let query = translate(question);
      if (found.alias) query = (" " + query + " ").replace(" " + found.alias + " ", " ").trim();
      const results = index.search(query, 4);
      const best = results[0];
      if (!best || best.score < MIN_SCORE || best.coverage < MIN_COVERAGE) {
        return { found: false, reason: "not_found", game: file.name, gameId: file.id };
      }
      const url = e => file.source + encodeURIComponent(e.slug).replace(/%2F/g, "/").replace(/%3A/g, ":");
      const sources = [];
      for (const r of results) {
        if (r.score < best.score * 0.5) continue;
        if (!sources.some(s => s.title === r.entry.title)) sources.push({ title: r.entry.title, url: url(r.entry) });
      }
      const detail = results
        .filter(r => r.score >= best.score * 0.5)
        .slice(0, 3)
        .map(r => ({ title: r.entry.title, section: r.entry.section, text: r.entry.a, url: url(r.entry) }));
      return {
        found: true,
        game: file.name,
        gameId: file.id,
        answer: shortAnswer(index, best.entry, query),
        source: { title: best.entry.title, url: url(best.entry) },
        sources: sources.slice(0, 3),
        detail,
        license: file.license,
      };
    }

    return { ask, loadCatalog, detectGame: (q, last) => detectGame(q, last) };
  }

  const api = { createBrain, translate, sentences, MIN_SCORE, MIN_COVERAGE };
  if (typeof module !== "undefined") module.exports = api;
  else root.GloslyBrain = api;
})(typeof window !== "undefined" ? window : globalThis);
