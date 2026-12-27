"use strict";

/* ---- config ----
   Default (no Server URL in Settings): Malibu via proxy, key required.
   With a Server URL (user's own Kaggle tunnel): that server + Qwen model,
   API key optional. */
const DEFAULT_API_BASE = "https://uncensored-proxy.telepop.workers.dev/v1";
const DEFAULT_MODEL = "glm-5.3-flash-uncensored";
const CUSTOM_MODEL = "qwen3-8b-uncensored";
const KEY_STORAGE = "malibu_api_key";
const SERVER_STORAGE = "uncensored_server_url";
/* Own-server (Kaggle tunnel) replies stream through the proxy above:
   the proxy forwards to the tunnel named in X-Upstream-Base, and SSE
   tokens keep bytes flowing so a long generation never sits silent
   long enough to hit the tunnel's ~125s patience (HTTP 524) or a
   total-reply timeout. There is NO total timeout while tokens flow —
   only an idle timeout if no bytes arrive for 60s. If streaming
   fails before the first token, one plain (non-stream) retry runs. */
const STREAM_IDLE_TIMEOUT_MS = 60000;
const PLAIN_TIMEOUT_MS = 120000;
/* ------------------------------------------------------------------ */
const CHATS_STORAGE = "uncensored_chats";
const THEME_STORAGE = "uncensored_theme";
const CURRENT_STORAGE = "uncensored_current_chat";
const THINKING_STORAGE = "uncensored_thinking";

const $ = (id) => document.getElementById(id);
const chatScroll = $("chatScroll");
const messagesEl = $("messages");
const emptyState = $("emptyState");
const input = $("input");
const sendBtn = $("sendBtn");
const stopBtn = $("stopBtn");
const scrollBottomBtn = $("scrollBottomBtn");

/* ---------------- icons ---------------- */
const ICON = {
  copy: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  regen: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>',
  avatar: '<svg viewBox="0 0 64 64" width="16" height="16"><path d="M14 16h36v24H34l-12 12V40h-8z" fill="#fff"/></svg>',
};

/* ---------------- storage helpers ---------------- */
function lsGet(key, fallback) {
  try { const v = localStorage.getItem(key); return v == null ? fallback : v; }
  catch { return fallback; }
}
function lsSet(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* private mode — just won't persist */ }
}
function getKey() { return lsGet(KEY_STORAGE, ""); }
function getServerUrl() { return lsGet(SERVER_STORAGE, "").trim(); }

/* Turn whatever the user pasted into an OpenAI-style base ending in /v1.
   Handles a missing scheme, trailing slashes, and a pasted ".../v1". */
function normalizeServerBase(raw) {
  let url = String(raw || "").trim().replace(/\s+/g, "").replace(/\/+$/, "");
  if (!url) return "";
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  /* tolerate a pasted full endpoint or ".../v1" */
  url = url.replace(/\/v1\/chat\/completions$/i, "").replace(/\/chat\/completions$/i, "");
  if (!/\/v1$/i.test(url)) url += "/v1";
  return url;
}
function isValidServerUrl(raw) {
  try {
    const parsed = new URL(normalizeServerBase(raw));
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !!parsed.hostname;
  } catch { return false; }
}

/* Which backend the next message will use. */
function getApiConfig() {
  const server = getServerUrl();
  if (server) {
    /* Never send a saved Malibu (mp_...) key to the user's own server:
       it needs no key, and the key would only leak into tunnel logs. */
    const key = getKey();
    /* Requests go to the proxy; the tunnel travels in X-Upstream-Base
       (origin only — the proxy appends /v1/chat/completions itself). */
    const upstream = normalizeServerBase(server).replace(/\/v1$/i, "");
    return { custom: true, base: DEFAULT_API_BASE, upstream, model: CUSTOM_MODEL,
             key: key && !key.startsWith("mp_") ? key : "" };
  }
  return { custom: false, base: DEFAULT_API_BASE, model: DEFAULT_MODEL, key: getKey() };
}
/* Ready to chat: own server needs no key; Malibu does. */
function isReady() {
  const cfg = getApiConfig();
  return cfg.custom || !!cfg.key;
}
function refreshSettingsUI() {
  const cfg = getApiConfig();
  const label = cfg.custom
    ? "Qwen3 8B Uncensored · your Kaggle server"
    : DEFAULT_MODEL + " · Malibu";
  $("modelPill").textContent = label;
  $("modelPill").title = cfg.custom ? cfg.upstream : "Model";
  $("modelNote").textContent = label;
  $("modeNote").textContent = cfg.custom
    ? "Runs on your Kaggle server"
    : "Your key stays in your browser";
  $("emptyNote").textContent = cfg.custom
    ? "No filters. No refusals. Running on your Kaggle server."
    : "No filters. No refusals. Your key stays in your browser.";
  $("keyDot").hidden = !isReady();
}
refreshSettingsUI();

/* ---------------- thinking toggle ----------------
   Default OFF = fast. Qwen3 honours /no_think and /think appended to the
   last user message (see apiMessages). The suffix is never shown in the
   UI bubble and never saved into chat history. */
