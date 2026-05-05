# ◎ Lens — AI Page Summarizer

Instant summaries for any webpage. No API key needed to get started.

---

## Features

- **Works out of the box** — uses Jina AI's free reader to fetch clean page text, no sign-up required
- **AI-powered mode** — add an OpenRouter key to unlock Claude-powered summaries with structured output
- **Fast** — results in 2–4 seconds
- **Private** — no data leaves your browser except the page URL sent to Jina

---

## Quick Start

1. Download and unzip this repository
2. Go to `chrome://extensions` and enable **Developer Mode**
3. Click **Load unpacked** and select the `pagelens-v2` folder
4. The ◎ icon will appear in your toolbar — click it on any page and hit **Analyse This Page**

That's it. No account, no setup.

---

## Modes

| | Extractive (default) | AI mode |
|---|---|---|
| **Requires** | Nothing | OpenRouter API key |
| **How it works** | Local sentence scoring on Jina-fetched text | Jina fetch → Claude Haiku via OpenRouter |
| **Speed** | ~2s | ~3–4s |
| **Output quality** | Good | Excellent |

To enable AI mode: click the **⚙️** icon → paste your OpenRouter key → **Save**.

---

## How It Works

```
popup.js  ──SUMMARIZE──▶  background.js
                              │
                              ├─▶  Jina Reader API (free, no key needed)
                              │    https://r.jina.ai/{url}
                              │    Returns: clean text + title
                              │
                              ├─▶  [AI mode] OpenRouter API
                              │    Model: claude-haiku-4-5
                              │    Returns: structured JSON summary
                              │
                              └─▶  [no key] Extractive fallback
                                   Local sentence scoring heuristic
```

---

## Security

| Concern | How it's handled |
|---|---|
| API key storage | `chrome.storage.local` only — never transmitted or logged |
| No key, no storage | If you don't add a key, nothing is stored |
| AI output | Sanitized before any DOM insertion |
| Script execution | CSP enforces `script-src 'self'` |
| Permissions | Minimal — `activeTab`, `storage`, `scripting` only |

---

## Requirements

- Chrome or any Chromium-based browser with Developer Mode
- Internet connection (for Jina page fetch)
- *(Optional)* [OpenRouter](https://openrouter.ai) API key for AI summaries

---

## Contributing

Issues and PRs welcome. The core logic lives in `background.js` — the Jina fetch, extractive scorer, and OpenRouter call are each clearly separated for easy modification.