"use strict";

// ─── Constants ────────────────────────────────────────────────────────────────
const CACHE_PREFIX    = "pl3_";
const CACHE_TTL_MS    = 60 * 60 * 1000; // 1 hour
const JINA_ENDPOINT   = "https://r.jina.ai/";
const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent";
const MIN_CHARS       = 100;
const MAX_CHARS       = 12000;

// ─── Message Router ───────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;

  if (msg.type === "SUMMARIZE") {
    handleSummarize(msg.url, msg.pageText || "", msg.pageTitle || "")
      .then(d  => respond({ ok: true,  data: d }))
      .catch(e => respond({ ok: false, error: e.message }));
    return true;
  }

  if (msg.type === "GET_KEY") {
    chrome.storage.local.get(["geminiKey"], d => respond({ key: d.geminiKey || "" }));
    return true;
  }

  if (msg.type === "SAVE_KEY") {
    const key = (msg.key || "").trim();
    if (!key) { respond({ ok: false, error: "Key cannot be empty." }); return true; }
    chrome.storage.local.set({ geminiKey: key }, () => respond({ ok: true }));
    return true;
  }

  if (msg.type === "REMOVE_KEY") {
    chrome.storage.local.remove("geminiKey", () => respond({ ok: true }));
    return true;
  }

  if (msg.type === "CLEAR_CACHE") {
    chrome.storage.local.get(null, items => {
      const keys = Object.keys(items).filter(k => k.startsWith(CACHE_PREFIX));
      chrome.storage.local.remove(keys, () => respond({ ok: true, cleared: keys.length }));
    });
    return true;
  }
});

// ─── Main Summarise Handler ───────────────────────────────────────────────────
async function handleSummarize(url, pageText, pageTitle) {
  if (!url) throw new Error("No URL provided.");

  // Cache check
  const cacheKey = CACHE_PREFIX + fnv32(url);
  const cached   = await getCache(cacheKey);
  if (cached) return { ...cached, cached: true };

  // 1. Try Jina Reader for clean text (free, no key)
  let rawText = "";
  let title   = pageTitle || url;
  let source  = "jina";

  try {
    const res = await fetch(JINA_ENDPOINT + encodeURIComponent(url), {
      headers: { "Accept": "application/json", "X-Return-Format": "text" },
      signal: AbortSignal.timeout(9000)
    });
    if (res.ok) {
      const ct = res.headers.get("content-type") || "";
      if (ct.includes("application/json")) {
        const j = await res.json();
        rawText = (j?.data?.content || j?.content || "").trim();
        title   = j?.data?.title   || j?.title   || title;
      } else {
        rawText = (await res.text()).trim();
      }
    }
  } catch (_) { source = "dom"; }

  // 2. Fall back to DOM text extracted by content script
  if (!rawText || rawText.length < MIN_CHARS) {
    rawText = pageText.trim();
    source  = "dom";
  }

  if (!rawText || rawText.length < MIN_CHARS) {
    throw new Error(
      "Could not extract content from this page. It may require a login or use heavy JavaScript rendering."
    );
  }

  const snippet   = rawText.slice(0, MAX_CHARS);
  const wordCount = rawText.split(/\s+/).filter(Boolean).length;
  const readTime  = Math.max(1, Math.round(wordCount / 238));

  // 3. Summarise — AI if key present, smart extractive otherwise
  const { geminiKey } = await storageGet("geminiKey");
  let summary;

  if (geminiKey) {
    summary = await summariseWithGemini(snippet, title, url, geminiKey, wordCount, readTime);
  } else {
    summary = smartExtract(rawText, title, wordCount, readTime);
  }

  summary.source = source;
  await setCache(cacheKey, summary);
  return { ...summary, cached: false };
}

// ─── Gemini AI Summary ────────────────────────────────────────────────────────
async function summariseWithGemini(text, title, url, apiKey, wordCount, readTime) {
  const prompt = `You are a precise JSON summarizer. Read the webpage content below and return ONLY a valid JSON object. No markdown, no explanation, just JSON.

Page title: ${title}
Word count: ${wordCount}

Content:
${text}

Return this exact JSON (fill in all fields):
{
  "headline": "<one sharp sentence capturing the main point, max 20 words>",
  "bullets": [
    "<key point 1>",
    "<key point 2>",
    "<key point 3>",
    "<key point 4>",
    "<key point 5>"
  ],
  "insights": [
    { "icon": "", "label": "<theme or topic>", "text": "<1-2 sentence insight>" },
    { "icon": "", "label": "<important detail>", "text": "<1-2 sentence insight>" },
    { "icon": "", "label": "<takeaway or action>", "text": "<1-2 sentence insight>" }
  ],
  "sentiment": "positive|neutral|negative|mixed",
  "type": "article|news|tutorial|product|docs|opinion|research|other"
}

Rules: exactly 5 bullets, exactly 3 insights, all values must be plain strings properly escaped.`;

  const res = await fetch(`${GEMINI_ENDPOINT}?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 1024 }
    })
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = err?.error?.message || `status ${res.status}`;
    if (res.status === 400 && msg.includes("API_KEY")) throw new Error("Invalid Gemini API key. Check Settings.");
    if (res.status === 429) throw new Error("Gemini rate limit reached. Wait a moment and retry.");
    throw new Error(`Gemini API error: ${msg}`);
  }

  const data = await res.json();
  const raw  = (data?.candidates?.[0]?.content?.parts?.[0]?.text || "")
    .replace(/^```json\s*/i, "").replace(/^```/, "").replace(/```$/, "").trim();

  let parsed;
  try { parsed = JSON.parse(raw); }
  catch (_) {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) parsed = JSON.parse(m[0]);
    else   throw new Error("AI returned unreadable format. Try again.");
  }

  return {
    headline  : san(parsed.headline || title),
    bullets   : (parsed.bullets  || []).slice(0, 5).map(san),
    insights  : (parsed.insights || []).slice(0, 3).map(i => ({
      icon: san(i.icon || ""), label: san(i.label || ""), text: san(i.text || "")
    })),
    sentiment : ["positive","negative","neutral","mixed"].includes(parsed.sentiment) ? parsed.sentiment : "neutral",
    type      : san(parsed.type || "article"),
    wordCount, readTime,
    mode      : "ai"
  };
}