let thinkingOn = lsGet(THINKING_STORAGE, "off") === "on";
function refreshThinkToggle() {
  const btn = $("thinkToggle");
  btn.setAttribute("aria-pressed", thinkingOn ? "true" : "false");
  $("thinkState").textContent = thinkingOn ? "On" : "Off";
  $("thinkHint").textContent = thinkingOn
    ? "Model thinks first · slower, deeper"
    : "Fast replies";
}
$("thinkToggle").addEventListener("click", () => {
  thinkingOn = !thinkingOn;
  lsSet(THINKING_STORAGE, thinkingOn ? "on" : "off");
  refreshThinkToggle();
  toast(thinkingOn
    ? "Thinking ON — replies will be slower but deeper."
    : "Thinking OFF — fast replies.");
  /* re-render so saved replies show/hide their thinking section to match;
     skip mid-generation, the streaming row would be wiped */
  if (!generating) renderMessages();
});
refreshThinkToggle();

/* ---------------- theme ---------------- */
$("themeBtn").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  document.documentElement.dataset.theme = next;
  lsSet(THEME_STORAGE, next);
});

/* ---------------- toast ---------------- */
let toastTimer = null;
function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
}

/* ---------------- copy ---------------- */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
function flashCopied(btn) {
  const original = btn.innerHTML;
  btn.innerHTML = ICON.check + "<span>Copied</span>";
  btn.classList.add("copied");
  setTimeout(() => { btn.innerHTML = original; btn.classList.remove("copied"); }, 1600);
}

/* ---------------- markdown, XSS-safe ----------------
   Everything is HTML-escaped first; only our own tags are added after.
   Code spans and links are pulled out to placeholders before emphasis
   rules run, so their contents are never re-processed. */
function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function renderInline(text) {
  const stash = [];
  const keep = (html) => "\u0000" + (stash.push(html) - 1) + "\u0000";
  let work = escapeHtml(text);
  // inline code
  work = work.replace(/`([^`\n]+)`/g, (_, code) => keep("<code>" + code + "</code>"));
  // images -> link with alt text (no remote loading)
  work = work.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g,
    (_, alt, url) => keep('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + (alt || url) + "</a>"));
  // links
  work = work.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_, label, url) => keep('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + "</a>"));
  // bare URLs
  work = work.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,
    (_, pre, url) => pre + keep('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + "</a>"));
  // emphasis
  work = work.replace(/\*\*\*([^*\n]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  work = work.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  work = work.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  work = work.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  work = work.replace(/(^|[^*\w])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  work = work.replace(/(^|[^_\w])_([^_\n]+)_/g, "$1<em>$2</em>");
  return work.replace(/\u0000(\d+)\u0000/g, (_, n) => stash[Number(n)]);
}

const RE_FENCE = /^```\s*([\w+-]*)\s*$/;
const RE_HEADING = /^(#{1,6})\s+(.*)$/;
const RE_HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const RE_QUOTE = /^\s{0,3}>\s?(.*)$/;
const RE_LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const RE_TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}
function tableAligns(sepLine) {
  return splitTableRow(sepLine).map((c) => {
    const left = c.startsWith(":"), right = c.endsWith(":");
    return left && right ? "center" : right ? "right" : "";
  });
}

function renderList(lines, start, baseIndent) {
  let i = start;
  let type = null;
  let html = "";
  while (i < lines.length) {
    const m = lines[i].match(RE_LIST);
    if (!m) break;
    const indent = m[1].replace(/\t/g, "  ").length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) break; // handled as child of previous item below
    const itemType = /^\d/.test(m[2]) ? "ol" : "ul";
    if (!type) { type = itemType; html += "<" + type + ">"; }
    else if (itemType !== type) break;
    let text = m[3];
    // task list checkbox
    text = text.replace(/^\[ \]\s+/, "☐ ").replace(/^\[[xX]\]\s+/, "☑ ");
    i++;
    // children: following lines indented deeper (nested list or continuation)
    let childHtml = "";
    while (i < lines.length) {
      const cm = lines[i].match(RE_LIST);
      const cIndent = cm ? cm[1].replace(/\t/g, "  ").length : -1;
      if (cm && cIndent > baseIndent) {
        const [nested, next] = renderList(lines, i, cIndent);
        childHtml += nested;
        i = next;
      } else if (!cm && lines[i].trim() !== "" && /^\s{2,}/.test(lines[i]) && !RE_FENCE.test(lines[i].trim())) {
        text += " " + lines[i].trim();
        i++;
      } else break;
    }
    html += "<li>" + renderInline(text) + childHtml + "</li>";
  }
  if (type) html += "</" + type + ">";
  return [html, i];
}

function isBlockStart(lines, i) {
  const line = lines[i];
  const t = line.trim();
  if (t === "") return true;
  if (RE_FENCE.test(t) || RE_HEADING.test(t) || RE_HR.test(line) || RE_QUOTE.test(line)) return true;
  if (RE_LIST.test(line)) return true;
  if (t.includes("|") && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1])) return true;
  return false;
}

