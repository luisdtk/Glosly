const form =  document.getElementById("question-form");
const input = document.getElementById("question-input");
const sendButton = form.querySelector("button");
const chatLog = document.getElementById("chat-log");
const glosly = Glosly.createGlosly(GLOSLY_KB);
const live = typeof GLOSLY_API === "string" && GLOSLY_API !== "";
let lastGame = "";
let busy = false;

const badge = document.getElementById("game-badge");
if (live) {
    badge.textContent = "Any game";
    input.placeholder = "Ask anything about any game...";
} else {
    badge.append(el("span", "count", ` · ${GLOSLY_KB.length} answers`));
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

function siteName(url) {
    try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}

function addMessage(who, text) {
    const msg = el("div", "msg " + who);
    if (who === "bot") msg.append(el("div", "label", "Glosly"));
    msg.append(el("div", "bubble", text));
    chatLog.append(msg);
    scrollDown();
    return msg;
}

function scrollDown() {
    chatLog.scrollTop = chatLog.scrollHeight;
}

function sourceLink(entry) {
    const link = el("a", "source" + (entry.verified ? "" : " unverified"));
    link.href = entry.src;
    link.target = "_blank";
    link.rel = "noopener";
    link.title = entry.verified ? "Checked against this source" : "Not checked yet";
    link.append(el("b", null, entry.verified ? "Verified" : "Unverified"), document.createTextNode(siteName(entry.src)));
    return link;
}

function wikiLink(source, n) {
    const link = el("a", "source wiki");
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noopener";
    link.append(el("b", null, String(n)), document.createTextNode(siteName(source.url) + " · " + source.title));
    return link;
}

// "[1]" in the answer -> link to source 1
function answerBubble(text, sources) {
    const bubble = el("div", "bubble");
    for (const part of text.split(/(\[\d\])/)) {
        const m = part.match(/^\[(\d)\]$/);
        const source = m && sources[Number(m[1]) - 1];
        if (source) {
            const ref = el("a", "ref", m[1]);
            ref.href = source.url;
            ref.target = "_blank";
            ref.rel = "noopener";
            ref.title = source.title;
            bubble.append(ref);
        } else {
            bubble.append(document.createTextNode(part));
        }
    }
    return bubble;
}

function relatedLine(entries, lead) {
    const line = el("div", "related");
    line.append(document.createTextNode(lead + " "));
    entries.forEach((entry, i) => {
        const button = el("button", null, entry.q);
        button.type = "button";
        button.onclick = () => ask(entry.q);
        if (i) line.append(document.createTextNode(" · "));
        line.append(button);
    });
    return line;
}

function setBusy(value) {
    busy = value;
    sendButton.disabled = value;
}

async function ask(question) {
    question = question.trim();
    if (!question || busy) return;
    input.value = "";
    addMessage("user", question);

    const result = glosly.answer(question);
    if (result.found) {
        lastGame = "Elden Ring";
        const msg = addMessage("bot", result.entry.a);
        msg.append(sourceLink(result.entry));
        if (result.related.length) msg.append(relatedLine(result.related, "Also related:"));
        scrollDown();
        return;
    }

    if (!live) {
        const msg = addMessage("bot", "Glosly doesn't have a checked answer for that yet. Try asking another way.");
        if (result.related.length) msg.append(relatedLine(result.related, "Maybe you meant:"));
        return;
    }

    setBusy(true);
    const msg = addMessage("bot", "");
    const bubble = msg.querySelector(".bubble");
    bubble.classList.add("pending");
    try {
        const reply = await GloslyLive.ask(GLOSLY_API, question, lastGame, step => {
            bubble.textContent = step;
        });
        bubble.classList.remove("pending");
        if (reply.game) lastGame = reply.game;
        if (reply.found) {
            const used = reply.cited.length ? reply.cited : reply.sources.map((_, i) => i + 1);
            bubble.replaceWith(answerBubble(reply.answer, reply.sources));
            for (const n of used) msg.append(wikiLink(reply.sources[n - 1], n));
        } else if (reply.reason === "not_game") {
            bubble.textContent = "Glosly only answers questions about video games. Name the game and ask away.";
        } else {
            bubble.textContent = `Glosly couldn't find this in the ${reply.game || "game"} wikis, so it won't guess. Try naming the item, boss or place.`;
            if (reply.sources) reply.sources.forEach((s, i) => msg.append(wikiLink(s, i + 1)));
        }
    } catch (err) {
        bubble.classList.remove("pending");
        bubble.textContent = err.message.includes("busy") ? err.message : "Glosly couldn't reach its sources. Try again in a moment.";
    }
    setBusy(false);
    scrollDown();
    input.focus();
}

ask(GLOSLY_KB.find(entry => entry.id === 3).q);

const suggestions = document.getElementById("suggestions");
const examples = live
    ? ["How do I get to Altus Plateau?", "How do I beat the Moon Lord in Terraria?", "How do I make a redstone clock in Minecraft?", "Where is Rivers of Blood?"]
    : [13, 20, 23, 48].map(id => GLOSLY_KB.find(entry => entry.id === id).q);
for (const q of examples) {
    const chip = el("button", null, q);
    chip.type = "button";
    chip.onclick = () => ask(q);
    suggestions.append(chip);
}

form.addEventListener("submit", event => {
    event.preventDefault();
    ask(input.value);
});
