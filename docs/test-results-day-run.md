# Test Results & Day-Run Evidence — Scaler AI Trend Radar

> **Transparency Notice:** Live Gemini, Slack, and Google Sheets credentials are not present in this build environment, and the Docker daemon was stopped locally during verification. This document strictly separates **observed automated checks & offline fixture simulation** from **live integration tests pending user credentials**.

---

## 1. Verified Automated Checks (Observed Locally)

| Check Command | Scope | Result |
|---|---|---|
| `services/slack-gateway`: `npm run typecheck && npm test` | TypeScript strict check + 19 unit & HTTP forwarding tests (`signature.test.ts`, `payload-validator.test.ts`, `server-forwarder.test.ts`) | **PASS (19/19)** |
| Root: `npm run typecheck && npm test` | TypeScript strict check + 16 tests covering RSS normalization, URL canonicalisation, date validation, 10-story pre-filtering/dedup, Gemini validator, cost calculator, Slack Block Kit builders, and VM execution of embedded n8n Code nodes | **PASS (16/16)** |
| Root: `npm run validate:repo` | Syntax validation across all 18 JSON files, workflow node/connection/`Merge.numberInputs`/`onError` integrity check, `$env` check, `.gitignore` `.env` check, secret scan | **PASS (0 errors)** |
| Root: `npm run check:sources` | Live HTTP GET check against all 7 configured RSS/Atom URLs in `config/sources.json` | **PASS (7/7 HTTP 200 valid XML)** |

### Live RSS/Atom Endpoint Check Output (Observed 2026-12-16)
- `openai_news` (`https://openai.com/news/rss.xml`): HTTP 200, valid XML, 893,408 bytes, 492ms
- `google_deepmind` (`https://deepmind.google/blog/rss.xml`): HTTP 200, valid XML, 63,702 bytes, 398ms
- `huggingface_blog` (`https://huggingface.co/blog/feed.xml`): HTTP 200, valid XML, 277,792 bytes, 384ms
- `aws_ml_blog` (`https://aws.amazon.com/blogs/machine-learning/feed/`): HTTP 200, valid XML, 669,582 bytes, 988ms
- `nvidia_blog` (`https://blogs.nvidia.com/feed/`): HTTP 200, valid XML, 267,352 bytes, 503ms
- `arxiv_cs_ai` (`https://rss.arxiv.org/rss/cs.AI`): HTTP 200, valid XML, 1,636,889 bytes, 489ms
- `simon_willison` (`https://simonwillison.net/atom/everything/`): HTTP 200, valid XML, 118,916 bytes, 511ms *(Note: an earlier check with a 10s PowerShell timeout timed out once, confirming why `onError: "continueRegularOutput"` and retries are configured on every RSS node.)*

---

## 2. Deterministic 10-Story Fixture Simulation (Offline)

The deterministic 10-item dataset in [test-fixtures/rss/sample-10-stories.json](file:///d:/Projects/scaler-ai-trend-radar/test-fixtures/rss/sample-10-stories.json) paired with the mock Gemini response in [test-fixtures/gemini/valid-evaluation-response.json](file:///d:/Projects/scaler-ai-trend-radar/test-fixtures/gemini/valid-evaluation-response.json) was executed through both the TypeScript library and the embedded JavaScript Code nodes extracted from [workflows/daily-trend-radar.json](file:///d:/Projects/scaler-ai-trend-radar/workflows/daily-trend-radar.json).

Recorded simulation outputs are saved in:
- [test-results/story-evaluation.csv](file:///d:/Projects/scaler-ai-trend-radar/test-results/story-evaluation.csv) (marked `FIXTURE_SIMULATION`)
- [test-results/sample-run-log.csv](file:///d:/Projects/scaler-ai-trend-radar/test-results/sample-run-log.csv) (marked `FIXTURE_SIMULATION`)

| Case | Fixture Story | Stage Reached | Outcome | Score / Reason |
|---|---|---|---|---|
| 1 | Structured Outputs v2 (`openai_news`) | Gemini Eval -> Slack | **selected** | **91/100** (`ai_developer_tools`) |
| 2 | smol-eval Open-Source Harness (`huggingface_blog`) | Gemini Eval -> Slack | **selected** | **88/100** (`open_source_ai`) |
| 3 | KV-Prune Long-Context Preprint (`arxiv_cs_ai`) | Gemini Eval -> Slack | **selected** | **80/100** (`applied_research`, explicitly labeled preprint) |
| 4 | CloudScale AI $180M Series C (`nvidia_blog`) | Pre-filter (before AI) | **rejected** | `deterministic_exclusion_funding_or_finance` |
| 5 | DataCorp Merger Agreement (`aws_ml_blog`) | Pre-filter (before AI) | **rejected** | `deterministic_exclusion_acquisition_or_corporate` |
| 6 | Chipmaker Shares Surge 9% (`nvidia_blog`) | Pre-filter (before AI) | **rejected** | `deterministic_exclusion_financial_market_news` |
| 7 | Archived Release Notes >48h (`google_deepmind`) | Pre-filter (before AI) | **rejected** | `stale_story` (>48 hours) |
| 8 | Syndicated OpenAI URL w/ `gclid` (`simon_willison`) | Deduplication | **deduplicated** | Canonical URL matched Case 1; primary OpenAI record retained |
| 9 | Generic 10-Year AI Opinion Essay (`simon_willison`) | Gemini Eval -> Sheets | **rejected** | **41/100** (`generic_opinion` — no new evidence) |
| 10 | Zero-Copy Vector Indexing (`aws_ml_blog`) | Gemini Eval -> Sheets | **rejected** | **77/100** (eligible, outranked by top 3 across distinct sources) |

---

## 3. Live Integration Tests Pending User Setup

Once you start Docker Desktop, configure `.env`, connect Google Sheets / Gemini / Slack credentials in n8n, and expose `slack-gateway` over HTTPS (see [docs/setup-guide.md](file:///d:/Projects/scaler-ai-trend-radar/docs/setup-guide.md)), capture live evidence for:

1. **One Live Day Run (Picked & Rejected):** Run Workflow A manually, export or screenshot the populated `Stories` tab showing real picked (`<=3`) and rejected stories with reasons.
2. **Slack Approve & Reject Flow:** Approve one card and reject another; verify `Approved_Content` receives only the approved story and duplicate clicks return an idempotent `already_decided` response.
3. **Three Time-of-Day Executions:** Trigger Workflow A manually at three distinct times on the same day (e.g., `08:30`, `13:00`, `18:00 IST`) and record the three `Run_Log` rows (`run_id`, timestamps, token counts, and estimated USD cost).