function renderMarkdown(text) {
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (t === "") { i++; continue; }

    const fence = t.match(RE_FENCE);
    if (fence) {
      const lang = fence[1] || "code";
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) { buf.push(lines[i]); i++; }
      i++; // closing fence (or EOF while streaming)
      html += '<div class="code-block"><div class="code-head">' +
        '<span class="code-lang">' + escapeHtml(lang) + "</span>" +
        '<button class="code-copy" data-action="code-copy" aria-label="Copy code">' + ICON.copy + "<span>Copy</span></button>" +
        "</div><pre><code>" + escapeHtml(buf.join("\n")) + "</code></pre></div>";
      continue;
    }

    const heading = t.match(RE_HEADING);
    if (heading) {
      const level = Math.min(heading[1].length, 4);
      html += "<h" + level + ">" + renderInline(heading[2].replace(/\s+#+\s*$/, "")) + "</h" + level + ">";
      i++;
      continue;
    }

    if (RE_HR.test(line)) { html += "<hr>"; i++; continue; }

    if (RE_QUOTE.test(line)) {
      const buf = [];
      while (i < lines.length && RE_QUOTE.test(lines[i])) {
        buf.push(lines[i].match(RE_QUOTE)[1]);
        i++;
      }
      html += "<blockquote>" + renderMarkdown(buf.join("\n")) + "</blockquote>";
      continue;
    }

    if (t.includes("|") && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1])) {
      const head = splitTableRow(line);
      const aligns = tableAligns(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const cell = (tag, value, idx) =>
        "<" + tag + (aligns[idx] ? ' align="' + aligns[idx] + '"' : "") + ">" +
        renderInline(value || "") + "</" + tag + ">";
      html += '<div class="table-wrap"><table><thead><tr>' +
        head.map((c, idx) => cell("th", c, idx)).join("") + "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + head.map((_, idx) => cell("td", r[idx], idx)).join("") + "</tr>").join("") +
        "</tbody></table></div>";
      continue;
    }

    if (RE_LIST.test(line)) {
      const indent = line.match(RE_LIST)[1].replace(/\t/g, "  ").length;
      const [listHtml, next] = renderList(lines, i, indent);
      html += listHtml;
      i = next;
      continue;
    }

    // paragraph: collect until blank line or another block
    const buf = [t];
    i++;
    while (i < lines.length && !isBlockStart(lines, i)) { buf.push(lines[i].trim()); i++; }
    html += "<p>" + buf.map(renderInline).join("<br>") + "</p>";
  }
  return html || "<p></p>";
}

/* ---------------- thinking blocks ----------------
   Qwen3 replies can start with <think>...</think> before the answer.
   Split that out so it can be hidden (Thinking OFF) or shown in a
   collapsible section (Thinking ON). Handles a still-streaming reply
   where the closing tag has not arrived yet. */
function splitThink(content) {
  let text = String(content || "");
  const thinks = [];
  text = text.replace(/<think>([\s\S]*?)<\/think>/g, (_, inner) => {
    if (inner.trim()) thinks.push(inner.trim());
    return "";
  });
  let thinkingOpen = false;
  const openAt = text.indexOf("<think>");
  if (openAt !== -1) {
    const inner = text.slice(openAt + "<think>".length);
    if (inner.trim()) thinks.push(inner.trim());
    text = text.slice(0, openAt);
    thinkingOpen = true;
  }
  return { think: thinks.join("\n\n"), answer: text.replace(/^\s+/, ""), thinkingOpen };
}

/* HTML for an assistant reply, honouring the Thinking toggle.
   While streaming, the thinking section stays open so progress is visible;
   in a saved message it is a closed <details> the user can expand. */
function renderAssistantHtml(content, streaming) {
  const { think, answer } = splitThink(content);
  let html = "";
  if (thinkingOn && think) {
    html += '<details class="think-box"' + (streaming ? " open" : "") + ">" +
      "<summary>Thinking</summary>" +
      '<div class="think-body md">' + renderMarkdown(think) + "</div></details>";
  }
  if (answer.trim()) {
    html += renderMarkdown(answer);
  } else if (streaming && think) {
    /* model is still thinking, no answer yet — say so instead of a blank */
    html += '<div class="think-waiting">Thinking…</div>';
  }
  return html;
}

/* ---------------- chats state ---------------- */
let chats = [];
try { chats = JSON.parse(lsGet(CHATS_STORAGE, "[]")) || []; } catch { chats = []; }
if (!Array.isArray(chats)) chats = [];
let currentId = null;
let generating = false;
let abortController = null;
let stickToBottom = true;

function currentChat() { return chats.find((c) => c.id === currentId) || null; }
function currentMessages() { const c = currentChat(); return c ? c.messages : []; }

function saveChats() {
  chats = chats.slice(0, 50);
  lsSet(CHATS_STORAGE, JSON.stringify(chats));
}
function ensureChat(firstText) {
  let chat = currentChat();
  if (!chat) {
    chat = {
      id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      title: firstText.trim().replace(/\s+/g, " ").slice(0, 42) || "New chat",
      ts: Date.now(),
      messages: [],
    };
    chats.unshift(chat);
    setCurrent(chat.id);
  }
  return chat;
}
function setCurrent(id) {
  currentId = id;
  lsSet(CURRENT_STORAGE, id);
}
function touchChat() {
  const chat = currentChat();
  if (!chat) return;
  chat.ts = Date.now();
  chats.sort((a, b) => b.ts - a.ts);
  saveChats();
  renderChatList();
  $("chatTitle").textContent = chat.title;
}

/* ---------------- sidebar ---------------- */
const sidebar = $("sidebar");
const sidebarBackdrop = $("sidebarBackdrop");
function openSidebar() { sidebar.classList.add("open"); sidebarBackdrop.hidden = false; }
function closeSidebar() { sidebar.classList.remove("open"); sidebarBackdrop.hidden = true; }
$("menuBtn").addEventListener("click", openSidebar);
$("closeSidebarBtn").addEventListener("click", closeSidebar);
sidebarBackdrop.addEventListener("click", closeSidebar);

