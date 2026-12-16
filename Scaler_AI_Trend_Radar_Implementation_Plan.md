# Scaler AI Trend Radar — Complete Implementation Plan

**Assignment:** Take-home assignment — Intern, Tech & AI (Marketing Team), Scaler  
**Selected option:** Option 2 — Daily AI Trend Radar  
**Version:** 1.0  
**Build window:** 2 days  
**Timezone:** `Asia/Kolkata` (IST)  
**Primary workflow engine:** n8n Community Edition (self-hosted)  
**AI model:** Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`)  
**Approval interface:** Slack Block Kit interactive buttons  
**Required output store:** Google Sheets

---

## 1. Project summary

Scaler's marketing team needs a dependable way to spot timely AI and engineering developments that matter to working software engineers and data professionals. A broad search for “AI news” produces too much noise: funding announcements, acquisitions, market news, generic corporate updates and recycled commentary.

**Scaler AI Trend Radar** is a scheduled n8n workflow that collects items from selected RSS feeds, removes stale and duplicate stories, filters out clearly irrelevant topics, asks Gemini to rank a bounded shortlist, and drafts social content for up to three stories. It sends each selected story to Slack for a human decision. Only approved stories are copied to the approved-content tab in Google Sheets.

The prototype is intentionally an editorial assistant, not an autonomous publisher. It does not post to LinkedIn or Instagram. A human must approve every story before it enters the approved-content queue.

### Success statement

Every morning, the workflow should produce **up to three source-linked, audience-relevant AI/technology stories**, explain why each matters to Scaler's audience, generate a LinkedIn hook, an Instagram caption and a creative direction, and request a human approval in Slack. It must record both selected and rejected candidates and report actual model usage and estimated API cost.

### Assignment requirements mapped to the build

| Scaler requirement | Implementation evidence |
|---|---|
| Research note: audience, scope, tools and sources | `docs/research-note.md` |
| Define topics to post on and leave out | Research note and `config/editorial-policy.json` |
| Explain source selection | Research note and `config/sources.json` |
| Explain low-cost strategy | Cost section and `docs/cost-report.md` |
| Daily n8n workflow | `workflows/daily-trend-radar.json` |
| Select top three stories and explain why | Gemini evaluation output and `Stories` sheet |
| LinkedIn hook, Instagram caption, creative idea and source link | Slack story card and `Stories` sheet |
| Slack Approve and Reject buttons | Slack Block Kit messages and approval handler |
| Save approved stories to Google Sheets | `Approved_Content` tab |
| Demonstrate at different times | Run log plus three timestamped manual test runs |
| Show what was selected and rejected for one day | `docs/test-results-day-run.md` |
| Show AI calls and cost per day | `Run_Log` tab and cost report |
| Export n8n workflow JSON and screenshots | `workflows/` and `screenshots/` |
| Explain tools used, limitations, cost, deferred feature and next steps | `docs/implementation-notes.md` |

---

## 2. Product scope

### 2.1 Intended users

- Scaler's technology marketing team.
- Content strategists and social media managers who need timely, technically credible topics.
- Reviewers who approve, reject or revise potential stories before publication.

### 2.2 Topics to include

1. **Foundation models and model releases:** meaningful releases, capability changes, model cards, API changes and availability changes.
2. **AI developer tools:** coding assistants, IDE integrations, agent frameworks, SDKs and developer platforms.
3. **Open-source AI:** useful model releases, inference runtimes, libraries, benchmarks and notable project updates.
4. **AI engineering:** RAG, evaluation, agents, tool use, vector databases, serving, observability and production patterns.
5. **ML and AI infrastructure:** inference efficiency, GPUs/accelerators, deployment, data pipelines and cost optimisation.
6. **Applied research:** research with a plausible practical implication for engineers or data professionals.
7. **AI security and reliability:** prompt injection, model vulnerabilities, evaluation, privacy and safety developments that affect builders.

### 2.3 Topics to exclude

- Funding rounds, acquisitions and investor announcements unless there is a direct, material technical release in the same source item.
- Stock prices, market movements and financial commentary.
- Routine executive appointments, earnings and generic corporate announcements.
- Generic AI opinion pieces without new evidence, tools or practical guidance.
- Promotional webinars, events, courses and product advertisements.
- Recycled stories with no meaningful new information.
- Speculative predictions presented as facts.
- General technology stories with no clear connection to AI, software engineering or data work.

### 2.4 In scope

- RSS feed collection and source-level attribution.
- Feed item normalisation.
- Configurable freshness window and duplicate detection.
- Deterministic topic exclusions before the model call.
- AI relevance scoring and reasoned selection/rejection.
- Content drafts for LinkedIn and Instagram.
- One creative direction per selected story.
- Slack approval/rejection buttons.
- Google Sheets audit trail and approved-content queue.
- Token/cost reporting, execution status and error logging.
- Manual test execution and a scheduled daily execution.

### 2.5 Out of scope for the two-day prototype

- Automatic publishing to LinkedIn, Instagram, Threads or any other social platform.
- Image generation, graphic rendering or video generation.
- A full web crawler or paywalled article extraction system.
- A multi-agent architecture, vector database or semantic-search engine.
- Sentiment analysis, audience analytics or engagement prediction.
- A public-facing web dashboard.
- Full editorial calendar management.
- Guaranteeing that every RSS item is fact-checked against the complete article. The prototype uses the information available in the feed and labels evidence limitations.

**One deliberate non-build:** automatic social publishing is excluded. The assignment asks for a content workflow and a human approval step; auto-publishing would add permissions and failure modes without improving the core evaluation.

---

## 3. Architecture overview

### 3.1 Logical flow

```mermaid
flowchart TD
    A[Schedule Trigger: 08:30 IST] --> C[Collect RSS feeds]
    B[Manual Trigger: test runs] --> C
    C --> D[Normalize feed records]
    D --> E[Freshness and topic filters]
    E --> F[Canonical URL and title deduplication]
    F --> G[Check recent Story IDs in Google Sheets]
    G --> H[Limit shortlist to 20 candidates]
    H --> I[Gemini relevance evaluation and drafting]
    I --> J[Validate structured JSON]
    J --> K[Write all evaluations to Stories tab]
    K --> L[Post up to 3 Slack approval cards]
    L --> M[Write run metrics and token usage]

    N[Slack Approve / Reject click] --> O[Slack Request Gateway]
    O --> P[Verify signature and timestamp]
    P --> Q[Return HTTP 200 acknowledgement]
    Q --> R[Forward valid action to n8n]
    R --> S[Check pending state and idempotency]
    S --> T{Decision}
    T -->|Approve| U[Append to Approved_Content]
    T -->|Reject| V[Update Stories status]
    U --> W[Update Slack message]
    V --> W
