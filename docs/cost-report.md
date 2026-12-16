# Cost Report — Scaler AI Trend Radar

> **Pricing Verification Notice:** Token rates in [config/cost.json](file:///d:/Projects/scaler-ai-trend-radar/config/cost.json) reflect standard Gemini 3.5 Flash-Lite pay-as-you-go pricing assumptions documented at project design time. Always re-check Google Cloud / Gemini API pricing pages, regional endpoints, exchange rates, and applicable taxes (such as GST) before production budgeting.

---

## 1. Model Pricing Assumptions (`gemini-3.5-flash-lite`)

| Pricing Tier | Input Rate (per 1M tokens) | Output Rate (per 1M tokens) | Configurable Field (`config/cost.json`) |
|---|---:|---:|---|
| **Global Standard (Default)** | **$0.30** | **$2.50** | `rates_per_1m_tokens.global` |
| Non-Global Endpoint | $0.33 | $2.75 | `rates_per_1m_tokens.non_global` |

---

## 2. Illustrative Cost Estimate vs. Fixture Simulation

### A. Illustrative Daily Run Assumption (20 candidates)
Assuming **20,000 input tokens** and **3,000 output tokens** per daily run over **30 runs/month**:

- **Global standard tier:**
  - Input: `20,000 / 1,000,000 × $0.30 = $0.0060`
  - Output: `3,000 / 1,000,000 × $2.50 = $0.0075`
  - **Total per daily run:** **`$0.0135`**
  - **30-run monthly API cost:** **`$0.4050` / month**
- **Non-global tier:**
  - Input: `20,000 / 1,000,000 × $0.33 = $0.0066`
  - Output: `3,000 / 1,000,000 × $2.75 = $0.00825`
  - **Total per daily run:** **`$0.01485`**
  - **30-run monthly API cost:** **`$0.4455` / month**

### B. Measured Fixture Simulation Cost (`valid-evaluation-response.json`)
For the 5-candidate deterministic fixture response (`4,820` input tokens + `1,410` output tokens):
- Input: `4,820 / 1,000,000 × $0.30 = $0.001446`
- Output: `1,410 / 1,000,000 × $2.50 = $0.003525`
- **Calculated fixture run cost:** **`$0.004971`** *(this is a fixture calculation, not a live Gemini billing charge; live `Run_Log` records real `usageMetadata` returned by the API).*

---

## 3. Cost Controls Implemented in Code & Workflow

1. **Zero paid news APIs:** Collects directly from 7 free RSS/Atom feeds.
2. **Pre-AI deterministic pruning:** Rejects missing-metadata items, >48h stale articles, exact duplicates, 30-day Sheets history duplicates, and obvious finance/corporate/promo noise before calling Gemini.
3. **20-candidate hard cap:** `Cross-Run Dedup & Shortlist Top 20` caps every Gemini batch at 20 items (`summary` truncated to 800 characters).
4. **Zero-candidate short-circuit:** Runs with 0 surviving candidates skip Gemini completely (`$0.00`).
5. **Single batch evaluation + bounded repair:** Only 1 main Gemini call per run, plus at most 1 repair call if JSON validation fails.
6. **Output ceiling:** `maxOutputTokens` is capped at `8192` (raised from `4096` after a live 20-candidate run hit `MAX_TOKENS` at 4,079 output tokens), and Google Search grounding is disabled.
7. **Alert threshold:** `config/cost.json` sets `daily_cost_alert_threshold_usd: 0.25`.

---

## 4. Infrastructure & Account Costs (Reported Separately)

Model API cost is kept separate from hosting and third-party platform fees:

| Component | Cost Treatment |
|---|---|
| **Gemini 3.5 Flash-Lite API** | Counted above (~`$0.41/month` under stated volume assumption; verify current taxes/rates). |
| **n8n Community Edition** | Free open-source software when self-hosted; requires an always-on machine or cloud VM for `08:30 IST` cron execution. |
| **Local Docker Runtime** | Zero incremental server rent if running on an existing workstation; electricity and internet connectivity are excluded. |
| **Cloudflare Tunnel (or HTTPS tunnel)** | Required only for Slack interactivity callback; verify current free-tier limits before production reliance. |
| **Slack & Google Sheets** | Uses team Slack workspace and Google account/Workspace quotas. |

**Budget summary:** Under the stated token-volume assumption, **estimated Gemini API usage alone is well below the ₹500/month reference target**; total operating cost depends on hosting choices, currency exchange rates, and applicable taxes.
