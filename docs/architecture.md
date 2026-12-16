# Architecture — Scaler AI Trend Radar

## 1. System Overview

The system separates **daily batch editorial intelligence** (Workflow A in n8n) from **low-latency Slack interaction security** (`services/slack-gateway` + Workflow B in n8n).

### Why separate the Slack gateway from n8n?

Slack requires interactive `block_actions` webhooks to return `HTTP 200` within **3 seconds** and requires computing HMAC-SHA256 over the **exact raw request bytes** (`v0:{timestamp}:{rawBody}`) alongside a 5-minute replay check. Putting signature verification and synchronous Google Sheets reads/writes before responding in n8n risks hitting Slack's 3-second timeout.

Instead:
1. `services/slack-gateway` reads raw bytes, checks `X-Slack-Request-Timestamp` and `X-Slack-Signature` using `crypto.timingSafeEqual`, parses/validates the `payload` JSON, returns `HTTP 200` immediately, and asynchronously forwards the normalized JSON to `http://n8n:5678/webhook/slack-approval` with bounded retries.
2. `workflows/slack-approval-handler.json` handles business state, idempotency, Google Sheets persistence, and `chat.update` cleanly without racing Slack's 3-second clock.

---

## 2. Pipeline Stages (Workflow A — `daily-trend-radar.json`)

1. **Dual Triggers:** `Daily 08:30 IST Schedule` (`daysInterval: 1`, `08:30` under workflow `timezone: "Asia/Kolkata"`) and `Manual Test Trigger` both feed `Initialize Run Context`.
2. **Run Context & Config:** Generates `run_id`, captures `run_started_at`, detects `trigger_type` (`schedule` vs `manual`), and loads non-secret configs (`sources`, `editorial-policy`, `scoring-rubric`, `cost`, `system_prompt`).
3. **Fault-Tolerant RSS Ingestion:** 7 `rssFeedRead` nodes (`typeVersion: 1.2`) execute with `alwaysOutputData: true`, `onError: "continueRegularOutput"`, and `retryOnFail: true`. All 7 feed into `Merge All 7 Feeds` (`mode: "append"`, `numberInputs: 7`).
4. **Normalization & Health Tracking:** `Normalize Feed Items` reads each RSS branch, records `rss_sources_ok` / `rss_sources_failed`, caps 20 items per source, strips HTML, parses dates safely, canonicalizes URLs, computes SHA-256 `story_id`, builds `title_key`, and extracts explicit event dates (default `null`).
5. **Deterministic Filtering:** Drops invalid/missing URLs or dates, articles >48h old, and matches against `config/editorial-policy.json` hard-exclude patterns (preserving an exception path when an item announces a concrete technical/open-source release).
6. **Three-Stage Deduplication:**
   - Stage 1: Current-run canonical URL / `story_id` (retains highest-priority source).
   - Stage 2: Current-run normalized `title_key`.
   - Stage 3: Reads Google Sheets `Stories` tab (`Load Recent Stories`); on read error, stops BEFORE Gemini and logs failure to `Run_Log`. Removes matches seen within the past 30 days.
7. **Shortlisting & Zero-Candidate Exit:** Sorts by `source_priority` asc, `published_at` desc, `story_id` asc; limits to 20 candidates. If 0 remain, writes a clean `Run_Log` row (`completed_no_candidates` or `failed_all_rss_sources`) and stops.
8. **Gemini Call & Validation:** Calls `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent` using an `httpHeaderAuth` credential (`x-goog-api-key`). `Validate Gemini Response` enforces JSON validity, matching candidate IDs, integer rubric bounds (`30/25/20/15/10`), zero sum discrepancy, minimum score `>= 70`, no hard-excluded selection, max 3 selections, and non-empty copy + exact `source_url`.
9. **Bounded Repair & Guardrail:** If invalid, runs **one** repair HTTP request and re-validates; if still invalid, writes an error `Run_Log` row and stops before Slack.
10. **Persistence & Slack Cards:** Appends all evaluated candidates (selected and rejected) to `Stories`. Posts 0–3 Block Kit approval cards via Slack `chat.postMessage` (`slackApi` credential), updates `Stories` with `slack_channel_id` and `slack_message_ts` (or `approval_status: "error"` on failure), and logs real token usage and USD cost to `Run_Log`.

---

## 3. Approval State Machine (Workflow B — `slack-approval-handler.json`)

```text
pending
  ├── trend_radar_approve ─> check Approved_Content -> append if absent -> Stories = approved ─> chat.update [APPROVED]
  └── trend_radar_reject  ─> Stories = rejected (no Approved_Content append) ──────────────> chat.update [REJECTED]

approved / rejected -> terminal states (subsequent clicks return HTTP 200 idempotent ack, no mutations)
```

- **Storage-first guarantee:** `chat.update` runs **only after** Google Sheets updates succeed. If Google Sheets fails, Workflow B returns `502` and leaves the Slack buttons intact so the reviewer is never shown a false confirmation.

---

## 4. Network & Security Boundaries

- `n8n` editor port `5678` is bound strictly to `127.0.0.1:5678`.
- `slack-gateway` calls `http://n8n:5678/webhook/slack-approval` over the private Docker bridge network `trend_radar_net`.
- Only `slack-gateway` (`127.0.0.1:3001`) should be exposed via an HTTPS tunnel when testing live Slack buttons.
- Secrets (`GEMINI_API_KEY`, `SLACK_BOT_TOKEN`, Google OAuth tokens) stay inside n8n's encrypted database (`N8N_ENCRYPTION_KEY`) and `.env`, never in workflow JSON or Git.