```

### 3.2 Main components

| Component | Responsibility | Why it is used |
|---|---|---|
| n8n | Schedule, RSS ingestion, filtering, model calls, storage and orchestration | Assignment explicitly asks for n8n; visible and exportable workflow |
| RSS sources | Primary announcement and research discovery | No paid search API required; source URL remains traceable |
| Gemini 3.5 Flash-Lite | Structured relevance evaluation and social draft generation | Low-cost model with structured output support |
| Google Sheets | Candidate log, approval queue and run history | Easy for the marketing team to inspect; explicitly required |
| Slack Block Kit | Human approve/reject interaction | Keeps editorial review in the team's working channel |
| Slack request gateway | Verify Slack signatures, acknowledge promptly, forward approved payload | Keeps signing-secret verification outside a slow n8n run |
| Docker Compose | Local repeatable n8n + gateway setup | Reproducible demonstration environment |
| Cloudflare Tunnel or equivalent HTTPS tunnel | Expose only the approval gateway during the demo | Slack needs a publicly reachable HTTPS Request URL |

### 3.3 Why use a small Slack gateway?

Slack interactive requests must receive an HTTP 200 acknowledgement within three seconds. The gateway will:

1. Receive the URL-encoded interaction request.
2. Preserve the exact raw request body.
3. Verify `X-Slack-Signature` using the Slack Signing Secret and HMAC-SHA256.
4. Reject stale timestamps (older than five minutes) and invalid signatures.
5. Parse the `payload` JSON and validate the expected action ID.
6. Return HTTP 200 immediately after successful validation.
7. Forward the validated decision asynchronously to the internal n8n approval webhook, with bounded retries and structured logs.

This avoids relying on a multi-node n8n execution to meet Slack's acknowledgement deadline. The gateway does not make editorial decisions; n8n remains responsible for the approval state and Google Sheets updates.

---

## 4. RSS source strategy

Start with these seven sources. Verify each feed during setup; if one endpoint is unavailable or malformed, mark it disabled in the configuration and continue with the remaining feeds. Do not silently treat an empty feed as a successful source check.

| Source | Feed URL | Source type | Editorial value |
|---|---|---|---|
| OpenAI News | `https://openai.com/news/rss.xml` | Primary | Model, research, product and API announcements |
| Google DeepMind | `https://deepmind.google/blog/rss.xml` | Primary | Frontier model and research developments |
| Hugging Face Blog | `https://huggingface.co/blog/feed.xml` | Primary / ecosystem | Open models, libraries, datasets and tooling |
| AWS Machine Learning Blog | `https://aws.amazon.com/blogs/machine-learning/feed/` | Primary / engineering | Implementation patterns, AWS AI/ML services and production guidance |
| NVIDIA Blog | `https://blogs.nvidia.com/feed/` | Primary / infrastructure | Accelerators, inference, AI software and infrastructure |
| arXiv cs.AI | `https://rss.arxiv.org/rss/cs.AI` | Research repository | New AI research; treat submissions as preprints unless publication status is verified |
| Simon Willison's Weblog | `https://simonwillison.net/atom/everything/` | Independent technical commentary | Practical LLM experiments, tools and engineering analysis |

### 4.1 Source-selection rationale

- Prefer primary sources for product and model announcements.
- Include a research feed for genuinely new technical work, but do not describe an arXiv preprint as peer-reviewed.
- Include one independent technical writer to surface practical experiments and interpretation that official announcements may not explain.
- Avoid relying entirely on corporate press releases.
- Keep every source's name and original URL with each candidate.

### 4.2 Feed collection behaviour

- Use one n8n RSS Read node per source.
- Give every source a stable `source_id` and a display name.
- Merge the feed outputs into one stream.
- Normalise common variations in RSS/Atom fields (`title`, `link`, `pubDate`/`isoDate`, `contentSnippet`, `content`, `creator`, `guid`).
- Store the raw feed publication timestamp and the parsed UTC timestamp.
- Store the source URL and canonical article URL separately.
- Apply a per-source fetch cap (initially 20 latest items) to avoid one high-volume feed dominating the run.
- Continue when one source fails; record the source failure in `Run_Log`.

### 4.3 Freshness policy

Use a configurable default lookback of **48 hours** so the weekend or an RSS delay does not cause the system to miss all relevant content. Freshness scoring rewards newer items:

| Age at run time | Freshness points |
|---|---:|
| 0–6 hours | 10 |
| More than 6–12 hours | 9 |
| More than 12–24 hours | 7 |
| More than 24–48 hours | 4 |
| Older than 48 hours | 0 and reject by default |

Record both `published_at` and `event_date` when an event date is explicitly stated in the feed text. Do not infer an event date from the publication date. If the event date is absent, use `null` and say it is unknown.

---

## 5. Candidate data model and deduplication

### 5.1 Normalised candidate schema

Each feed item should be converted to this structure before filtering:

