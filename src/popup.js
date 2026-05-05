"use strict";

const $ = id => document.getElementById(id);

// ── Views ──────────────────────────────────────────────────────────────────────
const VIEWS = ["v-idle","v-loading","v-result","v-error","v-settings"];
function showView(id) {
  VIEWS.forEach(v => {
    const el = $(v);
    el.classList.toggle("hidden", v !== id);
    el.classList.toggle("active", v === id);
  });
}

// ── Elements ───────────────────────────────────────────────────────────────────
const el = {
  pgTitle:      $("page-title"),
  pgUrl:        $("page-url"),
  pgFavicon:    $("page-favicon"),
  cacheDot:     $("cache-dot"),
  aiDot:        $("ai-dot"),
  summarizeBtn: $("summarize-btn"),
  loadingMsg:   $("loading-msg"),
  progressBar:  $("progress-bar"),
  headline:     $("result-headline"),
  bulletList:   $("bullet-list"),
  insightsGrid: $("insights-grid"),
  rReadtime:    $("r-readtime"),
  rWords:       $("r-words"),
  rType:        $("r-type"),
  rSentiment:   $("r-sentiment"),
  copyBtn:      $("copy-btn"),
  highlightBtn: $("highlight-btn"),
  newBtn:       $("new-btn"),
  retryBtn:     $("retry-btn"),
  errMsg:       $("err-msg"),
  settingsBtn:  $("settings-btn"),
  backBtn:      $("back-btn"),
  keyInput:     $("key-input"),
  eyeBtn:       $("eye-btn"),
  saveBtn:      $("save-btn"),
  removeBtn:    $("remove-btn"),
  clearCacheBtn:$("clear-cache-btn"),
  keyStatus:    $("key-status"),
  keyHint:      $("key-hint"),
};

// ── State ──────────────────────────────────────────────────────────────────────
let currentTab  = null;
let summary     = null;
let highlighted = false;
let pTimer      = null;

const STEPS = [
  [0,  "Fetching page content…"],
  [20, "Extracting text…"],
  [45, "Sending to AI…"],
  [70, "Processing summary…"],
  [88, "Almost done…"],
];

// ── Boot ───────────────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
  await initTab();
  await loadKeyStatus();
  bindEvents();
});

async function initTab() {
  try {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = t;
    el.pgTitle.textContent = truncate(t.title || "Untitled", 54);
    el.pgUrl.textContent   = fmtUrl(t.url || "");
    if ((t.url || "").startsWith("http")) {
      const img = new Image();
      img.onload = () => { el.pgFavicon.innerHTML = ""; el.pgFavicon.appendChild(img); };
      img.src = `https://www.google.com/s2/favicons?sz=32&domain=${new URL(t.url).hostname}`;
    }
    if (!(t.url || "").startsWith("http")) {
      el.summarizeBtn.disabled = true;
      el.summarizeBtn.textContent = "Not available on this page";
    }
  } catch (_) {
    el.pgTitle.textContent = "Unknown page";
  }
}

async function loadKeyStatus() {
  const { key } = await bg({ type: "GET_KEY" });
  el.aiDot.classList.toggle("active", !!key);
  if (key) {
    el.keyInput.value = key;
    setKeyStatus("ok", "✓ Gemini key saved — AI mode active");
    el.keyHint.classList.add("hidden");
  } else {
    setKeyStatus("", "");
  }
}

// ── Events ─────────────────────────────────────────────────────────────────────
function bindEvents() {
  el.summarizeBtn.addEventListener("click", onSummarise);
  el.retryBtn    .addEventListener("click", onSummarise);
  el.newBtn      .addEventListener("click", () => { clearHighlightsUI(); summary = null; showView("v-idle"); });
  el.copyBtn     .addEventListener("click", onCopy);
  el.highlightBtn.addEventListener("click", onHighlight);
  el.settingsBtn .addEventListener("click", () => showView("v-settings"));
  el.backBtn     .addEventListener("click", () => showView("v-idle"));
  el.eyeBtn      .addEventListener("click", () => { el.keyInput.type = el.keyInput.type === "password" ? "text" : "password"; });
  el.saveBtn     .addEventListener("click", onSaveKey);
  el.removeBtn   .addEventListener("click", onRemoveKey);
  el.clearCacheBtn.addEventListener("click", onClearCache);
  el.keyInput    .addEventListener("keydown", e => { if (e.key === "Enter") onSaveKey(); });
}

// ── Summarise ──────────────────────────────────────────────────────────────────
async function onSummarise() {
  if (!currentTab) return;
  showView("v-loading");
  startProgress();

  try {
    // DOM text extraction
    let pageText = "";
    try {
      await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: ["src/content.js"] });
      const r = await chrome.tabs.sendMessage(currentTab.id, { type: "EXTRACT_TEXT" });
      if (r?.ok) pageText = r.text || "";
    } catch (_) {}

    const result = await bg({ type: "SUMMARIZE", url: currentTab.url, pageText, pageTitle: currentTab.title });
    stopProgress(100);
    await sleep(150);

    if (!result?.ok) throw new Error(result?.error || "Summarisation failed.");
    summary = result.data;
    renderResult(summary);
    showView("v-result");
  } catch (e) {
    stopProgress(0);
    el.errMsg.textContent = e.message || "Something went wrong.";
    showView("v-error");
  }
}

