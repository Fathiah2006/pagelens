"use strict";
(function () {
  const HC  = "pl-hl";
  const SID = "pl-hl-style";

  chrome.runtime.onMessage.addListener((msg, _s, respond) => {
    if (msg.type === "EXTRACT_TEXT")   { respond({ ok: true, text: extractText() }); return true; }
    if (msg.type === "HIGHLIGHT")      { injectStyle(); doHighlight(msg.sentences || []); respond({ ok: true }); return true; }
    if (msg.type === "CLEAR_HIGHLIGHT"){ clearHL(); respond({ ok: true }); return true; }
    return true;
  });

  // ── Text extraction ─────────────────────────────────────────────────────────
  function extractText() {
    // Priority selectors for main content
    for (const sel of ["article","main",'[role="main"]',".post-content",".article-body",
      ".entry-content",".page-content",".content","#content","#main"]) {
      const el = document.querySelector(sel);
      if (el) {
        const t = getText(el);
        if (t.length > 150) return t.slice(0, 10000);
      }
    }
    // Score div/section blocks by paragraph density
    let best = null, bestScore = 0;
    for (const el of document.querySelectorAll("div,section,main")) {
      if (isNoise(el)) continue;
      const sc = scoreEl(el);
      if (sc > bestScore) { bestScore = sc; best = el; }
    }
    if (best) {
      const t = getText(best);
      if (t.length > 100) return t.slice(0, 10000);
    }
    // Last resort: body minus nav/footer/etc
    const clone = document.body.cloneNode(true);
    clone.querySelectorAll("nav,header,footer,script,style,noscript,aside,iframe").forEach(n => n.remove());
    return (clone.innerText || clone.textContent || "").replace(/\s{3,}/g,"\n").trim().slice(0, 10000);
  }

  function getText(el) {
    return (el.innerText || el.textContent || "").replace(/\s{3,}/g," ").trim();
  }

  function isNoise(el) {
    const tag = el.tagName.toLowerCase();
    if (["nav","header","footer","aside"].includes(tag)) return true;
    const cls = ((el.className||"")+" "+(el.id||"")).toLowerCase();
    return /nav|menu|sidebar|footer|header|cookie|popup|modal|banner|\bad\b/.test(cls);
  }

  function scoreEl(el) {
    const text = getText(el);
    const wc   = text.split(/\s+/).length;
    if (wc < 30) return 0;
    let sc = wc;
    sc += el.querySelectorAll("p").length * 25;
    sc += el.querySelectorAll("li").length * 5;
    const linkWc = [...el.querySelectorAll("a")].reduce((a,x) => a + (x.innerText||"").split(/\s+/).length, 0);
    if (linkWc / wc > 0.5) sc *= 0.2;
    const cls = ((el.className||"")+" "+(el.id||"")).toLowerCase();
    if (/nav|menu|footer|header|sidebar/.test(cls)) sc *= 0.1;
    return sc;
  }

  // ── Highlighting ─────────────────────────────────────────────────────────────
  function injectStyle() {
    if (document.getElementById(SID)) return;
    const s = document.createElement("style");
    s.id = SID;
    s.textContent = `.${HC}{background:linear-gradient(120deg,rgba(0,230,140,.45),rgba(0,180,100,.25));border-radius:3px;padding:0 2px;transition:background .2s}.${HC}:hover{background:linear-gradient(120deg,rgba(0,230,140,.7),rgba(0,180,100,.5))}`;
    document.head.appendChild(s);
  }

  function doHighlight(sentences) {
    clearHL();
    if (!sentences.length) return;
    // Build text nodes index
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || ["SCRIPT","STYLE","NOSCRIPT"].includes(p.tagName)) return NodeFilter.FILTER_REJECT;
        return n.textContent.trim().length > 10 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    const nodes = [];
    let node;
    while ((node = walker.nextNode())) nodes.push(node);

    for (const sentence of sentences) {
      const needle = sentence.slice(0, 60).toLowerCase();
      for (const tn of nodes) {
        if (tn.textContent.toLowerCase().includes(needle)) {
          try { wrapNode(tn, sentence); } catch (_) {}
          break;
        }
      }
    }
  }

  function wrapNode(tn, match) {
    const parent = tn.parentElement;
    if (!parent || parent.classList.contains(HC)) return;
    const text = tn.textContent;
    const idx  = text.toLowerCase().indexOf(match.slice(0, 60).toLowerCase());
    if (idx === -1) return;
    const before = document.createTextNode(text.slice(0, idx));
    const mark   = document.createElement("mark");
    mark.className   = HC;
    mark.textContent = text.slice(idx, idx + match.length);
    const after  = document.createTextNode(text.slice(idx + match.length));
    parent.insertBefore(before, tn);
    parent.insertBefore(mark, tn);
    parent.insertBefore(after, tn);
    parent.removeChild(tn);
  }

  function clearHL() {
    document.querySelectorAll(`.${HC}`).forEach(m => {
      const p = m.parentNode;
      if (!p) return;
      while (m.firstChild) p.insertBefore(m.firstChild, m);
      p.removeChild(m);
      p.normalize();
    });
  }
})();