function renderChatList() {
  const list = $("chatList");
  list.innerHTML = "";
  if (!chats.length) {
    const div = document.createElement("div");
    div.className = "chat-list-empty";
    div.textContent = "No chats yet. Your chats are saved on this device.";
    list.appendChild(div);
    return;
  }
  for (const chat of chats) {
    const item = document.createElement("div");
    item.className = "chat-item" + (chat.id === currentId ? " active" : "");
    item.setAttribute("role", "button");
    item.tabIndex = 0;
    const title = document.createElement("span");
    title.className = "chat-item-title";
    title.textContent = chat.title;
    const del = document.createElement("button");
    del.className = "chat-item-del";
    del.setAttribute("aria-label", "Delete chat");
    del.title = "Delete chat";
    del.innerHTML = ICON.trash;
    del.addEventListener("click", (e) => { e.stopPropagation(); deleteChat(chat.id); });
    item.appendChild(title);
    item.appendChild(del);
    item.addEventListener("click", () => { selectChat(chat.id); closeSidebar(); });
    item.addEventListener("keydown", (e) => { if (e.key === "Enter") { selectChat(chat.id); closeSidebar(); } });
    list.appendChild(item);
  }
}
function deleteChat(id) {
  if (generating && id === currentId && abortController) abortController.abort();
  chats = chats.filter((c) => c.id !== id);
  saveChats();
  if (id === currentId) { setCurrent(null); renderMessages(); }
  renderChatList();
  toast("Chat deleted.");
}
function selectChat(id) {
  if (generating && abortController) abortController.abort();
  setCurrent(id);
  renderChatList();
  renderMessages();
  scrollToBottom(true);
}

/* ---------------- message rendering ---------------- */
function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
function actionBtn(action, idx, icon, label) {
  return '<button class="action-btn" data-action="' + action + '" data-idx="' + idx +
    '" aria-label="' + label + '" title="' + label + '">' + icon +
    (label ? "<span>" + label + "</span>" : "") + "</button>";
}

function messageEl(msg, idx, isLast) {
  const row = document.createElement("div");
  row.className = "msg " + msg.role;
  row.dataset.idx = idx;
  if (msg.role === "user") {
    const wrap = document.createElement("div");
    wrap.className = "user-wrap";
    const bubble = document.createElement("div");
    bubble.className = "user-bubble";
    bubble.textContent = msg.content;
    const actions = document.createElement("div");
    actions.className = "msg-actions";
    actions.innerHTML =
      actionBtn("copy", idx, ICON.copy, "") +
      actionBtn("edit", idx, ICON.edit, "") +
      '<span class="msg-time">' + fmtTime(msg.ts) + "</span>";
    wrap.appendChild(bubble);
    wrap.appendChild(actions);
    row.appendChild(wrap);
  } else {
    const inner = document.createElement("div");
    inner.className = "assistant-row";
    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.innerHTML = ICON.avatar;
    const body = document.createElement("div");
    body.className = "assistant-body";
    const name = document.createElement("div");
    name.className = "assistant-name";
    name.textContent = "Uncensored AI";
    const content = document.createElement("div");
    content.className = "msg-content md";
    content.innerHTML = renderAssistantHtml(msg.content, false);
    const actions = document.createElement("div");
    actions.className = "msg-actions";
    actions.innerHTML =
      actionBtn("copy", idx, ICON.copy, "Copy") +
      (isLast ? actionBtn("regen", idx, ICON.regen, "Regenerate") : "") +
      '<span class="msg-time">' + fmtTime(msg.ts) + "</span>";
    body.appendChild(name);
    body.appendChild(content);
    body.appendChild(actions);
    inner.appendChild(avatar);
    inner.appendChild(body);
    row.appendChild(inner);
  }
  return row;
}

function renderMessages() {
  const msgs = currentMessages();
  messagesEl.innerHTML = "";
  emptyState.hidden = msgs.length > 0;
  const chat = currentChat();
  $("chatTitle").textContent = chat ? chat.title : "New chat";
  msgs.forEach((msg, idx) => {
    messagesEl.appendChild(messageEl(msg, idx, idx === msgs.length - 1 && msg.role === "assistant"));
  });
}

/* streaming / error rows (transient, not saved) */
function addTransientRow(kind) {
  emptyState.hidden = true;
  const row = document.createElement("div");
  row.className = "msg assistant" + (kind === "error" ? " error" : "");
  row.innerHTML =
    '<div class="assistant-row"><div class="avatar">' + ICON.avatar + "</div>" +
    '<div class="assistant-body"><div class="assistant-name">Uncensored AI</div>' +
    '<div class="msg-content md"></div><div class="msg-actions"></div></div></div>';
  messagesEl.appendChild(row);
  return row;
}

/* ---------------- scrolling ---------------- */
function nearBottom() {
  return chatScroll.scrollHeight - chatScroll.scrollTop - chatScroll.clientHeight < 160;
}
function scrollToBottom(force) {
  if (force || stickToBottom) chatScroll.scrollTop = chatScroll.scrollHeight;
  updateScrollBtn();
}
function updateScrollBtn() {
  scrollBottomBtn.hidden = nearBottom();
}
chatScroll.addEventListener("scroll", () => {
  stickToBottom = nearBottom();
  updateScrollBtn();
});
scrollBottomBtn.addEventListener("click", () => {
  stickToBottom = true;
  chatScroll.scrollTo({ top: chatScroll.scrollHeight, behavior: "smooth" });
});

