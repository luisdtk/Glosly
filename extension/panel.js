const SITE = "https://luisdtk.github.io/Glosly/";
const frame = document.getElementById("app");

async function load() {
  const { question } = await chrome.storage.session.get("question");
  await chrome.storage.session.remove("question");
  frame.src = SITE + "?embed=1" + (question ? "&q=" + encodeURIComponent(question) : "");
}

chrome.storage.session.onChanged.addListener(changes => {
  if (changes.question && changes.question.newValue) load();
});

load();