```json
{
  "story_id": "sha256-derived-id",
  "source_id": "openai_news",
  "source_name": "OpenAI News",
  "title": "Example release title",
  "url": "https://example.com/article",
  "canonical_url": "https://example.com/article",
  "published_at": "2026-12-16T01:00:00.000Z",
  "event_date": null,
  "summary": "Text supplied by the RSS feed",
  "content_excerpt": "Optional longer RSS content, stripped of HTML",
  "author": null,
  "collected_at": "2026-12-16T03:00:00.000Z",
  "source_priority": 1
}
```

### 5.2 Stable story ID

Generate a deterministic `story_id` from the normalised canonical URL using SHA-256. Canonicalise URLs by:

- Removing fragments.
- Removing common tracking query parameters (`utm_*`, `ref`, `source`, `fbclid`, `gclid`).
- Removing a trailing slash where safe.
- Lowercasing the hostname.
- Keeping meaningful path and query parameters.

Also create a normalised title key (lowercase, trim, punctuation collapsed, whitespace normalised). Use it as a secondary near-duplicate check when the same announcement appears with slightly different tracking URLs.

### 5.3 Deduplication order

1. Deduplicate within the current run by `story_id`.
2. Check `story_id` against recent rows in the `Stories` tab (default: last 30 days).
3. Check the normalised title key against recent records to catch common syndicated copies.
4. If two sources refer to the same item, retain the preferred primary source and record the other source names as `duplicate_sources` if practical.
5. Do not use an embedding model or vector database for this prototype.

### 5.4 Persistence strategy

Google Sheets is the reviewable source of truth for this prototype. The workflow should read recent Story IDs before a Gemini call and write every evaluated item to the `Stories` tab after validation. For a larger production system, replace whole-sheet reads with a database or a bounded lookup table; that is not necessary for the two-day assignment.

---

## 6. Filtering and scoring engine

### 6.1 Deterministic pre-filtering

Before calling Gemini:

- Reject missing titles or missing article URLs.
- Reject invalid dates and items older than the configured freshness window.
- Reject exact duplicates.
- Reject obvious promotional/event items using configurable terms.
- Apply topic exclusions for funding, acquisitions, stock-market and generic corporate news unless the RSS item contains a distinct technical release. A keyword match should be recorded as a pre-filter reason, not treated as proof that the story is irrelevant.
- Limit the AI shortlist to the 20 strongest remaining candidates using source priority, date and non-AI heuristics.

Do not discard all items from a source just because a title includes an excluded term; preserve an exception path for stories whose core subject is a technical product or research release.

### 6.2 AI scoring rubric

The model assigns a score from 0 to the stated maximum for each criterion:

| Criterion | Maximum | What the score measures |
|---|---:|---|
| Audience relevance | 30 | Direct relevance to working engineers, AI engineers, ML engineers and data professionals |
| Practical technical usefulness | 25 | Whether the story offers a tool, capability, method, release, benchmark or actionable technical insight |
| Novelty and significance | 20 | Whether it represents a meaningful new development rather than a routine update or recycled coverage |
| Source credibility | 15 | Whether the source is primary, reputable or clearly identified as an independent/preprint source |
| Freshness | 10 | How recently the story was published, using the timestamp supplied to the model |
| **Total** | **100** | |

Eligibility rules:

- Score of 80–100: strong candidate.
- Score of 70–79: eligible candidate.
- Score below 70: reject.
- A hard-excluded topic or stale item is rejected regardless of score.
- Select fewer than three if fewer than three candidates meet the rules. Never pad the list with weak stories.
- Prefer source diversity where scores are close; default maximum one selected story per source, relaxed only if fewer than three eligible sources exist.

### 6.3 AI evaluation output

For every candidate, return:

- `story_id`
- `decision`: `selected` or `rejected`
- `total_score`
- `score_breakdown`
- `topic_category`
- `audience_relevance_reason`
- `technical_significance`
- `selection_reason` or `rejection_reason`
- `evidence_limitations`
- `published_at`
- `event_date` (nullable)

For selected candidates only, also return:

- `short_summary`
- `why_scaler_should_post`
- `linkedin_hook`
- `instagram_caption`
- `creative_idea`
- `source_url`

The AI must never invent figures, benchmark results, release dates, product capabilities or direct quotations. Use only the title, source name, publication date, URL and RSS summary/content excerpt supplied to the model. When evidence is too thin, mark the item `insufficient_evidence` and reject it or flag it for manual research; do not fabricate details.

---

## 7. Gemini integration

### 7.1 Model

Use the model ID:

```text
gemini-3.5-flash-lite
```

Use Google's GenerateContent API through an n8n HTTP Request node. Keep the model ID in configuration so it can be changed without rebuilding the workflow.

### 7.2 API endpoint

```text
POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent
```

Authentication:

```text
x-goog-api-key: <GEMINI_API_KEY>
Content-Type: application/json
```

Use a system instruction and user payload, and request structured JSON output (`responseMimeType: application/json` with a JSON schema where supported). Validate the parsed response in a Code node even when structured output is enabled.

### 7.3 Prompt design rules

- Give Gemini a maximum of 20 bounded candidates per execution.
- Include only short RSS excerpts, not complete page HTML.
- Include `story_id` and require it to be copied back unchanged.
- Explicitly prohibit invented facts, dates, numbers and quotations.
- Require a score breakdown that sums to 100 or less.
- Require one clear reason for every rejection.
- Ask for up to three stories, not exactly three.
- Generate platform-specific drafts, not generic copied text.
- Require the original source URL to be retained.
- Ask the model to distinguish publication date from event date.
- Keep output concise enough for Slack.

The full system prompt should live in `prompts/trend-evaluation-system.md` and be referenced from the workflow or copied into the Gemini node configuration.

### 7.4 Response validation

Reject or quarantine a model response if:

- It is not valid JSON.
- The `story_id` does not match a submitted candidate.
- It includes a selected story that was not in the input list.
- A score criterion is missing or the sum is inconsistent.
- It selects a hard-excluded story.
- It selects a story below the minimum threshold.
- It returns more than three selected stories.
- A selected story has no source URL or no explanation.
- Any required content field is empty.