/* ---------------- settings modal ---------------- */
const modal = $("settingsModal");
const serverInput = $("serverInput");
const keyInput = $("keyInput");
const keyStatus = $("keyStatus");
function openSettings(message) {
  serverInput.value = getServerUrl();
  keyInput.value = getKey();
  const saved = getServerUrl()
    ? "Your Kaggle server is saved on this device."
    : getKey() ? "A key is saved on this device." : "";
  keyStatus.textContent = message || saved;
  keyStatus.className = "key-status" + (message ? " bad" : saved ? " ok" : "");
  modal.hidden = false;
  setTimeout(() => {
    serverInput.focus();
    try { serverInput.setSelectionRange(0, 0); } catch { /* older browsers */ }
    serverInput.scrollLeft = 0;
  }, 60);
}
function closeSettings() { modal.hidden = true; }
$("settingsBtn").addEventListener("click", () => openSettings());
$("closeSettingsBtn").addEventListener("click", closeSettings);
modal.addEventListener("click", (e) => { if (e.target === modal) closeSettings(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeSettings(); closeSidebar(); }
});
$("saveKeyBtn").addEventListener("click", () => {
  const server = serverInput.value.trim().replace(/\/+$/, "");
  const key = keyInput.value.trim();
  if (server && !isValidServerUrl(server)) {
    keyStatus.textContent = "That Server URL does not look right. Paste the full https://xxxx.trycloudflare.com link from Kaggle.";
    keyStatus.className = "key-status bad";
    return;
  }
  if (!server && !key) {
    keyStatus.textContent = "Add your Server URL, or paste a Malibu API key.";
    keyStatus.className = "key-status bad";
    return;
  }
  lsSet(SERVER_STORAGE, server || null);
  lsSet(KEY_STORAGE, key || null);
  refreshSettingsUI();
  if (server) {
    keyStatus.textContent = "Saved. Chat now uses your Kaggle server (Qwen3 8B Uncensored).";
    keyStatus.className = "key-status ok";
  } else if (!key.startsWith("mp_")) {
    keyStatus.textContent = "That does not look like a Malibu key (it should start with mp_). Saved anyway — check it if chat fails.";
    keyStatus.className = "key-status bad";
  } else {
    keyStatus.textContent = "Key saved on this device.";
    keyStatus.className = "key-status ok";
  }
  setTimeout(closeSettings, 900);
});
$("removeKeyBtn").addEventListener("click", () => {
  lsSet(SERVER_STORAGE, null);
  lsSet(KEY_STORAGE, null);
  serverInput.value = "";
  keyInput.value = "";
  refreshSettingsUI();
  keyStatus.textContent = "Server URL and key removed from this device.";
  keyStatus.className = "key-status";
});

/* ---------------- API ---------------- */
function friendlyError(status, bodyText, custom) {
  const tag = " (HTTP " + status + ")";
  let detail = "";
  try {
    const parsed = JSON.parse(bodyText);
    detail = (parsed && parsed.error && parsed.error.message) || (parsed && parsed.message) || "";
  } catch { /* ignore */ }
  if (custom) {
    if (status === 503 && /busy/i.test(detail))
      return detail + tag;
    if (status === 401 || status === 403)
      return "Your server rejected the API key. Open settings (top right) and check the key — or clear it if your server does not need one." + tag;
    if (status === 429)
      return "Your server is busy right now. Wait a bit and try again." + tag;
    if (status === 404)
      return "Your server answered, but the chat address was not found. Check the Server URL in settings (top right) — paste the fresh tunnel link from Kaggle." + tag;
    if (status === 502 || status === 503 || status === 504 || status === 524)
      return "The tunnel to your Kaggle server timed out or dropped. The notebook may still be running — wait a few seconds and tap Retry. Shorter chats and Thinking OFF reply faster." + tag;
    if (status >= 500)
      return (detail || "Your Kaggle server had a problem. Check the notebook is still running, then try again.") + tag;
  }
  if (status === 401 || status === 403)
    return "Your API key was rejected. Open settings (top right) and check the key." + tag;
  if (status === 429)
    return "Rate limit reached. The free pool may be busy or today's free quota is used up. Wait a bit and try again." + tag;
  if (status === 404)
    return "The model was not found on the API. The free model may have changed — check malibu.tech/console." + tag;
  if (status >= 500)
    return (detail || "The API server had a problem. Try again in a minute.") + tag;
  return "Something went wrong (error " + status + ")." + (detail ? " " + detail : " Try again.");
}

function apiMessages() {
  /* Own Kaggle server: send less history. Prompt processing on a T4 is
     the slow part, and a long history is what pushes a reply past the
     tunnel's patience. Malibu keeps the longer memory. */
  const msgs = currentMessages().slice(getApiConfig().custom ? -10 : -20);
  let lastUser = -1;
  msgs.forEach((m, i) => { if (m.role === "user") lastUser = i; });
  return msgs.map((m, i) => {
    if (m.role === "assistant") {
      /* never send old thinking back — it wastes context */
      return { role: m.role, content: splitThink(m.content).answer || m.content };
    }
    if (i === lastUser) {
      /* Qwen3 switch: /no_think = fast, /think = think first.
         Harmless on models that ignore it (e.g. Malibu). */
      return { role: m.role, content: m.content + (thinkingOn ? " /think" : " /no_think") };
    }
    return { role: m.role, content: m.content };
  });
}
/* Errors are thrown as {kind:"http",status,body} | {kind:"network",message}
   | {kind:"timeout",seconds} | {kind:"bad-response",status}.
   A user Stop stays a plain AbortError so it is never shown as a failure. */
