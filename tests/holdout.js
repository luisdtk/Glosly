// questions not used for tuning. node tests/holdout.js

const KB = require("../public/data/elden-ring.js");
const { createGlosly } = require("../public/js/glosly.js");

const CASES = [
  ["how do u get the horse in elden ring", 3],
  ["where do i respec my character", 13],
  ["what does the golden seed do", 11],
  ["how to beat margit the fell omen", 18],
  ["where can i find moonveil", 24],
  ["how to reach mohgwyn palace without varre", 38],
  ["how do I fight malenia", 20],
  ["can i undo the frenzied flame ending", 43],
  ["how many endings are there", 41],
  ["how do i get into the shadow of the erdtree expansion", 48],
  ["where is the whetstone knife", 9],
  ["what do i do with stonesword keys", 34],
  ["how to summon my friend", 47],
  ["where is roundtable hold", 7],
  ["how to unlock altus plateau", 35],
  ["best armor in elden ring", null],
  ["how to parry in sekiro", null],
  ["when is elden ring 2 coming out", null],
];

const glosly = createGlosly(KB);
let ok = 0;
for (const [q, id] of CASES) {
  const r = glosly.answer(q);
  const got = r.found ? r.entry.id : null;
  if (got === id) ok++;
  else console.log(`"${q}" -> expected ${id === null ? "no answer" : "#" + id}, got ${got === null ? "no answer" : "#" + got}`);
}
console.log(`\n${ok}/${CASES.length} correct (${Math.round((100 * ok) / CASES.length)}%)`);
