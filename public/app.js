const form =  document.getElementById("question-form");
const input = document.getElementById("question-input");
const sendButton = form.querySelector("button");
const chatLog = document.getElementById("chat-log");
const glosly = Glosly.createGlosly(GLOSLY_KB);
const live = typeof GLOSLY_API === "string" && GLOSLY_API !== "";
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

const TEXT = {
    en: { more: "More detail", notGame: "Glosly only answers questions about video games.", notFound: "Glosly doesn't know this one yet. Try naming the item, boss or place.", offline: "Glosly couldn't answer right now. Try again in a moment." },
    pt: { more: "Mais detalhes", notGame: "O Glosly só responde perguntas sobre videogames.", notFound: "O Glosly ainda não sabe essa. Tente citar o item, chefe ou lugar.", offline: "O Glosly não conseguiu responder agora. Tente de novo em instantes." },
    es: { more: "Más detalles", notGame: "Glosly solo responde preguntas sobre videojuegos.", notFound: "Glosly aún no sabe esto. Prueba a nombrar el objeto, jefe o lugar.", offline: "Glosly no pudo responder ahora. Inténtalo de nuevo en un momento." },
    fr: { more: "Plus de détails", notGame: "Glosly répond seulement aux questions sur les jeux vidéo.", notFound: "Glosly ne connaît pas encore la réponse. Essaie de nommer l'objet, le boss ou le lieu.", offline: "Glosly n'a pas pu répondre. Réessaie dans un instant." },
    de: { more: "Mehr Details", notGame: "Glosly beantwortet nur Fragen zu Videospielen.", notFound: "Glosly weiß das noch nicht. Nenne den Gegenstand, Boss oder Ort.", offline: "Glosly konnte gerade nicht antworten. Versuch es gleich noch einmal." },
};
const t = TEXT[(navigator.language || "en").slice(0, 2)] || TEXT.en;

let last = null;

function typingBubble() {
    const bubble = el("div", "bubble typing");
    bubble.append(el("span"), el("span"), el("span"));
    return bubble;
}

function moreButton(onClick) {
    const button = el("button", "more", t.more);
    button.type = "button";
    button.onclick = () => { button.remove(); onClick(); };
    return button;
}

// runs a live request inside a new bot message
async function liveMessage(run) {
    setBusy(true);
    const msg = el("div", "msg bot");
    msg.append(el("div", "label", "Glosly"));
    let bubble = typingBubble();
    msg.append(bubble);
    chatLog.append(msg);
    scrollDown();
    const onText = text => {
        if (bubble.classList.contains("typing")) { bubble.className = "bubble"; }
        bubble.textContent = text.replace(/NOT_FOUND/g, "").trim();
        scrollDown();
    };
    try {
        const reply = await run(onText);
        bubble.className = "bubble";
        if (reply.game) lastGameName = reply.game;
        if (reply.found) {
            const used = reply.cited.length ? reply.cited : reply.sources.map((_, i) => i + 1);
            const done = answerBubble(reply.answer, reply.sources);
            bubble.replaceWith(done);
            bubble = done;
            for (const n of used) if (reply.sources[n - 1]) msg.append(wikiLink(reply.sources[n - 1], n));
            last = { question: reply.question, game: reply.game, sources: reply.sources };
            if (window.GloslyAccount && GloslyAccount.enabled) GloslyAccount.saveHistory(reply.question || "", reply.answer, reply.game).catch(() => {});
            if (!reply.detailed) msg.append(moreButton(() => liveMessage(cb => GloslyLive.detail(GLOSLY_API, last, cb).then(r => ({ ...r, detailed: true })))));
        } else {
            bubble.textContent = reply.reason === "not_game" ? t.notGame : t.notFound;
        }
    } catch (err) {
        bubble.className = "bubble";
        bubble.textContent = err.message.includes("busy") ? err.message : t.offline;
    }
    setBusy(false);
    scrollDown();
    input.focus();
}

let lastGameName = "";

async function ask(question) {
    question = question.trim();
    if (!question || busy) return;
    input.value = "";
    addMessage("user", question);

    const result = glosly.answer(question);
    if (result.found) {
        lastGameName = "Elden Ring";
        last = { question, game: "Elden Ring", sources: null };
        const msg = addMessage("bot", result.entry.a);
        msg.append(sourceLink(result.entry));
        if (live) msg.append(moreButton(() => liveMessage(cb => GloslyLive.detail(GLOSLY_API, { question, game: "Elden Ring", sources: null }, cb).then(r => ({ ...r, detailed: true })))));
        scrollDown();
        return;
    }

    if (!live) {
        const msg = addMessage("bot", t.notFound);
        if (result.related.length) msg.append(relatedLine(result.related, "Maybe you meant:"));
        return;
    }

    liveMessage(onText => GloslyLive.ask(GLOSLY_API, question, last || (lastGameName ? { game: lastGameName } : null), onText));
}

const params = new URLSearchParams(location.search);
if (params.get("embed")) document.body.classList.add("embed");
if (params.get("q")) setTimeout(() => ask(params.get("q")), 0);
else ask(GLOSLY_KB.find(entry => entry.id === 3).q);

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