function networkError(err) {
  return { kind: "network", message: (err && err.message) || "Failed to fetch" };
}

async function callApi(stream, signal) {
  const cfg = getApiConfig();
  const headers = { "Content-Type": "application/json" };
  if (cfg.custom && cfg.upstream) headers["X-Upstream-Base"] = cfg.upstream;
  if (cfg.key) headers["Authorization"] = "Bearer " + cfg.key;
  try {
    return await fetch(cfg.base + "/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({ model: cfg.model, messages: apiMessages(), stream: !!stream }),
      signal,
    });
  } catch (err) {
    if (err && err.name === "AbortError") throw err;
    throw networkError(err);
  }
}

/* Run fn(signal) with a hard timeout, while still honouring the user's
   Stop button (outerSignal). Timeout and Stop stay distinguishable. */
async function withTimeout(outerSignal, timeoutMs, fn) {
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  if (outerSignal) {
    if (outerSignal.aborted) controller.abort();
    else outerSignal.addEventListener("abort", onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    return await fn(controller.signal);
  } catch (err) {
    if (timedOut) throw { kind: "timeout", seconds: Math.round(timeoutMs / 1000) };
    throw err;
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener("abort", onOuterAbort);
  }
}

async function streamReply(contentEl, signal, onDelta) {
  /* Idle timeout, not a total timeout: abort only if no bytes arrive
     for STREAM_IDLE_TIMEOUT_MS. The timer starts with the request (so
     a server that never sends the first token also trips it) and is
     reset on every chunk. The user's Stop (outer signal) still aborts
     immediately and stays a plain AbortError. */
  const controller = new AbortController();
  let idleTimedOut = false;
  let idleTimer = null;
  const armIdleTimer = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { idleTimedOut = true; controller.abort(); },
                           STREAM_IDLE_TIMEOUT_MS);
  };
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onOuterAbort, { once: true });
  }
  let full = "";
  try {
    armIdleTimer();
    const res = await callApi(true, controller.signal);
    if (!res.ok) throw { kind: "http", status: res.status, body: await res.text().catch(() => "") };
    if (!res.body || !res.body.getReader) throw { kind: "bad-response", status: res.status };
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let rafPending = false;
    const paint = () => {
      rafPending = false;
      contentEl.innerHTML = renderAssistantHtml(full, true);
      contentEl.classList.add("stream-cursor");
      scrollToBottom(false);
    };
    for (;;) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (idleTimedOut) throw { kind: "idle-timeout", seconds: Math.round(STREAM_IDLE_TIMEOUT_MS / 1000) };
        if (err && err.name === "AbortError") throw err;
        throw networkError(err);
      }
      const { done, value } = chunk;
      if (done) break;
      armIdleTimer(); /* bytes are flowing — long replies may run as long as they need */
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") continue;
        let json;
        try {
          json = JSON.parse(data);
        } catch { continue; /* partial JSON line — ignore */ }
        if (json && json.error) {
          /* Older servers sent busy/generation errors as an SSE chunk
             with HTTP 200. Surface the message instead of returning an
             empty reply. */
          const code = Number(json.error.code || json.error.status) || 500;
          throw {
            kind: "sse-error",
            status: code,
            message: json.error.message || "The server sent an error.",
            body: JSON.stringify(json),
          };
        }
        const delta = (json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content) || "";
        if (delta) {
          full += delta;
          if (onDelta) onDelta(full);
          if (!rafPending) { rafPending = true; requestAnimationFrame(paint); }
        }
      }
    }
    contentEl.classList.remove("stream-cursor");
    return full;
  } catch (err) {
    contentEl.classList.remove("stream-cursor");
    if (idleTimedOut && !(err && err.kind === "idle-timeout"))
      throw { kind: "idle-timeout", seconds: Math.round(STREAM_IDLE_TIMEOUT_MS / 1000) };
    throw err;
  } finally {
    clearTimeout(idleTimer);
    if (signal) signal.removeEventListener("abort", onOuterAbort);
  }
}

