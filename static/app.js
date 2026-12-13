// Chat interface for the Slav&So crochet assistant.
(() => {
  const $ = (id) => document.getElementById(id);
  const assistant = "מאמנת הסריגה שלך";
  const imageMessage = "צירפתי תמונה של הסריגה שלי. עזרי לי להבין מה ניתן לזהות בה.";
  const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
  const state = { user: null, conversations: [], current: null, image: null, streaming: false };

  // ---------- helpers ----------
  async function api(path, options = {}) {
    const res = await fetch(path, { headers: { "Content-Type": "application/json" }, credentials: "same-origin", ...options });
    if (res.status === 401) {
      showLogin();
      throw new Error(path === "/api/login" ? "הסיסמה שגויה. נסי שוב." : "צריך להתחבר מחדש.");
    }
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = (await res.json()).detail || detail; } catch (_) {}
      if (path === "/api/login" && [400, 422].includes(res.status)) {
        detail = "בדקי שהשם מכיל בין 2 ל־40 תווים ונסי שוב.";
      }
      throw new Error(typeof detail === "string" ? detail : "הבקשה לא הושלמה.");
    }
    return res.status === 204 ? null : res.json();
  }
  function render(md) {
    if (window.marked && window.DOMPurify?.isSupported) {
      try {
        const html = window.marked.parse(md, { breaks: true });
        return window.DOMPurify.sanitize(html, {
          ALLOWED_TAGS: ["p", "br", "div", "span", "b", "strong", "i", "em", "del", "code", "pre", "blockquote",
            "ul", "ol", "li", "a", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "th", "td"],
          ALLOWED_ATTR: ["href", "title", "start"],
          ALLOW_DATA_ATTR: false,
        });
      } catch (_) {}
    }
    return escapeHtml(md).replace(/\n/g, "<br>");
  }
  function escapeHtml(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }
  function setStatus(text) { $("status").textContent = text || ""; }
  function scrollDown() { const m = $("messages"); m.scrollTop = m.scrollHeight; }

  // ---------- auth ----------
  function showLogin() { $("login").classList.remove("hidden"); $("app").classList.add("hidden"); }
  function showApp() { $("login").classList.add("hidden"); $("app").classList.remove("hidden"); $("who").textContent = state.user ? `שלום, ${state.user.name}` : ""; }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("login-error").textContent = "";
    try {
      state.user = await api("/api/login", { method: "POST", body: JSON.stringify({ name: $("login-name").value.trim(), password: $("login-password").value }) });
      $("login-password").value = "";
      showApp();
      await loadConversations();
    } catch (err) { $("login-error").textContent = err.message; }
  });
  $("logout").addEventListener("click", async () => { await api("/api/logout", { method: "POST" }).catch(() => {}); state.user = null; state.current = null; showLogin(); });

  // ---------- conversations ----------
  async function loadConversations() {
    state.conversations = await api("/api/conversations");
    renderConversations();
    if (state.current) {
      await openConversation(state.current);
    } else {
      $("conv-title").textContent = assistant;
      renderEmpty();
    }
  }
  function renderConversations() {
    const nav = $("conversations"); nav.innerHTML = "";
    for (const c of state.conversations) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = c.title; b.title = c.title;
      if (c.id === state.current) {
        b.classList.add("active");
        b.setAttribute("aria-current", "true");
      }
      b.addEventListener("click", () => openConversation(c.id));
      nav.appendChild(b);
    }
  }
  async function openConversation(id) {
    if (state.streaming) return;
    state.current = id;
    const conv = state.conversations.find((c) => c.id === id);
    $("conv-title").textContent = conv ? conv.title : assistant;
    renderConversations();
    const messages = await api(`/api/conversations/${id}/messages`);
    const box = $("messages"); box.innerHTML = "";
    for (const m of messages) addBubble(m.role, m.content, { hasImage: m.has_image, time: m.created_at });
    if (!messages.length) renderEmpty();
    scrollDown();
  }
  function renderEmpty() {
    const welcome = $("chat-welcome").content.cloneNode(true);
    welcome.querySelectorAll(".hint").forEach((button) => {
      button.addEventListener("click", () => {
        $("input").value = button.textContent;
        $("input").dispatchEvent(new Event("input"));
        $("input").focus();
      });
    });
    $("messages").replaceChildren(welcome);
  }
  $("new-chat").addEventListener("click", () => {
    if (state.streaming) return;
    state.current = null;
    $("conv-title").textContent = assistant;
    renderConversations();
    renderEmpty();
    $("input").focus();
  });

  // ---------- messages ----------
  function addBubble(role, text, { hasImage = false, imageDataUrl = null, time = null } = {}) {
    const div = document.createElement("div");
    div.className = `msg ${role}`;
    const who = role === "user" ? (state.user ? state.user.name : "את") : assistant;
    const initial = role === "user" ? escapeHtml(who.trim().charAt(0).toUpperCase()) : "🧶";
    const when = time ? new Date(time) : new Date();
    const stamp = when.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
    let inner = "";
    if (imageDataUrl) inner += `<img class="img" src="${imageDataUrl}" alt="תמונת סריגה מצורפת">`;
    else if (hasImage) inner += `<span class="chip">📎 צורפה תמונה</span><br>`;
    inner += role === "user" ? `<p>${escapeHtml(text).replace(/\n/g, "<br>")}</p>` : render(text);
    div.innerHTML = `<div class="avatar ${role}">${initial}</div><div class="msg-body"><div class="msg-head"><span class="author">${escapeHtml(who)}</span><span class="time">${stamp}</span></div><div class="body">${inner}</div></div>`;
    $("messages").appendChild(div);
    scrollDown();
    return div;
  }

  // ---------- image attach ----------
  $("image").addEventListener("change", () => {
    const file = $("image").files[0];
    if (!file) { state.image = null; $("attachment").classList.add("hidden"); return; }
    state.image = null;
    if (!imageTypes.has(file.type) || file.size > 5 * 1024 * 1024) {
      $("attachment").textContent = "בחרי תמונה בפורמט PNG, JPG, WEBP או GIF, עד 5 MB.";
      $("attachment").classList.remove("hidden");
      $("image").value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if ($("image").files[0] !== file) return;
      const dataUrl = reader.result;
      state.image = { media_type: file.type, data: dataUrl.split(",")[1], dataUrl };
      $("attachment").textContent = `צורפה תמונה: ${file.name}`; $("attachment").classList.remove("hidden");
    };
    reader.readAsDataURL(file);
  });

  // ---------- send + stream ----------
  $("input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("composer").requestSubmit(); } });
  $("input").addEventListener("input", () => { const t = $("input"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 160) + "px"; });

  $("composer").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.streaming) return;
    const text = $("input").value.trim();
    if (!text && !state.image) return;
    const image = state.image;
    $("input").value = ""; $("input").style.height = "auto"; state.image = null; $("image").value = ""; $("attachment").classList.add("hidden");
    if ($("messages").querySelector(".empty")) $("messages").innerHTML = "";
    const message = text || imageMessage;
    addBubble("user", message, { imageDataUrl: image ? image.dataUrl : null });

    const bot = addBubble("assistant", "");
    const body = bot.querySelector(".body"); body.classList.add("cursor");
    state.streaming = true;
    $("send").disabled = true;
    setStatus("מכינה תשובה…");
    let full = "";
    try {
      const res = await fetch("/api/chat", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversation_id: state.current, message, image: image ? { media_type: image.media_type, data: image.data } : null }),
      });
      if (!res.ok) { let d = res.statusText; try { d = (await res.json()).detail || d; } catch (_) {} throw new Error(d); }
      const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      while (true) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const raw = buffer.slice(0, idx); buffer = buffer.slice(idx + 2);
          const line = raw.split("\n").find((l) => l.startsWith("data: ")); if (!line) continue;
          const ev = JSON.parse(line.slice(6));
          if (ev.type === "meta") { state.current = ev.conversation_id; if (ev.title) $("conv-title").textContent = ev.title; }
          else if (ev.type === "text") { full += ev.text; body.innerHTML = render(full); scrollDown(); }
          else if (ev.type === "error") { full += `\n\n**שגיאה:** ${ev.message}`; body.innerHTML = render(full); }
        }
      }
    } catch (err) {
      full += `\n\n**שגיאה:** ${err.message}`; body.innerHTML = render(full);
    } finally {
      body.classList.remove("cursor"); state.streaming = false; $("send").disabled = false; setStatus("");
      await loadConversationsQuiet();
    }
  });
  async function loadConversationsQuiet() { try { state.conversations = await api("/api/conversations"); renderConversations(); } catch (_) {} }

  // ---------- boot ----------
  (async () => {
    try { state.user = await api("/api/me"); showApp(); await loadConversations(); }
    catch (_) { showLogin(); }
  })();
})();