If parsing fails, retry once with a compact repair instruction that contains the original response and schema. If validation still fails, log the failure and stop the approval-card branch. Never send malformed drafts to Slack.

---

## 8. Social content generation rules

### LinkedIn hook

- One or two concise sentences.
- Lead with the technical change or practical implication.
- Avoid clickbait and exaggerated claims.
- Avoid claiming that an announcement changes the industry unless the source supports that conclusion.
- Do not invent statistics or quote the source.

### Instagram caption

- Shorter and easier to scan than the LinkedIn copy.
- Use clear language for technology professionals.
- Use zero to three relevant hashtags; avoid hashtag stuffing.
- Do not add emojis by default unless they make the copy clearer.

### Creative idea

Provide a concrete visual direction that a designer can execute, such as:

- “Three-panel comparison: previous workflow vs new capability vs practical developer use case.”
- “A simple architecture diagram showing where the new tool fits in a typical AI application.”
- “A before/after workflow illustrating the engineering task affected by this release.”

Do not claim to have generated the graphic. This is a creative brief only.

---

## 9. Google Sheets design

Create a spreadsheet named:

```text
Scaler_AI_Trend_Radar
```

Create three tabs: `Stories`, `Approved_Content`, and `Run_Log`.

### 9.1 Stories tab

One row per evaluated candidate, including both selected and rejected stories.

| Column | Field | Notes |
|---|---|---|
| A | `story_id` | Stable unique ID |
| B | `run_id` | One ID per workflow execution |
| C | `title` | Original RSS title |
| D | `source_id` | Stable configured source ID |
| E | `source_name` | Source label |
| F | `published_at` | Parsed publication timestamp |
| G | `event_date` | Nullable; only when explicit |
| H | `source_url` | Original/canonical story URL |
| I | `topic_category` | AI topic classification |
| J | `total_score` | 0–100 |
| K | `score_breakdown_json` | JSON string for all five criteria |
| L | `decision` | `selected` / `rejected` |
| M | `decision_reason` | Explain why selected/rejected |
| N | `evidence_limitations` | Any missing or uncertain evidence |
| O | `short_summary` | Selected stories only |
| P | `why_scaler_should_post` | Selected stories only |
| Q | `linkedin_hook` | Selected stories only |
| R | `instagram_caption` | Selected stories only |
| S | `creative_idea` | Selected stories only |
| T | `approval_status` | `pending`, `approved`, `rejected`, `error` |
| U | `approved_by` | Slack user ID/name where available |
| V | `decision_at` | Timestamp of human decision |
| W | `slack_channel_id` | Used to update the Slack message |
| X | `slack_message_ts` | Used to update the Slack message |
| Y | `created_at` | Row creation timestamp |

### 9.2 Approved_Content tab

Append one row only after the story moves from `pending` to `approved`.

Suggested columns:

- `story_id`
- `run_id`
- `approved_at`
- `approved_by`
- `title`
- `source_name`
- `source_url`
- `topic_category`
- `total_score`
- `why_scaler_should_post`
- `linkedin_hook`
- `instagram_caption`
- `creative_idea`
- `approval_status`

Before appending, check whether the same `story_id` already exists in `Approved_Content`. This prevents duplicate rows if Slack retries an interaction or a reviewer clicks twice.

### 9.3 Run_Log tab

Suggested columns:

- `run_id`
- `run_started_at`
- `run_finished_at`
- `trigger_type` (`schedule` / `manual`)
- `candidate_count_raw`
- `candidate_count_after_filters`
- `candidate_count_duplicate`
- `candidate_count_ai_evaluated`
- `selected_count`
- `rejected_count`
- `rss_sources_ok`
- `rss_sources_failed`
- `model_id`
- `input_tokens`
- `output_tokens`
- `estimated_cost_usd`
- `estimated_cost_inr` (only if an exchange-rate assumption/source is documented)
- `workflow_status`
- `error_summary`

### 9.4 Google Sheets setup

- Create the spreadsheet manually once.
- Create the three tabs with the exact header rows before activating the workflow.
- Connect Google Sheets to n8n with OAuth2.
- Store the spreadsheet ID in n8n workflow configuration/credentials, not in public source code.
- Ensure the Google account used by n8n has edit access.
- Do not share the spreadsheet publicly for the demo; share it only with the intended reviewer if needed.

---

## 10. Slack approval experience

### 10.1 Slack app configuration

Create a Slack app for the prototype and enable Interactivity. Add the bot to the target channel, for example `#ai-trend-radar`.

Minimum bot scope:

- `chat:write`

Add `chat:write.public` only if the bot must post in public channels without first being invited. Prefer inviting the bot to the channel instead.

Required values:

- Bot User OAuth Token (`xoxb-...`) for posting/updating messages.
- Signing Secret for request verification.
- Channel ID for the review channel.

Do not add broad scopes that are not needed. Keep secrets in local environment variables or n8n credentials, never in Git.

### 10.2 Message layout

Post one Slack message per selected story with:

- Story title.
- Source name and publication date.
- Score and short reason for selection.
- “Why this matters to Scaler's audience.”
- LinkedIn hook.
- Instagram caption.
- Creative idea.
- Original source link.
- Approve and Reject buttons.

Use Slack Block Kit. Give the buttons stable `action_id` values such as:

- `trend_radar_approve`
- `trend_radar_reject`

Put a compact JSON value in the button payload containing `story_id`, `run_id` and intended decision. Do not put secrets or full drafts in the button value.

### 10.3 Approval state machine

```text
pending
  ├── Approve ──> approved
  └── Reject  ──> rejected

approved/rejected are terminal states for the prototype.
```

Rules:

