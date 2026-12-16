# Research Note — Scaler AI Trend Radar

## 1. Who is it for?

**Scaler AI Trend Radar** is built for **Scaler's Tech & AI Marketing Team**, including content strategists, technical editors, and social media managers who publish content aimed at working software engineers, AI/ML engineers, data scientists, and developers building AI systems.

Broad consumer-facing AI news streams are dominated by funding hype, market speculation, and generic press releases. This system gives marketing reviewers a concise daily shortlist of technically credible stories paired with source-grounded drafts ready for human review.

---

## 2. What is in scope and what is not?

### In scope
- Scheduled daily collection (`08:30 Asia/Kolkata`) plus manual on-demand execution for testing across any time of day.
- Ingestion from seven curated RSS/Atom feeds with per-source attribution and fault tolerance.
- Deterministic normalization, HTML stripping, strict date parsing, URL canonicalisation, SHA-256 `story_id` hashing, 48-hour freshness filtering, hard topic exclusions (with technical-release exceptions), and 3-stage deduplication.
- Bounded batch evaluation (max 20 candidates) via Gemini 3.5 Flash-Lite using a 100-point rubric and strict JSON validation (with at most one repair retry).
- Drafting a short summary, Scaler audience rationale, LinkedIn hook, Instagram caption, and designer creative brief for up to three selected stories.
- Slack Block Kit approval cards with interactive **Approve** and **Reject** buttons backed by a signature-verifying TypeScript gateway.
- Persistent audit trail across three Google Sheets tabs: `Stories`, `Approved_Content`, and `Run_Log`.

### Out of scope (for the 2-day prototype)
- **Automatic social publishing** to LinkedIn, Instagram, or X (deliberately excluded to keep human editorial judgment mandatory).
- **Paid news-search APIs, vector databases, or paid embedding APIs.**
- **Full-article web scraping / paywall bypassing** (relies strictly on RSS/Atom feed payloads and flags `insufficient_evidence` rather than guessing).
- **Automated image or video generation** (produces a visual design brief only).
- **Public web dashboard or multi-agent framework.**

---

## 3. Which tools and data sources were chosen, and why?

### Tooling choices
| Tool | Why chosen |
|---|---|
| **n8n Community Edition (Docker Compose)** | Explicitly requested orchestration platform; provides visual inspection, native Schedule/Manual/Webhook/RSS/Sheets/HTTP nodes, and portable JSON workflow exports. |
| **Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`)** | Low-cost, fast model supporting `system_instruction`, `responseMimeType: "application/json"`, and `responseSchema` for predictable structured output. |
| **Node.js + TypeScript Slack Gateway** | Slack requires HTTP 200 acknowledgement within 3 seconds and exact raw-body HMAC-SHA256 verification. Separating signature verification and quick ack into a tiny gateway prevents n8n cold-start/Sheets latency from timing out Slack clicks. |
| **Google Sheets** | Zero-setup collaborative review and audit table familiar to marketing teams (`Stories`, `Approved_Content`, `Run_Log`). |

### Curated RSS/Atom sources (`config/sources.json`)
1. **OpenAI News** (`https://openai.com/news/rss.xml`) — Primary frontier model, API, and developer platform releases.
2. **Google DeepMind** (`https://deepmind.google/blog/rss.xml`) — Primary research and model capability updates.
3. **Hugging Face Blog** (`https://huggingface.co/blog/feed.xml`) — High-signal open-source models, inference tools, libraries, and ecosystem engineering.
4. **AWS Machine Learning Blog** (`https://aws.amazon.com/blogs/machine-learning/feed/`) — Production ML architecture, RAG, and infrastructure implementation patterns.
5. **NVIDIA Blog** (`https://blogs.nvidia.com/feed/`) — Inference optimization, GPU tooling, and AI systems infrastructure.
6. **arXiv cs.AI** (`https://rss.arxiv.org/rss/cs.AI`) — Fresh applied AI research (explicitly labeled as non-peer-reviewed preprints).
7. **Simon Willison's Weblog** (`https://simonwillison.net/atom/everything/`) — Independent practitioner commentary, hands-on LLM experiments, and developer tools.

*Verification status in workspace:* All 7 URLs returned HTTP 200 and valid RSS/Atom XML during `npm run check:sources` (response times 384ms–988ms on 2026-12-16; an earlier 10s PowerShell check timed out once on `simon_willison` before succeeding cleanly within 511ms on subsequent checks, reinforcing the need for per-feed error isolation).

---

## 4. What topics should Scaler post on and what should be excluded?

### Include
- Foundation model and API releases with meaningful developer/capability changes.
- AI developer tools, SDKs, CLIs, coding assistants, and agent frameworks.
- Open-source models, inference runtimes, evaluation harnesses, and benchmarks.
- Production AI engineering: RAG, evaluation, vector search, observability, serving.
- ML/AI infrastructure and cost/latency optimisation.
- Applied research with practical implications for builders.
- AI security, privacy, prompt-injection defense, and reliability.

### Exclude
- Funding rounds, venture valuations, and M&A announcements (unless the item itself announces a distinct technical release).
- Stock-market movements, quarterly earnings, and financial commentary.
- Generic corporate appointments or promotional webinars/courses/events.
- Speculative predictions or opinion essays with no new technical evidence.
- General tech news lacking direct relevance to software engineers, AI/ML engineers, or data professionals.

---

## 5. How is cost kept low?

1. **Free primary discovery:** Uses 7 direct RSS/Atom feeds instead of paid search or news-aggregator APIs.
2. **Pre-AI deterministic filtering:** Missing metadata, >48h stale articles, exact URL/title duplicates, 30-day Sheets history duplicates, and obvious finance/corporate/promo items are eliminated in code before calling Gemini.
3. **Hard 20-candidate cap & single batch call:** At most 20 shortlisted items are sent in one `generateContent` request per daily run (plus at most 1 bounded repair retry if validation fails).
4. **Compact excerpts & output token cap:** Summaries are truncated to 800 characters and `maxOutputTokens` is capped at `8192`.
5. **No grounding or extra LLM agents:** Source URLs already come from the feeds, and a deterministic validator replaces multi-agent verification loops.
6. **Measured usage tracking:** `Run_Log` computes estimated USD cost directly from Gemini's `usageMetadata` (`promptTokenCount`, `candidatesTokenCount`).

---

## 6. Known Limitations

- RSS summaries sometimes omit deep technical specifics; the workflow marks thin items `insufficient_evidence` rather than fabricating facts.
- arXiv items are preprints and not peer-reviewed.
- Rewritten syndicated articles with different headlines and distinct domains can evade canonical URL and normalized title-key deduplication.
- Self-hosted Docker schedules only execute while the host machine remains online.
