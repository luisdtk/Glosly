// picks the best entry, returns found:false when the match is weak

(function (root) {
  const { SearchIndex } = typeof module !== "undefined" ? require("./search.js") : root.GloslySearch;

  const MIN_SCORE = 3.0;
  const MIN_COVERAGE = 0.5;
  const MIN_LEAD = 1.15;

  function createGlosly(kb) {
    const index = new SearchIndex(kb);

    function answer(question) {
      const results = index.search(question, 3);
      const [best, second] = results;
      if (!best || best.score < MIN_SCORE || best.coverage < MIN_COVERAGE) {
        return { found: false, related: results.slice(0, 2).map(r => r.entry) };
      }
      const clearWinner = !second || best.score >= second.score * MIN_LEAD;
      return {
        found: true,
        entry: best.entry,
        score: best.score,
        related: clearWinner ? [] : [second.entry],
      };
    }

    return { answer, index };
  }

  const api = { createGlosly, MIN_SCORE, MIN_COVERAGE, MIN_LEAD };
  if (typeof module !== "undefined") module.exports = api;
  else root.Glosly = api;
})(typeof window !== "undefined" ? window : globalThis);
