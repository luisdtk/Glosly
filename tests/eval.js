// node tests/eval.js

const KB = require("../public/data/elden-ring.js");
const { createGlosly } = require("../public/js/glosly.js");

// [player's question, expected entry id]
const SHOULD_ANSWER = [
  ["which class should a noob pick", 1],
  ["best keepsake to choose at the start", 2],
  ["how do i unlock the horse", 3],
  ["how do I get torrent", 3],
  ["cant level up, how do i unlock leveling", 4],
  ["where to go first in limgrave", 5],
  ["how to get spirit calling bell", 6],
  ["how to reach the roundtable hold", 7],
  ["where can i upgrade my weapon", 8],
  ["how to change ash of war on my weapon", 9],
  ["wondrous physick location", 10],
  ["how to get more flask charges", 11],
  ["i died, did i lose my runes?", 12],
  ["how do i reset my stats", 13],
  ["how to respec", 13],
  ["larval tear locations", 14],
  ["good early rune farm", 15],
  ["best late game farming spot for runes", 16],
  ["golden scarab where", 17],
  ["margit is too hard, help", 18],
  ["tips for godrick", 19],
  ["how to beat malenia waterfowl", 20],
  ["radahn festival not started", 21],
  ["mohg blood curse phase 2", 22],
  ["where is rivers of blood", 23],
  ["moonveil katana location", 24],
  ["sword of night and flame where", 25],
  ["uchigatana location", 26],
  ["how to get blasphemous blade", 27],
  ["dark moon greatsword how", 28],
  ["where is mimic tear", 29],
  ["black knife tiche location", 30],
  ["green turtle talisman", 31],
  ["arsenal charm where", 32],
  ["crafting kit where to buy", 33],
  ["what do stonesword keys do", 34],
  ["how to get to altus plateau", 35],
  ["dectus medallion", 35],
  ["cant enter leyndell", 36],
  ["how to get into nokron", 37],
  ["mohgwyn palace how to get there", 38],
  ["how do I get to the haligtree", 39],
  ["what are great runes for", 40],
  ["how many endings does the game have", 41],
  ["ranni ending how", 42],
  ["remove frenzied flame", 43],
  ["where is patches", 44],
  ["renna missing at church of elleh", 45],
  ["how to play coop", 46],
  ["play with my friend only", 47],
  ["how to start the dlc", 48],
  ["what are scadutree fragments", 49],
  ["what level for shadow of the erdtree", 50],
];

// should return no answer
const SHOULD_REFUSE = [
  "best build for valorant",
  "how do i cook pasta",
  "is dark souls 3 better than sekiro",
  "who is the voice actor of melina",
  "what is the weather tomorrow",
  "best graphics card for gaming",
  "how much does the game cost on steam",
  "minecraft redstone tutorial",
];

const glosly = createGlosly(KB);
let ok = 0, fails = [];

for (const [q, id] of SHOULD_ANSWER) {
  const r = glosly.answer(q);
  if (r.found && r.entry.id === id) ok++;
  else fails.push(`ANSWER  "${q}" -> expected #${id}, got ${r.found ? "#" + r.entry.id + " (" + r.score.toFixed(1) + ")" : "no answer"}`);
}
for (const q of SHOULD_REFUSE) {
  const r = glosly.answer(q);
  if (!r.found) ok++;
  else fails.push(`REFUSE  "${q}" -> wrongly answered #${r.entry.id} (${r.score.toFixed(1)})`);
}

const total = SHOULD_ANSWER.length + SHOULD_REFUSE.length;
console.log(fails.join("\n"));
console.log(`\n${ok}/${total} correct (${Math.round((100 * ok) / total)}%)`);
process.exit(ok / total >= 0.9 ? 0 : 1);