async function plainReply(signal, timeoutMs) {
  return withTimeout(signal, timeoutMs || PLAIN_TIMEOUT_MS, async (sig) => {
    const res = await callApi(false, sig);
    if (!res.ok) throw { kind: "http", status: res.status, body: await res.text().catch(() => "") };
    let json;
    try {
      json = await res.json();
    } catch (err) {
      if (err && err.name === "AbortError") throw err;
      throw { kind: "bad-response", status: res.status };
    }
    if (json && json.error) {
      throw {
        kind: "sse-error",
        status: Number(json.error.code || json.error.status) || res.status,
        message: json.error.message || "The server sent an error.",
        body: JSON.stringify(json),
      };
    }
    return (json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || "";
  });
}

function isBusy503(err) {
  return !!err && err.status === 503 &&
    (err.kind === "http" || err.kind === "sse-error");
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error("Aborted");
      err.name = "AbortError";
      reject(err);
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

/* Generate a reply for the current chat (last message must be the user's). */
async function generate() {
  if (generating) return;
  generating = true;
  abortController = new AbortController();
  sendBtn.hidden = true;
  stopBtn.hidden = false;
  stickToBottom = true;

  const row = addTransientRow("assistant");
  const contentEl = row.querySelector(".msg-content");
  const cfg = getApiConfig();
  let waitNoteOverride = "";
  const showWaiting = (noteText) => {
    waitNoteOverride = noteText || "";
    contentEl.innerHTML =
      '<span class="typing"><span></span><span></span><span></span></span>' +
      ((cfg.custom || noteText) ? '<div class="wait-note"></div>' : "");
    const note = contentEl.querySelector(".wait-note");
    if (note && noteText) note.textContent = noteText;
  };
  showWaiting();
  scrollToBottom(true);

  /* The first token from a T4 can take a while on a big prompt.
     A counting wait note proves the page is alive, not stuck; once
     tokens stream in, the note is replaced by the reply itself. */
  let waitTimer = null;
  if (cfg.custom) {
    const started = Date.now();
    const tick = () => {
      const note = contentEl.querySelector(".wait-note");
      if (!note) return;
      if (waitNoteOverride) {
        note.textContent = waitNoteOverride;
        return;
      }
      const secs = Math.round((Date.now() - started) / 1000);
      note.textContent = secs < 8
        ? "Waiting for your server…"
        : "Waiting for your server… " + secs + "s. The reply will stream in once it starts — keep this page open.";
    };
    tick();
    waitTimer = setInterval(tick, 1000);
  }

  let reply = "";
  let partialRaw = "";
  try {
    /* Stream first in BOTH modes. Custom mode reaches the Kaggle tunnel
       through the proxy (X-Upstream-Base), so tokens render as they
       arrive and a long reply has no total timeout — only the 60s
       no-bytes idle timeout in streamReply. */
    const attemptOnce = async () => {
      try {
        return await streamReply(contentEl, abortController.signal, (full) => { partialRaw = full; });
      } catch (err) {
        if (err && err.name === "AbortError") throw err;
        if (partialRaw.trim()) throw err; /* tokens already shown — no silent restart */
        if (isBusy503(err)) throw err; /* handled by the timed retry below */
        if (err && (err.kind === "http" || err.kind === "sse-error") &&
            (err.status === 401 || err.status === 403 || err.status === 404 || err.status === 429)) throw err;
        /* Streaming failed before the first token (network cut, idle
           timeout, tunnel 5xx, odd response): one plain retry, still
           through the proxy in custom mode. */
        showWaiting();
        return plainReply(abortController.signal, PLAIN_TIMEOUT_MS);
      }
    };

    try {
      reply = await attemptOnce();
    } catch (err) {
      if (!isBusy503(err) || partialRaw.trim()) throw err;
      /* Server is generating another reply: wait, then retry once. */
      showWaiting("Server busy, retrying...");
      await sleepAbortable(10000, abortController.signal);
      partialRaw = "";
      showWaiting();
      reply = await attemptOnce();
    }
    if (!reply.trim()) reply = "(The model sent an empty reply. Try again.)";
    else if (!splitThink(reply).answer.trim())
      reply += "\n\n(The model only thought and sent no answer. Try again.)";
    currentChat().messages.push({ role: "assistant", content: reply, ts: Date.now() });
    touchChat();
    row.remove();
    renderMessages();
  } catch (err) {
    row.remove();
    if (partialRaw.trim() && err && err.name !== "AbortError" && err.kind !== "http") {
      /* Tokens were already on screen when the stream died — keep what
         arrived instead of replacing it with a bare error. */
      const kept = splitThink(partialRaw).answer.trim()
        ? partialRaw + (err.kind === "sse-error"
            ? "\n\n(Server error: " + (err.message || "generation failed") + ")"
            : "\n\n(Reply stopped early — the connection dropped.)")
        : partialRaw + "\n\n(Stopped while the model was thinking.)";
      currentChat().messages.push({ role: "assistant", content: kept, ts: Date.now() });
      touchChat();
      renderMessages();
      toast(err.kind === "idle-timeout"
        ? "Server stopped sending — partial reply kept."
        : err.kind === "sse-error"
          ? "Server error — partial reply kept."
          : "Connection dropped — partial reply kept.");
    } else if (err && err.name === "AbortError") {
      if (partialRaw.trim()) {
        const kept = splitThink(partialRaw).answer.trim()
          ? partialRaw
          : partialRaw + "\n\n(Stopped while the model was thinking.)";
        currentChat().messages.push({ role: "assistant", content: kept, ts: Date.now() });
        touchChat();
        renderMessages();
      }
      toast("Stopped.");
    } else {
      const custom = cfg.custom;
      let msg;
      if (err && (err.kind === "http" || err.kind === "sse-error")) {
        msg = friendlyError(err.status, err.body || "", custom);
      } else if (err && err.kind === "idle-timeout") {
        msg = custom
          ? "Your server stopped sending the reply (no data for " + err.seconds + " seconds). " +
            "Check the Kaggle notebook is still running, then tap Retry."
          : "The API stopped sending the reply (no data for " + err.seconds + " seconds). Try again.";
      } else if (err && err.kind === "timeout") {
        msg = custom
          ? "Your server took too long to reply (over " + err.seconds + " seconds). " +
            "It may still be generating — wait a bit, then tap Retry. " +
            "Thinking OFF and a new chat reply much faster."
          : "The API took too long to reply (over " + err.seconds + " seconds). Try again.";
      } else if (err && err.kind === "bad-response") {
        msg = "The server answered but the reply could not be read (HTTP " +
          (err.status || "?") + "). Tap Retry.";
      } else {
        /* network: fetch itself failed — server down, wrong/old tunnel URL,
           CORS, or the tunnel dropped the connection mid-reply */
        msg = custom
          ? "Could not reach your server (network error). Check the Kaggle notebook " +
            "is still running and the Server URL in settings is the fresh tunnel link, then tap Retry."
          : "Could not reach the API (network error). Check your internet connection and try again.";
      }
      const errRow = addTransientRow("error");
      errRow.querySelector(".msg-content").innerHTML = renderMarkdown(msg);
      errRow.querySelector(".msg-actions").innerHTML =
        '<button class="action-btn" data-action="retry">' + ICON.regen + "<span>Retry</span></button>";
    }
  } finally {
    if (waitTimer) clearInterval(waitTimer);
    generating = false;
    abortController = null;
    stopBtn.hidden = true;
    sendBtn.hidden = false;
    updateSendState();
    scrollToBottom(false);
    input.focus();
  }
}

function send(text) {
  const prompt = text.trim();
  if (!prompt || generating) return;
  if (!isReady()) {
    openSettings("Add your Server URL (or a Malibu API key) first, then send again.");
    return;
  }
  const chat = ensureChat(prompt);
  chat.messages.push({ role: "user", content: prompt, ts: Date.now() });
  touchChat();
  renderMessages();
  scrollToBottom(true);
  generate();
}

/* ---------------- message actions (delegated) ---------------- */
messagesEl.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  const idx = Number(btn.dataset.idx);

  if (action === "code-copy") {
    const code = btn.closest(".code-block").querySelector("code").textContent;
    if (await copyText(code)) flashCopied(btn);
    else toast("Copy failed.");
    return;
  }
  if (action === "retry") {
    btn.closest(".msg").remove();
    generate();
    return;
  }
  const msg = currentMessages()[idx];
  if (!msg) return;
  if (action === "copy") {
    /* copy the answer only, without any <think> block */
    const text = msg.role === "assistant"
      ? (splitThink(msg.content).answer || msg.content)
      : msg.content;
    if (await copyText(text)) flashCopied(btn);
    else toast("Copy failed.");
  } else if (action === "regen") {
    if (generating) return;
    const chat = currentChat();
    chat.messages = chat.messages.slice(0, idx); // drop this assistant reply
    touchChat();
    renderMessages();
    scrollToBottom(true);
    generate();
  } else if (action === "edit") {
    if (generating) return;
    startEdit(idx);
  }
});