// ─── Smart Extractive Fallback (no key needed) ────────────────────────────────
function smartExtract(text, title, wordCount, readTime) {
  // Sentence tokenise
  const sentences = (text.match(/[^.!?\n]{25,}[.!?]/g) || text.split("\n").filter(l => l.trim().length > 30))
    .map(s => s.replace(/\s+/g, " ").trim())
    .filter(s => s.length > 30 && s.length < 320);

  // Build TF map for scoring
  const STOP = new Set(["the","a","an","and","or","but","in","on","at","to","for","of","with","by","from",
    "is","are","was","were","be","been","have","has","had","do","does","did","will","would","could",
    "should","that","this","it","its","i","you","he","she","we","they","them","their","as","if","so",
    "not","no","all","can","more","also","about","up","out","into","over","after","than","then"]);
  const words = text.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/);
  const tf = {};
  words.forEach(w => { if (w.length > 3 && !STOP.has(w)) tf[w] = (tf[w] || 0) + 1; });

  // Score each sentence
  function scoreS(s) {
    const toks = s.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/);
    let sc = toks.reduce((a, w) => a + (tf[w] || 0), 0) / Math.max(toks.length, 1);
    if (/\d/.test(s)) sc *= 1.5;
    if (/\b(key|important|main|significant|result|found|shows?|report|study|conclude|according|percent|million|billion|launch|release|new|first|last)\b/i.test(s)) sc *= 1.4;
    if (s.length > 230) sc *= 0.8;
    return sc;
  }

  const scored = sentences.map(s => ({ s, sc: scoreS(s) })).sort((a, b) => b.sc - a.sc);

  // Pick 5 diverse bullets (one per fifth of doc)
  const segSize = Math.max(1, Math.floor(sentences.length / 5));
  const bullets = [];
  for (let i = 0; i < 5; i++) {
    const seg = scored.filter(x => {
      const idx = sentences.indexOf(x.s);
      return idx >= i * segSize && idx < (i + 1) * segSize;
    });
    const pick = (seg[0] || scored[i] || scored[0]);
    if (pick && !bullets.includes(pick.s)) bullets.push(pick.s);
  }
  // Fallback fill
  scored.forEach(x => { if (bullets.length < 5 && !bullets.includes(x.s)) bullets.push(x.s); });

  // Headline: top-scored sentence under 130 chars, else title
  const hl = scored.find(x => x.s.length < 130);
  const headline = hl ? capFirst(hl.s) : title;

  // Sentiment
  const pos = (text.match(/\b(great|good|excellent|best|amazing|success|growth|positive|benefit|win|rise|strong|top|record|breakthrough|improve|advance)\b/gi) || []).length;
  const neg = (text.match(/\b(bad|poor|worst|fail|loss|decline|down|fall|weak|problem|risk|danger|crisis|warn|negative|drop|cut|crash|charged|fraud)\b/gi) || []).length;
  const sentiment = pos > neg * 1.5 ? "positive" : neg > pos * 1.5 ? "negative" : (pos && neg) ? "mixed" : "neutral";

  // Type
  const t = (text + title).toLowerCase();
  const type = /tutorial|how to|step \d|guide|install/.test(t) ? "tutorial"
    : /breaking|reported|announced|today|yesterday/.test(t) ? "news"
    : /research|study|findings|paper|journal/.test(t) ? "research"
    : /buy|\$|shop|cart|product|review|specs/.test(t) ? "product"
    : /docs|documentation|api|reference|sdk/.test(t) ? "docs"
    : "article";

  // Top 3 keywords for insights
  const topWords = Object.entries(tf).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w);
  const statM    = text.match(/[^.!?\n]{0,60}\d[\d,.%$€£kmb]+[^.!?\n]{0,80}[.!?]/i);

  const insights = [
    { icon: "", label: "Reading time",  text: `About ${readTime} min read · ${wordCount.toLocaleString()} words.` },
    { icon: "", label: "Key themes",    text: topWords.length ? `Main topics: ${topWords.join(", ")}.` : `Classified as: ${type}.` },
    { icon: "", label: "Notable stat",  text: statM ? capFirst(statM[0].trim().slice(0, 160)) : `No API key — summaries run locally. Add a free Gemini key in Settings for full AI mode.` }
  ];

  return { headline, bullets: bullets.map(capFirst), insights, sentiment, type, wordCount, readTime, mode: "smart" };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function san(v)     { return String(v || "").replace(/<[^>]*>/g, "").trim(); }
function capFirst(s){ return s.charAt(0).toUpperCase() + s.slice(1); }
function fnv32(str) {
  let h = 2166136261;
  for (let i = 0; i < Math.min(str.length, 200); i++) { h ^= str.charCodeAt(i); h = (h * 16777619) >>> 0; }
  return h.toString(16);
}
function storageGet(key) { return new Promise(r => chrome.storage.local.get(key, r)); }
async function getCache(key) {
  const d = await storageGet(key);
  const e = d[key];
  if (!e || Date.now() - e.ts > CACHE_TTL_MS) { if (e) chrome.storage.local.remove(key); return null; }
  return e.data;
}
function setCache(key, data) {
  return new Promise(r => chrome.storage.local.set({ [key]: { data, ts: Date.now() } }, r));
}
