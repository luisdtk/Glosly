// accounts (Supabase). Loaded on every page; does nothing until config.js has the keys.
(function (root) {
  const enabled = typeof SUPABASE_URL === "string" && SUPABASE_URL && root.supabase;
  const client = enabled ? root.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

  async function user() {
    if (!client) return null;
    const { data } = await client.auth.getUser();
    return data.user || null;
  }

  async function profile() {
    const u = await user();
    if (!u) return null;
    let { data } = await client.from("profiles").select("*").eq("id", u.id).maybeSingle();
    if (!data) {
      await client.from("profiles").insert({ id: u.id });
      data = { id: u.id, plan: "player" };
    }
    return { ...data, email: u.email };
  }

  async function saveHistory(question, answer, game) {
    const u = await user();
    if (!u) return;
    await client.from("history").insert({ user_id: u.id, question: question.slice(0, 300), answer: answer.slice(0, 2000), game: game || null });
  }

  async function history() {
    const u = await user();
    if (!u) return [];
    const { data } = await client.from("history").select("question, answer, game, created_at").order("created_at", { ascending: false }).limit(50);
    return data || [];
  }

  // "Sign in" link becomes the account email
  async function updateLink() {
    const link = document.getElementById("account-link");
    const u = await user();
    if (link && u) link.textContent = "My account";
  }

  root.GloslyAccount = { enabled: !!client, client, user, profile, saveHistory, history, updateLink };
  document.addEventListener("DOMContentLoaded", updateLink);
})(window);
