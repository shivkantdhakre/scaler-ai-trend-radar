# Setup Guide — Scaler AI Trend Radar

Follow these steps to provision Google Sheets, Gemini, Slack, **n8n Cloud + Vercel Serverless** (recommended production setup), or optional local Docker Compose. **Never paste API keys, Slack tokens, or shared secrets into chat or commit them to Git.**

---

## 0. Production Deployment on n8n Cloud + Vercel Serverless (Recommended)

Because **n8n Cloud** cannot host custom Node.js services and Slack requires raw-byte HMAC-SHA256 verification plus an `HTTP 200` acknowledgement within **3 seconds**:

1. **n8n Cloud Credentials** (*Credentials → Add Credential*):
   - **Google Sheets OAuth2 API** (`googleSheetsOAuth2Api`): sign in with Google (Editor access on `Scaler_AI_Trend_Radar`; no localhost callback URI needed on n8n Cloud).
   - **Slack API** (`slackApi`): Bot User OAuth Token (`xoxb-...`) with `chat:write`, bot invited to the review channel.
   - **Header Auth** (`httpHeaderAuth`) #1 — *Gemini API Key*: header name `x-goog-api-key`, value = your Gemini API key.
   - **Header Auth** (`httpHeaderAuth`) #2 — *Slack Gateway Webhook Auth*: header name `x-gateway-secret`, value = a long random secret generated locally (must match `GATEWAY_TO_N8N_SECRET` on Vercel; rotate immediately if ever exposed).
2. **Deploy `services/slack-gateway` to Vercel Functions**:
   - In Vercel Project Settings → **General → Root Directory**, set **`services/slack-gateway`** (required for Git-triggered deploys from the monorepo so Vercel builds `services/slack-gateway/src/index.ts` instead of the repo root).
   ```bash
   cd services/slack-gateway
   vercel login
   vercel link
   vercel env add SLACK_SIGNING_SECRET production
   vercel env add N8N_APPROVAL_WEBHOOK_URL production   # https://<instance>.app.n8n.cloud/webhook/slack-approval
   vercel env add GATEWAY_TO_N8N_SECRET production      # exact same value as Header Auth #2
   ```
   For Git-connected projects, push to `main` after setting **Root Directory** to `services/slack-gateway` (or run `vercel --prod` from the repo root).
   Verify `GET https://<your-gateway>.vercel.app/health` returns `{"status":"ok",...}` with all `*_configured` flags `true`.
   > Vercel Web Standard handlers (`api/slack/actions.ts`) read raw bytes before any JSON/form parsing and wrap forwarding inside `@vercel/functions`'s `waitUntil(...)` so the n8n Cloud call completes reliably after returning `HTTP 200` to Slack.
3. **Configure Slack Interactivity**:
   - In your Slack App → **Interactivity & Shortcuts**, set **Request URL** to `https://<your-gateway>.vercel.app/slack/actions`.
   - Do **not** point Slack directly at an unauthenticated n8n Cloud webhook URL.
4. **Workflows in n8n Cloud** (`Scaler AI Trend Radar` folder):
   - Activate the **shared Error Workflow** (`Notify on Trend Radar workflow error`) first and link it as `settings.errorWorkflow` on both workflows.
   - Bind all credentials and verify `Daily 08:30 IST Schedule` under workflow `timezone: "Asia/Kolkata"`.
   - Activate **Slack Approval Handler** and **Daily Trend Radar** only after end-to-end tests pass.

---

## 1. Create the Google Sheet (`Scaler_AI_Trend_Radar`)

1. Sign in to Google Sheets and create a new spreadsheet named **`Scaler_AI_Trend_Radar`**.
2. Copy the Spreadsheet ID from the URL (`https://docs.google.com/spreadsheets/d/<GOOGLE_SHEET_ID>/edit`).
3. Rename/create three tabs with these **exact** case-sensitive header rows in Row 1:

### Tab 1: `Stories` (25 columns, A1:Y1)
```text
story_id,run_id,title,source_id,source_name,published_at,event_date,source_url,topic_category,total_score,score_breakdown_json,decision,decision_reason,evidence_limitations,short_summary,why_scaler_should_post,linkedin_hook,instagram_caption,creative_idea,approval_status,approved_by,decision_at,slack_channel_id,slack_message_ts,created_at
```

### Tab 2: `Approved_Content` (14 columns, A1:N1)
```text
story_id,run_id,approved_at,approved_by,title,source_name,source_url,topic_category,total_score,why_scaler_should_post,linkedin_hook,instagram_caption,creative_idea,approval_status
```

### Tab 3: `Run_Log` (18 columns, A1:R1)
```text
run_id,run_started_at,run_finished_at,trigger_type,candidate_count_raw,candidate_count_after_filters,candidate_count_duplicate,candidate_count_ai_evaluated,selected_count,rejected_count,rss_sources_ok,rss_sources_failed,model_id,input_tokens,output_tokens,estimated_cost_usd,workflow_status,error_summary
```

> **Tip:** You can import a 1-line CSV for each header row via `File -> Import -> Replace current sheet` to avoid typos. Ensure the Google account you connect in n8n has **Editor** permission on the sheet.

---

## 2. Create the Slack App