- Only a `pending` story can be changed by a first valid decision.
- Repeated clicks are idempotent; do not append duplicate approved rows.
- A later click against a terminal state should return a friendly “already decided” response and leave the record unchanged.
- Record the Slack user ID and decision timestamp.
- Update the original Slack message to remove/disable the buttons and show the final status.
- If the Google Sheets update fails, log the error and send an operational alert. Do not show a successful approval state in Slack unless the storage update succeeded.

### 10.4 Slack gateway security

Implement a small Node.js service in `services/slack-gateway`.

Required behaviour:

1. Accept only `POST /slack/actions`.
2. Read the raw request body as bytes before parsing form data.
3. Read `X-Slack-Request-Timestamp` and `X-Slack-Signature` headers.
4. Reject requests without both headers.
5. Reject timestamps outside a five-minute tolerance.
6. Compute HMAC-SHA256 over `v0:{timestamp}:{rawBody}` using `SLACK_SIGNING_SECRET`.
7. Compare signatures with a constant-time comparison.
8. Parse `payload` from the form body only after signature verification.
9. Allow only the known action IDs and valid decisions.
10. Respond with HTTP 200 quickly after validation, then forward the validated payload to the internal n8n webhook with a short timeout and bounded retry policy.
11. Never log the signing secret, bot token or full raw payload.
12. Log request ID, story ID, action, status, retry count and error category.

The gateway should be reachable through HTTPS during the demo. Use a tunnel to expose the gateway port only; do not expose the n8n editor publicly.

---

## 11. n8n workflow specifications

Build two importable n8n workflows and one small gateway service.

### Workflow A — Daily Trend Radar

**Export file:** `workflows/daily-trend-radar.json`

Recommended node sequence:

| Step | Node | Purpose |
|---:|---|---|
| 1 | Schedule Trigger | Run daily at 08:30 in `Asia/Kolkata` |
| 2 | Manual Trigger | Run the same chain for demonstrations and tests |
| 3 | Edit Fields / Set | Load run configuration and create `run_id` |
| 4–10 | RSS Feed Read × 7 | Fetch each configured feed |
| 11–16 | Merge (append) | Merge all seven feed branches into one stream |
| 17 | Code | Normalise RSS fields and attach source metadata |
| 18 | Code | Apply freshness, URL validity and pre-filter rules |
| 19 | Code | Canonicalise URLs, generate story IDs and deduplicate current run |
| 20 | Google Sheets: Get Rows | Load recent Story IDs for cross-run deduplication |
| 21 | Code | Remove stories already evaluated in the last 30 days |
| 22 | Sort / Code | Prioritise by freshness and source priority |
| 23 | Limit | Keep at most 20 candidates for Gemini |
| 24 | IF | If no candidates, write a zero-candidate Run_Log and end cleanly |
| 25 | HTTP Request | Call Gemini `generateContent` with JSON output schema |
| 26 | Code | Parse JSON and validate IDs, score totals and selection rules |
| 27 | IF | If invalid, route through one bounded repair attempt; otherwise log error and stop |
| 28 | Google Sheets: Append/Update Rows | Write every evaluated candidate to `Stories` |
| 29 | IF / Loop | Process only selected stories, maximum three |
| 30 | HTTP Request | Call Slack `chat.postMessage` with Block Kit blocks |
| 31 | Google Sheets: Update Row | Save `pending`, channel ID and message timestamp |
| 32 | Google Sheets: Append Row | Write run metrics and token usage to `Run_Log` |
| 33 | Error Workflow / Error branch | Record errors and notify operator |

**Implementation note:** The exact Merge-node wiring depends on the installed n8n version. The export must use valid current node types, parameters and connections. Import the JSON into a clean local n8n instance and confirm it opens before calling it complete.

### Workflow B — Slack Approval Handler

**Export file:** `workflows/slack-approval-handler.json`

Recommended node sequence:

| Step | Node | Purpose |
|---:|---|---|
| 1 | Webhook | Receive validated JSON forwarded by the gateway; use a private/internal URL where possible |
| 2 | Code | Extract action ID, story ID, run ID, decision and reviewer identity |
| 3 | IF | Reject unknown action IDs or malformed payloads |
| 4 | Google Sheets: Lookup/Get Rows | Find the matching `story_id` in `Stories` |
| 5 | IF | Continue only if the current approval status is `pending` |
| 6A | Google Sheets: Update Row | For Reject, mark `rejected`, reviewer and timestamp |
| 6B | Google Sheets: Append Row | For Approve, append approved data if not already present |
| 7B | Google Sheets: Update Row | Mark story `approved`, reviewer and timestamp |
| 8 | HTTP Request | Call Slack `chat.update` to replace the original card with final status |
| 9 | Respond to Webhook | Return a small success/error response to the gateway |

The gateway performs Slack signature verification. The n8n workflow should still validate the payload shape and allowed actions, and it must enforce pending-state and idempotency checks.

### Workflow C — operational error handling

This may be implemented as an n8n Error Trigger workflow or as an error branch, but it must:

- Record the failed workflow and execution ID.
- Record the stage and a non-sensitive error summary.
- Avoid logging API keys, Slack tokens or OAuth data.
- Notify a maintainer through Slack only if the notification channel is configured.

---

## 12. Environment and credentials

### 12.1 `.env.example`

Create an example file with placeholders only:

```dotenv
# n8n
N8N_ENCRYPTION_KEY=replace-with-a-long-random-secret
N8N_HOST=localhost
N8N_PORT=5678
N8N_PROTOCOL=http
GENERIC_TIMEZONE=Asia/Kolkata
TZ=Asia/Kolkata

# Slack gateway
SLACK_GATEWAY_PORT=3001
SLACK_SIGNING_SECRET=replace-me
N8N_APPROVAL_WEBHOOK_URL=http://n8n:5678/webhook/slack-approval

# Optional tunnel configuration (do not commit a real token)
CLOUDFLARED_TUNNEL_TOKEN=

# The following values should preferably be added as n8n credentials,
# not hard-coded into exported workflow JSON.
GEMINI_API_KEY=add-in-n8n-credential
SLACK_BOT_TOKEN=add-in-n8n-credential
GOOGLE_SHEETS_OAUTH=configure-in-n8n-ui
GOOGLE_SHEET_ID=configure-in-n8n-ui
SLACK_CHANNEL_ID=configure-in-n8n-ui
```