function startEdit(idx) {
  const msg = currentMessages()[idx];
  const row = messagesEl.querySelector('.msg[data-idx="' + idx + '"]');
  if (!row || !msg) return;
  const wrap = row.querySelector(".user-wrap");
  wrap.innerHTML = "";
  const box = document.createElement("div");
  box.className = "edit-box";
  const ta = document.createElement("textarea");
  ta.value = msg.content;
  ta.rows = Math.min(8, Math.max(2, msg.content.split("\n").length + 1));
  const actions = document.createElement("div");
  actions.className = "edit-actions";
  const cancel = document.createElement("button");
  cancel.className = "btn btn-ghost";
  cancel.textContent = "Cancel";
  const save = document.createElement("button");
  save.className = "btn btn-primary";
  save.textContent = "Save & send";
  actions.appendChild(cancel);
  actions.appendChild(save);
  box.appendChild(ta);
  box.appendChild(actions);
  wrap.appendChild(box);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  cancel.addEventListener("click", renderMessages);
  save.addEventListener("click", () => {
    const text = ta.value.trim();
    if (!text) { toast("Message is empty."); return; }
    if (!isReady()) { openSettings("Add your Server URL (or a Malibu API key) first."); return; }
    const chat = currentChat();
    chat.messages = chat.messages.slice(0, idx);
    chat.messages.push({ role: "user", content: text, ts: Date.now() });
    touchChat();
    renderMessages();
    scrollToBottom(true);
    generate();
  });
}

/* ---------------- composer ---------------- */
function updateSendState() {
  sendBtn.disabled = generating || !input.value.trim();
}
function autoGrow() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 170) + "px";
}
input.addEventListener("input", () => { autoGrow(); updateSendState(); });
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    submit();
  }
});
function submit() {
  const text = input.value;
  if (!text.trim() || generating) return;
  if (!isReady()) { send(text); return; } // opens settings, keeps the text
  input.value = "";
  autoGrow();
  updateSendState();
  send(text);
}
sendBtn.addEventListener("click", submit);
stopBtn.addEventListener("click", () => { if (abortController) abortController.abort(); });

function newChat() {
  if (generating && abortController) abortController.abort();
  setCurrent(null);
  renderChatList();
  renderMessages();
  input.value = "";
  autoGrow();
  updateSendState();
  closeSidebar();
  input.focus();
}
$("newChatBtn").addEventListener("click", newChat);
$("sidebarNewChatBtn").addEventListener("click", newChat);

document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    input.value = chip.dataset.prompt || "";
    autoGrow();
    updateSendState();
    submit();
  });
});

/* ---------------- init ---------------- */
const savedCurrent = lsGet(CURRENT_STORAGE, null);
if (savedCurrent && chats.some((c) => c.id === savedCurrent)) currentId = savedCurrent;
renderChatList();
renderMessages();
updateSendState();
if (!isReady()) {
  setTimeout(() => toast("Tap the gear (top right) to add your Kaggle Server URL."), 700);
}