// ── Render ─────────────────────────────────────────────────────────────────────
function renderResult(s) {
  el.headline.textContent = s.headline || "Summary";

  el.rReadtime.textContent  = `⏱ ${s.readTime || 1}m`;
  el.rWords.textContent     = `${(s.wordCount || 0).toLocaleString()} words`;
  el.rType.textContent      = cap(s.type || "article");
  el.rSentiment.textContent = { positive:" Positive", negative:" Negative", neutral:" Neutral", mixed:" Mixed" }[s.sentiment] || " Neutral";
  el.rSentiment.className   = `meta-chip chip-${s.sentiment || "neutral"}`;

  el.cacheDot.classList.toggle("hidden", !s.cached);

  el.bulletList.innerHTML = "";
  (s.bullets || []).forEach((b, i) => {
    const li = document.createElement("li");
    li.textContent = b;
    li.style.animationDelay = `${i * 60}ms`;
    el.bulletList.appendChild(li);
  });

  el.insightsGrid.innerHTML = "";
  (s.insights || []).forEach((ins, i) => {
    const card = document.createElement("div");
    card.className = "insight-card";
    card.style.animationDelay = `${300 + i * 70}ms`;
    card.innerHTML = `<span class="i-icon">${esc(ins.icon)}</span><div class="i-body"><span class="i-label">${esc(ins.label)}</span><span class="i-text">${esc(ins.text)}</span></div>`;
    el.insightsGrid.appendChild(card);
  });

  // Show "AI" badge if AI mode
  el.aiDot.classList.toggle("result-ai", s.mode === "ai");
}

// ── Copy ───────────────────────────────────────────────────────────────────────
async function onCopy() {
  if (!summary) return;
  const txt = [
    summary.headline, "",
    "KEY POINTS",
    ...(summary.bullets || []).map(b => `• ${b}`), "",
    "INSIGHTS",
    ...(summary.insights || []).map(i => `${i.icon} ${i.label}: ${i.text}`), "",
    `${summary.readTime}m read · ${(summary.wordCount || 0).toLocaleString()} words`
  ].join("\n");
  try { await navigator.clipboard.writeText(txt); }
  catch (_) {
    const ta = Object.assign(document.createElement("textarea"), { value: txt });
    document.body.appendChild(ta); ta.select(); document.execCommand("copy"); document.body.removeChild(ta);
  }
  el.copyBtn.textContent = "✓ Copied!";
  setTimeout(() => el.copyBtn.textContent = "Copy", 2000);
}

// ── Highlight ──────────────────────────────────────────────────────────────────
async function onHighlight() {
  if (!currentTab || !summary) return;
  if (highlighted) { clearHighlightsUI(); return; }
  highlighted = true;
  el.highlightBtn.textContent = "✓ On";
  el.highlightBtn.classList.add("hl-active");
  const sentences = (summary.bullets || []).map(b => b.slice(0, 90));
  try {
    await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: ["src/content.js"] });
    await chrome.tabs.sendMessage(currentTab.id, { type: "HIGHLIGHT", sentences });
  } catch (_) {}
}

async function clearHighlightsUI() {
  highlighted = false;
  el.highlightBtn.textContent = "Highlight";
  el.highlightBtn.classList.remove("hl-active");
  try { await chrome.tabs.sendMessage(currentTab.id, { type: "CLEAR_HIGHLIGHT" }); } catch (_) {}
}

// ── Settings ───────────────────────────────────────────────────────────────────
async function onSaveKey() {
  const key = el.keyInput.value.trim();
  if (!key) { setKeyStatus("err", "Paste your Gemini API key first."); return; }
  const r = await bg({ type: "SAVE_KEY", key });
  if (r?.ok) {
    setKeyStatus("ok", "✓ Saved — AI mode is now active");
    el.aiDot.classList.add("active");
    el.keyHint.classList.add("hidden");
  } else {
    setKeyStatus("err", r?.error || "Error saving key.");
  }
}

async function onRemoveKey() {
  await bg({ type: "REMOVE_KEY" });
  el.keyInput.value = "";
  el.aiDot.classList.remove("active");
  el.keyHint.classList.remove("hidden");
  setKeyStatus("", "Key removed. Smart mode active.");
}

async function onClearCache() {
  const r = await bg({ type: "CLEAR_CACHE" });
  el.clearCacheBtn.textContent = `✓ Cleared ${r?.cleared || 0} item(s)`;
  setTimeout(() => el.clearCacheBtn.textContent = "Clear Cache", 2500);
}

function setKeyStatus(type, msg) {
  el.keyStatus.textContent = msg;
  el.keyStatus.className   = `key-status ${type}`;
}

// ── Progress ───────────────────────────────────────────────────────────────────
function startProgress() {
  let step = 0;
  el.progressBar.style.width = "0%";
  el.loadingMsg.textContent  = STEPS[0][1];
  pTimer = setInterval(() => {
    step++;
    if (step >= STEPS.length) { clearInterval(pTimer); return; }
    el.progressBar.style.width = STEPS[step][0] + "%";
    el.loadingMsg.textContent  = STEPS[step][1];
  }, 1300);
}
function stopProgress(pct) { clearInterval(pTimer); el.progressBar.style.width = pct + "%"; }

// ── Helpers ────────────────────────────────────────────────────────────────────
function bg(msg) {
  return new Promise(resolve => {
    try {
      chrome.runtime.sendMessage(msg, r => {
        if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
        else resolve(r);
      });
    } catch (e) { resolve({ ok: false, error: e.message }); }
  });
}
function fmtUrl(url) {
  try { const u = new URL(url); return (u.hostname + u.pathname).replace(/\/$/, "").slice(0, 50); }
  catch (_) { return url.slice(0, 50); }
}
function truncate(s, n) { return s.length > n ? s.slice(0, n - 1) + "…" : s; }
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function esc(s) { const d = document.createElement("div"); d.textContent = s; return d.innerHTML; }