The gateway should need only `SLACK_SIGNING_SECRET`, `N8N_APPROVAL_WEBHOOK_URL` and its port. Gemini, Slack Bot Token and Google OAuth should be configured in n8n's credential store. If the workflow JSON references credential IDs, document the post-import credential mapping; do not export live secrets.

### 12.2 Docker Compose

Provide a local `docker-compose.yml` with:

- `n8n` service using a pinned stable version, persistent volume and encryption key.
- `slack-gateway` service using the project's Node.js container build.
- Shared internal Docker network.
- Restart policies.
- Health checks where practical.
- No public port mapping for the n8n editor in a production-like deployment; for a local demo, bind the editor to `127.0.0.1:5678`.
- Gateway bound locally and exposed through an HTTPS tunnel only when Slack interaction testing is required.

The local computer must remain online for a scheduled run. Free self-hosted n8n software does not mean the machine or hosting infrastructure is free or always-on.

---

## 13. Cost plan

### 13.1 Model pricing assumption

Use Gemini 3.5 Flash-Lite standard pay-as-you-go pricing as currently published for the global endpoint:

- Input: **$0.30 per 1 million tokens**.
- Output: **$2.50 per 1 million tokens**.

The non-global rates published on the same pricing page are $0.33 input and $2.75 output per million tokens. Actual billing depends on endpoint/region, token usage, taxes and account configuration. Re-check the pricing page on the day of submission.

### 13.2 Illustrative monthly estimate

Assumption per daily run:

- 20,000 input tokens.
- 3,000 output tokens.
- 30 executions per month.

Calculation at global standard rates:

```text
Input:  20,000 / 1,000,000 × $0.30 = $0.0060 per run
Output:  3,000 / 1,000,000 × $2.50 = $0.0075 per run
Total:                                  $0.0135 per run
Monthly: $0.0135 × 30 =                $0.4050 per month
```

At the published non-global rates, the same token assumption is approximately $0.4455 per month. These are estimates, not measured usage. Record the token counts returned by the API and calculate cost from actual usage metadata.

### 13.3 What the ₹500/month target includes

The assignment's target is for a low-cost workflow. Report the model/API cost separately from infrastructure and account costs:

| Cost item | Treatment |
|---|---|
| Gemini token usage | Counted in the model/API estimate |
| RSS feeds | No paid news-search API used |
| n8n Community Edition | Software is free when self-hosted; hosting/runtime is not automatically free |
| Local Docker runtime | No incremental hosting fee if using an existing computer; electricity/internet are not counted |
| Cloudflare Tunnel or other tunnel | Verify current plan/limits before relying on it; do not claim all infrastructure is free without checking |
| Slack | Uses the team's Slack workspace; plan limits may apply |
| Google Sheets | Uses Google account/workspace quotas and limits |

Do not claim total operating cost is below ₹500 unless you have included hosting, exchange conversion, GST and any paid services. The safe claim is: **estimated Gemini model usage is far below ₹500/month under the stated token-volume assumption; infrastructure/account costs are reported separately.**

### 13.4 Cost controls

- Use deterministic filters before any model call.
- Send at most 20 candidates in one batch.
- Use one main Gemini evaluation/drafting call per daily run.
- Allow one response-repair retry only.
- Set a maximum output token limit.
- Do not use Google Search grounding for this prototype; RSS already provides discovery and a source URL.
- Log token usage from the provider response, not from an assumed prompt size.
- Alert or stop if daily model cost exceeds a configurable threshold.

---

## 14. Error handling and reliability

| Failure | Expected behaviour |
|---|---|
| One RSS feed unavailable | Continue with other feeds; record source failure |
| All RSS feeds unavailable | End cleanly, log error, notify operator |
| Empty feed result | Record zero items from that source; do not classify as feed success without request success |
| Invalid publication date | Reject or quarantine with `invalid_date`; do not invent a date |
| Duplicate URL/title | Keep one canonical record and record duplicate count |
| Google Sheets read failure | Stop before Gemini to avoid duplicate processing; log error |
| Gemini timeout/429/5xx | Retry with bounded exponential backoff; respect retry-after if supplied |
| Gemini malformed JSON | One repair attempt; then log and stop Slack branch |
| Unknown `story_id` in model output | Reject the entire model response as invalid |
| Slack `chat.postMessage` failure | Keep story in `Stories` with `approval_status=error`; do not pretend it was sent |
| Invalid Slack signature | Return 401; do not forward to n8n |
| Old Slack request timestamp | Reject as replay attempt |
| Duplicate Slack button click | Idempotency check; do not append a second approved row |
| Google Sheets approval update failure | Do not mark Slack message approved; log and alert |
| Gateway cannot forward to n8n | Retry a bounded number of times and log failure with `story_id` |

Add a timeout to all outbound requests. Do not retry indefinitely.

---

## 15. Testing and acceptance criteria

### 15.1 Functional test cases

Create deterministic RSS fixtures so the same test can be rerun even if live feeds change.