1. Go to [api.slack.com/apps](https://api.slack.com/apps) -> **Create New App** -> **From scratch**.
2. Name it `Scaler AI Trend Radar` and pick your review workspace.
3. Under **OAuth & Permissions -> Bot Token Scopes**, add:
   - `chat:write`
4. Install the app to your workspace and copy:
   - **Bot User OAuth Token** (`xoxb-...`)
5. Under **Basic Information -> App Credentials**, copy:
   - **Signing Secret**
6. Create or pick a review channel (e.g., `#ai-trend-radar`), invite the bot (`/invite @Scaler AI Trend Radar`), and copy the **Channel ID** (from channel details, e.g. `C0123456789`).

---

## 3. Obtain a Gemini API Key

1. Create an API key in Google AI Studio or Google Cloud with access to `gemini-3.5-flash-lite`.
2. Verify billing/rate tier and note current pay-as-you-go pricing (see [docs/cost-report.md](file:///d:/Projects/scaler-ai-trend-radar/docs/cost-report.md)).

---

## 4. Start Local Docker Stack

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Edit `.env` and populate:
   - `N8N_ENCRYPTION_KEY`: generate a long random hex/base64 secret (do not change it later or saved credentials become unreadable).
   - `SLACK_SIGNING_SECRET`: paste your Slack Signing Secret.
   - `GATEWAY_TO_N8N_SECRET`: generate a random shared secret (at least 16 characters; matches n8n `Header Auth` webhook credential if enabled).
3. Start the containers:
   ```bash
   docker compose up -d --build
   ```
4. Verify health:
   - Gateway health: `curl http://127.0.0.1:3001/health` -> `{"status":"ok",...}`
   - n8n editor: open `http://localhost:5678` and finish initial local owner setup.

> **Important:** The local machine must stay powered on and connected for the daily `08:30 IST` cron schedule to fire.

---

## 5. Configure Credentials & Import Workflows in n8n

Open `http://localhost:5678`:

### A. Create Credentials (`Credentials -> Add Credential`)
1. **Header Auth** (`httpHeaderAuth`):
   - Credential Name: `Gemini API Key (x-goog-api-key)`
   - Name: `x-goog-api-key`
   - Value: `<YOUR_GEMINI_API_KEY>`
2. **Slack API** (`slackApi`):
   - Credential Name: `Slack Bot API`
   - Access Token: `<YOUR_SLACK_BOT_TOKEN>`
   - Signature Secret (optional here; verified by gateway): `<YOUR_SLACK_SIGNING_SECRET>`
3. **Google Sheets OAuth2 API** (`googleSheetsOAuth2Api`):
   - Credential Name: `Google Sheets account`
   - Follow Google Cloud Console OAuth Web App setup (redirect URI `http://localhost:5678/rest/oauth2-credential/callback`) and click **Sign in with Google**.

### B. Import Both Workflows
1. Import [workflows/daily-trend-radar.json](file:///d:/Projects/scaler-ai-trend-radar/workflows/daily-trend-radar.json).
   - Open **Initialize Run Context** and replace:
     - `REPLACE_WITH_GOOGLE_SHEET_ID` -> your Spreadsheet ID
     - `REPLACE_WITH_SLACK_CHANNEL_ID` -> your Slack Channel ID
   - Open every Google Sheets, Gemini HTTP, and Slack HTTP node and confirm the credential dropdown points to your created credentials.
2. Import [workflows/slack-approval-handler.json](file:///d:/Projects/scaler-ai-trend-radar/workflows/slack-approval-handler.json).
   - Open **Load Config & Validate Action** and replace `REPLACE_WITH_GOOGLE_SHEET_ID` with the same Spreadsheet ID.
   - Bind the Google Sheets and Slack credentials on all Sheets/Slack nodes.
   - Toggle **Publish / Active** ON so the production webhook `/webhook/slack-approval` is active.

---

## 6. Expose Slack Gateway via HTTPS Tunnel

Run an HTTPS tunnel exposing **only port 3001** (never port 5678):

```bash
cloudflared tunnel --url http://127.0.0.1:3001
```

In your Slack App settings -> **Interactivity & Shortcuts**:
- Turn **Interactivity** ON.
- Set **Request URL** to `https://<your-tunnel-domain>/slack/actions`.
- Save changes.

---

## 7. First Manual End-to-End Test

1. Confirm `npm run check:sources` shows RSS feeds reachable from your network.
2. Open **Scaler AI Trend Radar - Daily Trend Radar** in n8n and click **Execute Workflow** (`Manual Test Trigger`).
3. Inspect execution data across `Normalize Feed Items` -> `Cross-Run Dedup & Shortlist Top 20` -> `Validate Gemini Response` -> `Append Stories to Sheet` -> `Post Slack Approval Card` -> `Append Final Run_Log`.
4. Verify `Stories` and `Run_Log` rows in Google Sheets.
5. Click **Approve** on one Slack card and **Reject** on another; confirm:
   - Slack card updates to `[APPROVED]` / `[REJECTED]` with buttons removed.
   - `Approved_Content` contains only the approved story.
   - Clicking an already-decided message or replaying the webhook returns an idempotent `200` without duplicating `Approved_Content`.
