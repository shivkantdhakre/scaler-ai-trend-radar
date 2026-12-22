# Scaler AI Trend Radar

An n8n-based daily editorial-intelligence workflow and Slack human-in-the-loop approval prototype built for **Scaler's Tech & AI Marketing Team**.

It collects stories from seven technical RSS/Atom feeds every morning at **08:30 IST (`Asia/Kolkata`)** (and on manual trigger), deterministically filters stale/off-topic/duplicate items, evaluates a bounded shortlist of up to **20 candidates** using **Gemini 3.5 Flash-Lite** (`gemini-3.5-flash-lite`), sends up to **3 selected stories** to Slack with **Approve / Reject** buttons, and logs every evaluated candidate, approved draft, and token/cost metric to **Google Sheets**.

**Human-in-the-loop boundary:** This is an editorial assistance system. It does **not** implement automatic social publishing.

---

## Architecture

```mermaid
flowchart TD
    A["Schedule Trigger: 08:30 IST"] --> C["Initialize Run Context"]
    B["Manual Test Trigger"] --> C
    C --> D["7 RSS Read Branches (Fault-Tolerant)"]
    D --> E["Merge All 7 Feeds (Append)"]
    E --> F["Normalize Feed Items & Source Health"]
    F --> G["Deterministic Freshness & Topic Filters"]
    G --> H["Current-Run URL & Title Deduplication"]
    H --> I["Google Sheets: Load Recent Stories (30d)"]
    I -->|Read Error| Z["Log Error Run_Log & Stop"]
    I --> J["Cross-Run Dedup & Shortlist (Max 20)"]
    J -->|0 Candidates| Y["Log Clean No-Candidates Run_Log"]
    J -->|1..20 Candidates| K["Gemini 3.5 Flash-Lite: Evaluate & Draft"]
    K -->|API Error| Z
    K --> L["Validate Structured JSON & Rubric Sums"]
    L -->|Invalid| M["1 Bounded Repair Call -> Re-Validate"]
    M -->|Still Invalid| Z
    L -->|Valid| N["Converge & Write All Rows to Stories"]
    M -->|Valid| N
    N --> O["Post Up to 3 Slack Block Kit Cards"]
    O --> P["Update Slack ts/channel in Stories"]
    P --> Q["Log Real Tokens & Cost to Run_Log"]

    R["Reviewer Clicks Approve / Reject in Slack"] --> S["Slack Gateway (Node.js + TypeScript)"]
    S -->|Verify HMAC-SHA256 & 5m Timestamp| T["Immediate HTTP 200 Ack (<3s)"]
    T --> U["Async Forward w/ Bounded Retries -> n8n Webhook"]
    U --> V["Validate Action & Check Stories Pending State"]
    V -->|Already Decided| W["Return 200 Idempotent Ack"]
    V -->|Pending + Approve| X1["Check Approved_Content -> Append Once -> Mark Approved"]
    V -->|Pending + Reject| X2["Mark Rejected in Stories"]
    X1 --> X3["Slack chat.update (Remove Buttons, Show Decision)"]
    X2 --> X3
```

---

## Key Features

- **Fault-tolerant RSS/Atom collection:** Seven configured feeds (`OpenAI News`, `Google DeepMind`, `Hugging Face Blog`, `AWS Machine Learning Blog`, `NVIDIA Blog`, `arXiv cs.AI`, `Simon Willison's Weblog`). Any individual feed failure is logged in `Run_Log` without aborting the run.
- **Deterministic normalization & 3-stage deduplication:** Safe HTML stripping, strict date parsing, URL canonicalisation (lowercased host, removed fragments and `utm_*`/`ref`/`source`/`fbclid`/`gclid`), SHA-256 `story_id`, normalized `title_key`, and 30-day cross-run lookup in Google Sheets.
- **Cost-bounded Gemini evaluation:** Hard 20-candidate batch cap, one primary structured JSON evaluation call (`responseMimeType: "application/json"` + schema), strict Code-node validation, at most one bounded repair retry, and real token-based USD cost calculation.
- **Verified Slack interactivity:** Standalone TypeScript gateway (`services/slack-gateway`) verifies Slack HMAC-SHA256 signatures over exact raw bytes, enforces a 300-second replay window, returns HTTP 200 within Slack's 3-second limit, and forwards validated payloads asynchronously with bounded retries.
- **Idempotent Google Sheets persistence:** Tracks every evaluated item (`Stories`), appends approved items at most once (`Approved_Content`), and logs counts, source health, tokens, and estimated cost (`Run_Log`).