| # | Test input | Expected result |
|---:|---|---|
| 1 | Recent LLM or model API release with useful details | Eligible; likely selected if score is at least 70 |
| 2 | New open-source AI framework/tool | Eligible; explain developer use case |
| 3 | Major AI research result with clear engineering implication | Eligible; label preprint/research status accurately |
| 4 | Funding-round announcement | Rejected with `funding_or_finance` reason |
| 5 | Acquisition announcement | Rejected with `acquisition_or_corporate` reason unless a distinct technical release is the actual story |
| 6 | Stock-market movement involving an AI company | Rejected with `financial_market_news` reason |
| 7 | Article older than 48 hours | Rejected as stale |
| 8 | Same canonical URL in two feeds | One candidate retained; duplicate recorded |
| 9 | Generic AI opinion article with no new evidence | Rejected with a clear reason |
| 10 | New developer-focused AI tool release | Eligible; content drafts should be audience-specific |
| 11 | Gemini returns an unknown story ID | Entire response rejected by validator |
| 12 | Gemini returns four selected stories | Validator rejects or trims only if the policy explicitly allows; default is fail validation and repair once |
| 13 | Slack Approve clicked twice | One approved row only; second click says already decided |
| 14 | Invalid Slack signature | HTTP 401; no n8n event |
| 15 | Slack Reject clicked | Story status becomes rejected; no row added to Approved_Content |
| 16 | One RSS source returns HTTP 500 | Remaining sources continue and failed source appears in run log |

### 15.2 Ten-story evaluation evidence

For the assignment's “test 10 real searches/stories” equivalent, keep a 10-item test record with:

- Candidate title and source.
- Original article link.
- Expected decision and reason.
- Actual decision and score.
- Whether the model's explanation was acceptable.
- Pass/fail and notes.

Use real RSS items observed during the test window where available. Use clearly marked fixtures only for edge cases that do not occur during the two-day test. Do not present fabricated sample stories as live news.

### 15.3 Time-of-day demonstration

Run the Manual Trigger at three times on the same day (for example 08:30, 13:00 and 18:00 IST) and save the corresponding `run_id` values. Each run should show:

- The time the workflow ran.
- Feed counts and source failures.
- Candidates after filtering.
- Selected and rejected stories.
- Decision explanations.
- Input/output token counts and estimated cost.

The production Schedule Trigger remains set to 08:30 IST. These manual runs demonstrate that the workflow is not dependent on one execution time.

### 15.4 Acceptance checklist

- [ ] n8n workflows import without JSON or missing-node errors.
- [ ] Daily schedule uses `Asia/Kolkata` and 08:30.
- [ ] Manual Trigger reaches the same processing path.
- [ ] All configured RSS sources are checked and failures are visible.
- [ ] Stale, irrelevant and duplicate candidates are filtered or explicitly logged.
- [ ] Gemini returns structured JSON and the validator accepts/rejects it correctly.
- [ ] Maximum three stories are selected; fewer are allowed.
- [ ] Each selected story has source URL, reason, LinkedIn hook, Instagram caption and creative idea.
- [ ] All evaluated candidates are stored in `Stories`.
- [ ] Slack messages include working Approve and Reject buttons.
- [ ] Invalid Slack signatures are rejected.
- [ ] Slack button actions are idempotent.
- [ ] Only approved stories are appended to `Approved_Content`.
- [ ] Rejected stories remain in the audit log and are not added to the approved queue.
- [ ] Token counts and estimated model cost are recorded.
- [ ] No secrets are committed to Git.
- [ ] At least 10 story tests are documented.
- [ ] One day's picked/rejected examples and reasons are documented.
- [ ] Three run timestamps are captured for the time-of-day demonstration.
- [ ] Demo video is under two minutes.

---

## 16. Two-day implementation schedule

### Day 1 — Research and intelligence pipeline

**Block 1: Project and credentials (first 1–2 hours)**

- Create the repository.
- Start n8n locally with Docker Compose.
- Set the timezone to `Asia/Kolkata`.
- Create the Google Sheet and tabs.
- Verify the seven RSS feeds.
- Create Gemini API credential and test one minimal structured response.

**Block 2: Ingestion and filters**

- Create seven RSS Read branches.
- Merge and normalise feed items.
- Add freshness checks.
- Add canonical URL and title-key generation.
- Add current-run and cross-run deduplication.
- Add deterministic topic exclusions and candidate cap.

**Block 3: AI scoring and validation**

- Add Gemini system prompt and JSON schema.
- Build the scoring output and social content generation.
- Add Code-node validation.
- Store evaluations in the `Stories` tab.
- Test with a fixed set of at least 10 candidate fixtures.

**Day 1 exit criteria:** A manual n8n execution can fetch sources, shortlist candidates, call Gemini, validate the response and write selected/rejected records to Google Sheets. Slack is not required to work yet.

### Day 2 — Approval, telemetry and submission

**Block 1: Slack integration**

- Create Slack app and add the bot to the review channel.
- Build the Slack gateway.
- Verify signature validation and timestamp tolerance.
- Configure a public HTTPS tunnel for the gateway.
- Create Slack Block Kit approval cards.
- Connect approval actions to the n8n handler.

**Block 2: State, audit and cost**

- Implement pending/approved/rejected state handling.
- Add duplicate-click protection.
- Add Slack message update after the decision.
- Add Run_Log fields and actual token-based cost estimate.
- Test failure paths.

**Block 3: evidence and packaging**

- Run the workflow at three times.
- Capture selected and rejected stories for one day.
- Export both n8n workflows.
- Capture screenshots.
- Finish README, research note and implementation notes.
- Record a demo under two minutes.

**Day 2 exit criteria:** The end-to-end workflow works from RSS to Slack decision to Google Sheets, has two importable n8n JSON exports, and has evidence for cost and test results.

---

## 17. Repository layout

```text
scaler-ai-trend-radar/
├── README.md
├── .gitignore
├── .env.example
├── docker-compose.yml
├── docs/
│   ├── research-note.md
│   ├── architecture.md
│   ├── setup-guide.md
│   ├── test-plan.md
│   ├── test-results-day-run.md
│   ├── cost-report.md
│   └── implementation-notes.md
├── config/
│   ├── sources.json
│   ├── editorial-policy.json
│   └── scoring-rubric.json
├── prompts/
│   └── trend-evaluation-system.md
├── schemas/
│   ├── gemini-response.schema.json
│   └── slack-action.schema.json
├── workflows/
│   ├── daily-trend-radar.json
│   └── slack-approval-handler.json
├── services/
│   └── slack-gateway/
│       ├── package.json
│       ├── tsconfig.json
│       ├── Dockerfile
│       ├── src/
│       │   ├── index.ts
│       │   ├── slack-signature.ts
│       │   ├── payload-validator.ts
│       │   └── n8n-forwarder.ts
│       └── tests/
│           ├── signature.test.ts
│           └── payload-validator.test.ts
├── test-fixtures/
│   ├── rss/
│   └── gemini/
├── test-results/
│   ├── story-evaluation.csv
│   └── sample-run-log.csv
└── screenshots/
    ├── n8n-daily-workflow.png
    ├── n8n-approval-workflow.png
    ├── slack-approval-card.png
    └── google-sheets-tabs.png
```

