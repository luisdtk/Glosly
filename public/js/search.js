// BM25 search over the knowledge base + gaming synonyms

const STOPWORDS = new Set((
  "a an the and or but if of to in on at by for with from into onto about as is are was were be been being " +
  "do does did doing have has had i me my we our you your he she it its they them their this that these those " +
  "what which who whom where when why how can could should would will shall may might must there here " +
  "get got getting find found go going any some all also just so than then too very not no yes please " +
  "elden ring game " +
  // Generic question words that say nothing about which answer is wanted.
  "best good top location help tips tip hard guide need want know way choose pick someone anyone"
).split(" "));

// synonym groups, expanded at query time
const SYNONYMS = [
  ["horse", "torrent", "steed", "mount"],
  ["respec", "rebirth", "reset", "reallocate", "redistribute"],
  ["dlc", "shadow", "erdtree", "expansion", "scadutree"],
  ["level", "leveling", "lvl", "levelling"],
  ["runes", "rune", "souls", "xp", "exp"],
  ["farm", "farming", "grind", "grinding"],
  ["upgrade", "reinforce", "smithing", "smith"],
  ["summon", "summoning", "spirit", "ashes", "ash"],
  ["coop", "cooperative", "multiplayer", "online"],
  ["password", "group"],
  ["katana", "sword", "weapon", "blade"],
  ["rob", "rivers", "blood"],
  ["ending", "endings", "finale"],
  ["flask", "flasks", "estus", "potion", "potions", "heal", "healing"],
  ["location", "where", "find", "located"],
  ["beat", "kill", "defeat", "cheese", "strategy"],
  ["die", "died", "death", "dead", "lose", "lost"],
  ["unlock", "access", "enter", "reach", "open"],
  ["remove", "undo", "cure", "cancel"],
  ["boss", "bosses"],
  ["mimic", "mimic-tear"],
  ["capital", "leyndell"],
  ["haligtree", "malenia"],
  ["frenzied", "frenzy", "madness", "three", "fingers"],
  ["class", "classes", "beginner", "noob", "newbie"],
  ["keepsake", "gift"],
  ["talisman", "talismans", "charm"],
  ["key", "keys", "stonesword", "imp", "statue", "seal"],
];

const SYN = new Map();
for (const group of SYNONYMS) for (const w of group) SYN.set(stem(w), group.map(stem));

// farming / farmed / farms -> farm
function stem(word) {
  if (word.length <= 4) return word;
  if (word.endsWith("ies")) return word.slice(0, -3) + "y";
  // "es" is a suffix only after s, x, z, ch, sh ("boxes"); otherwise drop just the "s" ("runes" -> "rune").
  if (/(s|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  for (const suf of ["ingly", "ings", "ing", "edly", "ed", "able", "s"]) {
    if (word.endsWith(suf) && !word.endsWith("ss") && word.length - suf.length >= 3) return word.slice(0, -suf.length);
  }
  return word;
}

function tokenize(text) {
  return String(text)
    .toLowerCase()
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/(\w)-(\w)/g, "$1$2") // "co-op" and "coop" become the same word
    .replace(/[^a-z0-9+ ]+/g, " ")
    .split(/\s+/)
    .filter(t => (t.length > 1 || /\d/.test(t)) && !STOPWORDS.has(t))
    .map(stem)
    .filter(t => !STOPWORDS.has(t));
}

// field weights (question > tags > answer)
const FIELDS = { q: 3.0, tags: 2.0, a: 1.0 };
const K1 = 1.2, B = 0.75;

class SearchIndex {
  constructor(entries) {
    this.entries = entries;
    this.docs = entries.map(e => {
      const fields = {};
      for (const f of Object.keys(FIELDS)) fields[f] = tokenize([].concat(e[f] || []).join(" "));
      return fields;
    });
    this.avgLen = {};
    for (const f of Object.keys(FIELDS)) {
      this.avgLen[f] = this.docs.reduce((s, d) => s + d[f].length, 0) / Math.max(1, this.docs.length);
    }
    // Document frequency: in how many entries each term appears (any field).
    this.df = new Map();
    for (const d of this.docs) {
      const seen = new Set([].concat(...Object.values(d)));
      for (const t of seen) this.df.set(t, (this.df.get(t) || 0) + 1);
    }
  }

  idf(term) {
    const n = this.docs.length, df = this.df.get(term) || 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  // BM25F: term frequency is combined across fields with weights and length normalization.
  scoreDoc(doc, terms) {
    let score = 0;
    for (const { term, weight } of terms) {
      let tf = 0;
      for (const [f, w] of Object.entries(FIELDS)) {
        const len = doc[f].length;
        const count = doc[f].reduce((c, t) => c + (t === term ? 1 : 0), 0);
        if (count) tf += (w * count) / (1 - B + B * (len / (this.avgLen[f] || 1)));
      }
      if (tf) score += weight * this.idf(term) * ((tf * (K1 + 1)) / (tf + K1));
    }
    return score;
  }

  // Query terms: the player's own words count fully, synonyms count less.
  queryTerms(query) {
    const terms = new Map();
    for (const t of tokenize(query)) {
      terms.set(t, Math.max(terms.get(t) || 0, 1));
      for (const s of SYN.get(t) || []) if (s !== t) terms.set(s, Math.max(terms.get(s) || 0, 0.4));
    }
    return [...terms].map(([term, weight]) => ({ term, weight }));
  }

  // Share of the player's own words (weighted by rarity) that appear in this entry.
  // Low coverage means the question is about something the entry does not mention.
  coverage(doc, query) {
    const own = [...new Set(tokenize(query))];
    if (!own.length) return 0;
    const words = new Set([].concat(...Object.values(doc)));
    let total = 0, hit = 0;
    for (const t of own) {
      const w = this.idf(t);
      total += w;
      const alts = [t, ...(SYN.get(t) || [])];
      if (alts.some(a => words.has(a))) hit += w;
    }
    return hit / total;
  }

  search(query, limit = 3) {
    const terms = this.queryTerms(query);
    if (!terms.length) return [];
    return this.docs
      .map((doc, i) => ({ entry: this.entries[i], score: this.scoreDoc(doc, terms), coverage: this.coverage(doc, query) }))
      .filter(r => r.score > 0)
      .sort((x, y) => y.score - x.score)
      .slice(0, limit);
  }
}

const api = { SearchIndex, tokenize, stem };
if (typeof module !== "undefined") module.exports = api;
else window.GloslySearch = api;