---

## Prerequisites

- **Docker** and **Docker Compose** (for local `n8n` + `slack-gateway`)
- **Node.js >= 20** (tested locally on `v22.14.0`) to run unit tests and validation scripts
- A **Google Gemini API key** with access to `gemini-3.5-flash-lite`
- A **Google account / Google Sheet** (`Scaler_AI_Trend_Radar`) with OAuth2 client credentials for n8n
- A **Slack workspace & Slack App** with `chat:write` bot scope and Interactivity enabled
- An **HTTPS tunnel** (e.g., `cloudflared`) during live Slack button demos to expose **only** `slack-gateway` (`127.0.0.1:3001`)

---

## n8n Cloud + Vercel Serverless Deployment

For **n8n Cloud** (where custom Node.js services cannot run inside n8n), deploy [services/slack-gateway](services/slack-gateway) to **Vercel Serverless Functions** (`src/index.ts` / `api/slack/actions.ts` + `api/health.ts` + `vercel.json`, using `@vercel/functions` `waitUntil(...)` so forwarding completes after returning `HTTP 200` within Slack's 3-second SLA) and authenticate the public n8n Cloud webhook with `headerAuth` (`x-gateway-secret`). See Section 0 of [docs/setup-guide.md](docs/setup-guide.md) for the exact step-by-step commands.

## Local Setup (Optional Self-Hosted Docker)

1. **Copy environment placeholders:**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` and set a strong `N8N_ENCRYPTION_KEY` and your `SLACK_SIGNING_SECRET`. Never commit `.env`.

2. **Start Docker Compose:**
   ```bash
   docker compose up -d --build
   ```
   - `n8n` editor runs locally at `http://localhost:5678` (bound strictly to `127.0.0.1`, never exposed publicly).
   - `slack-gateway` listens locally at `http://127.0.0.1:3001` (`GET /health`).

3. **Create the Google Sheet:**
   Follow [docs/setup-guide.md](file:///d:/Projects/scaler-ai-trend-radar/docs/setup-guide.md) to create `Scaler_AI_Trend_Radar` with the exact header rows for `Stories`, `Approved_Content`, and `Run_Log`.

---

## Configuring Credentials & Importing Workflows

Detailed step-by-step instructions live in [docs/setup-guide.md](file:///d:/Projects/scaler-ai-trend-radar/docs/setup-guide.md). Summary:

1. **Create n8n Credentials in the UI (`http://localhost:5678`):**
   - **Header Auth** (`httpHeaderAuth`): Name = `x-goog-api-key`, Value = your Gemini API key.
   - **Slack API** (`slackApi`): Access Token = your Slack Bot User OAuth Token (`xoxb-...`).
   - **Google Sheets OAuth2 API** (`googleSheetsOAuth2Api`): Complete Google OAuth consent.
2. **Import both workflows** (`Workflows -> Import from File`):
   - [workflows/daily-trend-radar.json](file:///d:/Projects/scaler-ai-trend-radar/workflows/daily-trend-radar.json)
   - [workflows/slack-approval-handler.json](file:///d:/Projects/scaler-ai-trend-radar/workflows/slack-approval-handler.json)
3. **Bind credentials & spreadsheet/channel IDs:**
   - In `Initialize Run Context` (Workflow A), replace `REPLACE_WITH_GOOGLE_SHEET_ID` and `REPLACE_WITH_SLACK_CHANNEL_ID`.
   - In `Load Config & Validate Action` (Workflow B), replace `REPLACE_WITH_GOOGLE_SHEET_ID`.
   - Select your three created credentials on the Gemini HTTP, Google Sheets, and Slack HTTP nodes.
4. **Publish / Activate Workflow B** (`Slack Approval Handler`) so `/webhook/slack-approval` listens at `http://n8n:5678/webhook/slack-approval` on the internal Docker network.
5. **Run manually & on schedule:**
   - Click **Execute Workflow** on Workflow A (`Manual Test Trigger`) to test anytime.
   - Publish / Activate Workflow A to enable the daily **08:30 `Asia/Kolkata`** schedule.

---

## Configuring Slack Interactivity Request URL

Slack requires a public HTTPS endpoint for interactive button clicks. Expose **only** the Slack gateway (never the n8n editor):

```bash
cloudflared tunnel --url http://127.0.0.1:3001
```

Copy the generated `https://...` URL, append `/slack/actions` (e.g., `https://your-tunnel.trycloudflare.com/slack/actions`), and paste it into your Slack App under **Interactivity & Shortcuts -> Request URL**.

---

## Running Tests and Checks

Run all locally executable tests, TypeScript checks, JSON/workflow validation, and RSS feed checks:

```bash
# 1. Slack gateway typecheck and unit/HTTP tests (28 tests)
cd services/slack-gateway
npm install
npm run typecheck
npm test

# 2. Core helpers, fixtures, and embedded n8n workflow JS tests (19 tests)
cd ../..
npm install
npm run typecheck
npm run validate:repo
npm test

# 3. Live RSS/Atom endpoint reachability check
npm run check:sources
```

---

## Known Limitations

- **RSS excerpt depth:** Feeds sometimes contain only short summaries; the model flags `insufficient_evidence` instead of inventing facts, and arXiv items are explicitly treated as non-peer-reviewed preprints.
- **No full-article crawling or semantic vector dedup:** Out of scope for the 2-day prototype; rewritten syndicated titles with different URLs can evade URL/title-key dedup.
- **Local host availability:** Self-hosted Docker n8n runs scheduled jobs only while the host computer is powered on and online.
- **Live credentials required for end-to-end verification:** Unit tests, workflow graph validation, and live RSS reachability ran locally; live Gemini, Slack, and Google Sheets executions await user credentials (see [docs/test-results-day-run.md](file:///d:/Projects/scaler-ai-trend-radar/docs/test-results-day-run.md)).

---

## 2-Minute Demo Script

1. **0:00–0:15 (Problem & Architecture):** Show `README.md` Mermaid diagram and `config/sources.json` — explain filtering noisy AI news down to 3 high-signal developer stories with human approval.
2. **0:15–0:35 (Workflow A):** Open `Scaler AI Trend Radar - Daily Trend Radar` in n8n, point out `08:30 IST` + `Manual Test Trigger`, 7 RSS branches, deterministic filters, and `20`-candidate Gemini cap; click **Execute Workflow**.
3. **0:35–0:55 (`Stories` Tab):** Open Google Sheets `Stories` tab showing both selected and rejected items, integer rubric breakdowns, and a rejected funding/stale story reason.
4. **0:55–1:20 (Slack Card):** Open the Slack channel showing a Block Kit card with summary, why it matters to Scaler, LinkedIn hook, Instagram caption, creative idea, and source link.
5. **1:20–1:40 (Approve + Idempotency):** Click **Approve**, show the card update to `[APPROVED]` (buttons removed) and the single appended row in `Approved_Content`.
6. **1:40–2:00 (`Run_Log`, Cost & Limitations):** Show `Run_Log` token usage and estimated USD cost, highlight time-of-day manual runs, and note one limitation (RSS-only excerpts) + next step (article-body allowlist extraction).