Do not commit real `.env` files, n8n credential exports, API keys, OAuth tokens, Slack signing secrets, or private webhook URLs.

---

## 18. Demo video plan (maximum 2 minutes)

| Time | What to show | Narration focus |
|---|---|---|
| 0:00–0:15 | Project name and problem | Broad AI news is noisy; the tool focuses on Scaler's technical audience |
| 0:15–0:35 | n8n workflow and RSS sources | Seven sources feed a normalise/filter/deduplicate pipeline |
| 0:35–0:55 | Selected and rejected rows in Sheets | Show score, reason and one rejected funding/finance story |
| 0:55–1:20 | Slack story card | Show summary, LinkedIn hook, Instagram caption, creative idea and source |
| 1:20–1:40 | Click Approve; show Google Sheets update | Human decision is required; approved item appears once in Approved_Content |
| 1:40–1:55 | Run_Log / cost report | Show actual tokens, model cost and time-of-day runs |
| 1:55–2:00 | Closing | State one limitation and the next improvement |

Keep the demo on a successful run. Keep a second failed-run screenshot or note ready in case the reviewer asks about error handling.

---

## 19. Research note content to submit

Create `docs/research-note.md` with this outline:

1. **Who it is for:** Scaler technology marketing team writing for working engineers and data professionals.
2. **What is in scope:** RSS collection, filters, deduplication, AI ranking, social drafts, Slack approval and Google Sheets logging.
3. **What is out of scope:** Automatic publishing, paid news search, full article crawling and image generation.
4. **Tools/data sources and why:** n8n, Gemini Flash-Lite, RSS, Slack, Google Sheets and the selected seven source feeds.
5. **How noise is reduced:** source selection, deterministic exclusions, 48-hour freshness window, deduplication, relevance rubric and human review.
6. **How cost is kept low:** no paid search API, one bounded model call per day, 20-candidate cap, output cap and usage-based logging.
7. **Known limitations:** RSS descriptions may omit important article details; arXiv papers are preprints; model scoring is an editorial aid, not fact-checking; feed reliability can change.

---

## 20. Honest limitations and next steps

### Limitations to disclose

- RSS feeds do not always include the full article. The system must not claim that it read or verified content that was not provided.
- The model's ranking is a recommendation, not an objective measure of importance.
- arXiv submissions are not necessarily peer-reviewed.
- Some duplicate stories may evade URL/title deduplication if rewritten substantially.
- The Slack gateway and n8n instance must be reachable for scheduled and interactive operation; a laptop that is powered off cannot run the schedule.
- The ₹500 target is an AI API budget target; hosting and account costs are listed separately.

### What to build next with one more week

1. Add optional article-body extraction with domain allowlists and strict timeouts.
2. Add editorial feedback capture (why a reviewer rejected or edited a draft) and use it to tune the rubric.
3. Add source health monitoring and a source-quality report.
4. Add a small dashboard for trend history and approval turnaround.
5. Add a weekly topic distribution report to prevent over-posting about one model or company.
6. Add an optional human fact-check checklist before content is marked ready for publishing.

---

## 21. References

Check these sources again when implementing because product features, model names, pricing and feed endpoints can change.

- Scaler take-home assignment (user-provided file): `Take Home Assignment | Intern, Tech and AI (Marketing Team), Scaler`.
- Gemini model versions and lifecycle: <https://docs.cloud.google.com/gemini/platform/models/model-versions>
- Gemini 3.5 Flash-Lite model details and structured-output support: <https://docs.cloud.google.com/gemini/platform/models/gemini/3-5-flash-lite>
- Google Gemini platform pricing: <https://cloud.google.com/model-garden/pricing>
- n8n self-hosting documentation: <https://docs.n8n.io/hosting/>
- n8n Community Edition FAQ: <https://support.n8n.io/article/can-i-get-n-8-n-for-free>
- Slack Block Kit button element: <https://docs.slack.dev/reference/block-kit/block-elements/button-element/>
- Slack interactive request handling and acknowledgement: <https://docs.slack.dev/interactivity/handling-user-interaction/>
- Slack request signature verification: <https://docs.slack.dev/authentication/verifying-requests-from-slack/>
- OpenAI News RSS: <https://openai.com/news/rss.xml>
- Google DeepMind RSS: <https://deepmind.google/blog/rss.xml>
- Hugging Face Blog RSS: <https://huggingface.co/blog/feed.xml>
- AWS Machine Learning Blog RSS: <https://aws.amazon.com/blogs/machine-learning/feed/>
- NVIDIA Blog RSS: <https://blogs.nvidia.com/feed/>
- arXiv cs.AI RSS: <https://rss.arxiv.org/rss/cs.AI>
- Simon Willison Atom feed: <https://simonwillison.net/atom/everything/>

---

## 22. Definition of done

The project is done when a reviewer can clone the repository, follow the setup guide, import the two n8n workflows, connect their own Gemini/Slack/Google credentials, run the workflow manually, see evaluated candidates in Google Sheets, receive up to three Slack approval cards, approve or reject a story, and see the correct state reflected in the sheet without duplicate approvals.

The README and evidence must clearly separate what was tested successfully from what remains a limitation. Do not claim a feature works until it has been exercised in the actual local n8n instance.
