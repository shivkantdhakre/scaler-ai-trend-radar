# Antigravity Build Prompt — Scaler AI Trend Radar

Copy the full prompt below into Google Antigravity after opening an empty project folder named `scaler-ai-trend-radar`.

---

## MASTER PROMPT

You are acting as a senior automation engineer and full-stack integration engineer. Build a working, well-documented prototype named **Scaler AI Trend Radar** for Scaler's Tech & AI Marketing Team take-home assignment.

Do not just explain how to build it. Inspect the current workspace, create the project files, implement the Slack gateway, create importable n8n workflow JSON exports, add tests and documentation, run all locally executable checks, and report exactly what is implemented versus what still requires my credentials or manual setup.

### 1. Product objective

Build an n8n-based daily workflow that:

1. Runs every day at 08:30 in `Asia/Kolkata` and can also be started manually for testing.
2. Collects stories from the configured RSS/Atom feeds.
3. Normalises feed records, filters stale or irrelevant items, and deduplicates stories.
4. Sends no more than 20 candidates to Gemini 3.5 Flash-Lite for structured editorial evaluation.
5. Selects up to three stories relevant to working software engineers, AI engineers, ML engineers and data professionals.
6. For every selected story, drafts a short summary, why it matters to Scaler's audience, a LinkedIn hook, an Instagram caption and one creative idea.
7. Sends each selected story to Slack as a Block Kit message with working Approve and Reject buttons.
8. Saves every evaluated candidate (selected and rejected) in a Google Sheets `Stories` tab.
9. Saves only approved stories to `Approved_Content`.
10. Logs execution counts, errors, input/output token usage and estimated Gemini cost in `Run_Log`.

This is an editorial-assistance system. **Do not implement automatic social publishing.**

### 2. Assignment context and non-negotiable requirements

This is a two-day prototype. A small working system is better than a large unfinished system. The assignment requires a research note, an n8n workflow, top three stories with reasons, social drafts, Slack approval/rejection, approved content in Google Sheets, demonstrations at different times, evidence of picked and rejected stories for one day, AI call/cost reporting and exportable workflow JSON.

Do not invent completed tests, real news stories, costs, screenshots or successful integrations. Use clearly marked sample fixtures until live credentials are added. In the documentation, distinguish tested behaviour from untested setup.

### 3. Tech choices

Use:

- n8n Community Edition, self-hosted through Docker Compose.
- Gemini 3.5 Flash-Lite model ID: `gemini-3.5-flash-lite`.
- Gemini GenerateContent REST API.
- RSS/Atom sources listed below.
- Google Sheets for persistent review/audit data.
- Slack Block Kit interactive messages.
- A small Node.js + TypeScript Slack interaction gateway to verify Slack requests and acknowledge them quickly before forwarding validated actions to n8n.
- Docker Compose for local development.

Keep model name, source URLs, scoring weights, freshness window, max candidates and schedule settings in configuration files where practical. Do not hard-code credentials.

### 4. RSS sources

Create `config/sources.json` with these initial sources:

```json
[
  {
    "id": "openai_news",
    "name": "OpenAI News",
    "url": "https://openai.com/news/rss.xml",
    "type": "primary",
    "priority": 1,
    "enabled": true
  },
  {
    "id": "google_deepmind",
    "name": "Google DeepMind",
    "url": "https://deepmind.google/blog/rss.xml",
    "type": "primary",
    "priority": 1,
    "enabled": true
  },
  {
    "id": "huggingface_blog",
    "name": "Hugging Face Blog",
    "url": "https://huggingface.co/blog/feed.xml",
    "type": "primary_ecosystem",
    "priority": 1,
    "enabled": true
  },
  {
    "id": "aws_ml_blog",
    "name": "AWS Machine Learning Blog",
    "url": "https://aws.amazon.com/blogs/machine-learning/feed/",
    "type": "primary_engineering",
    "priority": 2,
    "enabled": true
  },
  {
    "id": "nvidia_blog",
    "name": "NVIDIA Blog",
    "url": "https://blogs.nvidia.com/feed/",
    "type": "primary_infrastructure",
    "priority": 2,
    "enabled": true
  },
  {
    "id": "arxiv_cs_ai",
    "name": "arXiv cs.AI",
    "url": "https://rss.arxiv.org/rss/cs.AI",
    "type": "research_preprint",
    "priority": 2,
    "enabled": true
  },
  {
    "id": "simon_willison",
    "name": "Simon Willison's Weblog",
    "url": "https://simonwillison.net/atom/everything/",
    "type": "independent_technical_commentary",
    "priority": 2,
    "enabled": true
  }
]
```

Feed URLs can change. Add a source-health check and document any feed that fails validation. A failed feed must not break the entire run.

### 5. Editorial policy and scoring

Create `config/editorial-policy.json` and `config/scoring-rubric.json`.

Audience:
- Working software engineers.
- AI engineers and ML engineers.
- Data scientists and data professionals.
- Developers building, deploying or evaluating AI applications.

Include:
- Model/API releases with meaningful technical changes.
- AI developer tools, SDKs, coding assistants and agent frameworks.
- Open-source models, libraries and inference tools.
- RAG, evaluation, vector databases, agents, inference, deployment and observability.
- ML/AI infrastructure and performance optimisation.
- Research with practical implications.
- AI security and reliability for builders.

Exclude:
- Funding and acquisitions.
- Stock-market and financial news.
- Generic corporate announcements.
- Webinars, courses and promotional events.
- Speculative predictions.
- Repetitive opinion pieces with no new evidence.
- General technology news with no direct developer/data/AI relevance.

Scoring (must total 100):
- Audience relevance: 30.
- Practical technical usefulness: 25.
- Novelty/significance: 20.
- Source credibility: 15.
- Freshness: 10.

Selection policy:
- Minimum score: 70.
- Strong candidate: 80–100.
- Eligible candidate: 70–79.
- Select at most three stories.
- Return fewer than three if fewer qualify. Never pad.
- Prefer source diversity; default maximum one selected story per source unless fewer than three eligible sources exist.
- Hard-excluded topics and stale articles cannot be selected regardless of score.

Freshness:
- Default lookback: 48 hours.
- 0–6 hours: 10 points.
- >6–12 hours: 9 points.
- >12–24 hours: 7 points.
- >24–48 hours: 4 points.
- >48 hours: reject by default.

Do not assume the event date equals the feed publication date. If the event date is not explicit in the supplied text, return `null`.

### 6. Normalisation, identity and deduplication

Create reusable TypeScript or JavaScript helpers (with tests) for:

- Normalising RSS/Atom variations into a common story shape.
- Stripping HTML safely from summary/content snippets.
- Parsing dates with explicit invalid-date handling.
- Canonicalising article URLs by removing fragments and tracking params (`utm_*`, `ref`, `source`, `fbclid`, `gclid`), lowercasing hostname and removing safe trailing slashes.
- Generating `story_id` as SHA-256 of canonical URL.
- Generating a normalised title key for secondary duplicate detection.

Deduplicate in this order:
1. Current-run canonical URL/story ID.
2. Current-run normalised title key.
3. Recent `Stories` rows from the last 30 days in Google Sheets.

Retain the strongest source record for duplicates and record duplicate source names/counts when feasible. Do not add a vector database or paid embedding API.

### 7. Gemini API integration

Use this endpoint:

```text
POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent
```

Use header `x-goog-api-key` and `Content-Type: application/json`. Read the key from n8n credentials or an environment-backed credential; never commit it.

Use a system instruction and send at most 20 candidates per run. Use Gemini structured output (`responseMimeType: application/json` and response schema where supported). Always validate the result in a Code node after parsing.

The request must provide:
- Stable `story_id`.
- Source name and URL.
- Title.
- Published timestamp.
- RSS summary/excerpt.
- Event date only if explicit.

The model must return an object with:
- `evaluations`: all evaluated candidates, each with `story_id`, `decision`, `total_score`, `score_breakdown`, `topic_category`, `audience_relevance_reason`, `technical_significance`, `selection_reason` or `rejection_reason`, `evidence_limitations`, `published_at`, `event_date`.
- `selected_stories`: up to three selected stories with `story_id`, `short_summary`, `why_scaler_should_post`, `linkedin_hook`, `instagram_caption`, `creative_idea`, `source_url`.
- `aggregate_summary`: total candidates, selected count and rejected count.

Model rules:
- Use only supplied source information.
- Never invent facts, numbers, dates, benchmarks, product features or quotations.
- Do not represent arXiv preprints as peer-reviewed.
- Explain why every rejected item was rejected.
- Keep source links intact.
- If evidence is too thin, flag `insufficient_evidence` and do not create unsupported copy.
- Never select a candidate not present in the input.
- Return no more than three selected stories.

Create `prompts/trend-evaluation-system.md` with the full prompt. Add a JSON Schema under `schemas/gemini-response.schema.json`.

Validation requirements:
- Valid JSON.
- All returned IDs must match the request.
- All five score components must be present and each within its maximum.
- Score sum must match `total_score` (allow only a documented rounding tolerance, ideally none).
- Total score must be <=100.
- No hard-excluded or stale candidate may be selected.
- No more than three selected stories.
- Every selected story must have a valid source URL, reason and all content fields.
- If invalid, make one bounded repair call; if still invalid, log and stop before Slack.

### 8. n8n workflows to create

Create **two importable n8n workflow exports**:

- `workflows/daily-trend-radar.json`
- `workflows/slack-approval-handler.json`

Also create a third error workflow only if it can be completed and tested without delaying the two required workflows. Otherwise document the error branch in the main workflow.

#### Workflow A: Daily Trend Radar

Include:
- Schedule Trigger at 08:30 daily in `Asia/Kolkata`.
- Manual Trigger connected to the same processing path.
- Run configuration and `run_id` creation.
- Seven RSS Read branches, one per enabled source.
- Merge/append nodes.
- Normalisation Code node.
- Freshness, missing-data and exclusion filters.
- Current-run deduplication.
- Google Sheets lookup for recent story IDs.
- Cross-run deduplication.
- Candidate ordering and maximum 20 limit.
- No-candidates branch that logs a clean run and ends.
- Gemini HTTP Request node.
- Structured response parser and validator.
- One bounded response-repair attempt.
- Write all evaluations to `Stories`.
- Send up to three Slack Block Kit messages through Slack `chat.postMessage`.
- Save Slack channel ID and message timestamp for later updates.
- Record real token usage and estimated model cost in `Run_Log`.
- Error route that records failure without leaking secrets.

Node design requirements:
- Use valid node types and parameters for the n8n version selected in Docker Compose.
- Use correct connection syntax and credential placeholders.
- Keep credentials out of exported JSON.
- Use clear node names and sticky-note descriptions where helpful.
- Avoid unnecessary nodes and do not add an AI agent framework.
- Make the workflow easy to inspect in the n8n editor.

#### Workflow B: Slack Approval Handler

The gateway will verify Slack's signature and forward a parsed, validated action as JSON to an internal n8n Webhook. The workflow must:

- Accept only known action IDs (`trend_radar_approve`, `trend_radar_reject`).
- Validate `story_id`, `run_id`, decision and reviewer identity.
- Find the story row in `Stories`.
- Continue only if its approval status is `pending`.
- On approve: append to `Approved_Content` only if `story_id` is not already present, then mark the story `approved`.
- On reject: mark the story `rejected`; do not append to `Approved_Content`.
- Save reviewer and decision timestamp.
- Update the original Slack message using `chat.update`, removing buttons and showing final decision.
- Treat duplicate clicks as idempotent; do not create duplicate approved rows.
- Return a small response to the gateway.

### 9. Slack interaction gateway

Create a small Node.js + TypeScript service under `services/slack-gateway`.

Use a maintained HTTP framework or Node's built-in HTTP server. Keep the dependency list small.

Route:
- `POST /slack/actions`
- `GET /health`

Security implementation:
1. Read the exact raw body bytes before parsing.
2. Read `X-Slack-Request-Timestamp` and `X-Slack-Signature`.
3. Reject missing headers.
4. Reject requests with timestamp difference greater than 300 seconds.
5. Compute HMAC-SHA256 for `v0:{timestamp}:{rawBody}` using `SLACK_SIGNING_SECRET`.
6. Compare expected and received signatures using constant-time comparison.
7. Only after verification, parse the URL-encoded `payload` field as JSON.
8. Validate action IDs, action value and story ID shape.
9. Return HTTP 200 quickly for valid Slack requests, within Slack's three-second limit.
10. Forward the validated payload to `N8N_APPROVAL_WEBHOOK_URL` asynchronously, with bounded retries and structured error logs.
11. Return 401 for invalid signatures and 400 for malformed/unsupported payloads.
12. Never log secrets or full unredacted payloads.

Write unit tests for:
- Valid Slack signature.
- Invalid signature.
- Expired timestamp.
- Missing headers.
- Invalid JSON payload.
- Unknown action ID.
- Valid Approve and Reject actions.
- Gateway forwarding failure/retry.

Do not fake signature success in tests. Generate test signatures with a known test secret and exact raw body.

### 10. Slack message design

One message per selected story. Include:
- Title.
- Source and published date.
- Score and selection reason.
- Technical significance / audience relevance.
- LinkedIn hook.
- Instagram caption.
- Creative idea.
- Original source URL.
- Approve and Reject buttons.

Use Block Kit. Buttons:
- `action_id: trend_radar_approve`
- `action_id: trend_radar_reject`

Button value should contain only compact metadata: `story_id`, `run_id` and decision. Do not expose tokens or full draft payloads in button values.

### 11. Google Sheets structure

Create/document a spreadsheet named `Scaler_AI_Trend_Radar` with three tabs.

`Stories` columns:

```text
story_id,run_id,title,source_id,source_name,published_at,event_date,source_url,topic_category,total_score,score_breakdown_json,decision,decision_reason,evidence_limitations,short_summary,why_scaler_should_post,linkedin_hook,instagram_caption,creative_idea,approval_status,approved_by,decision_at,slack_channel_id,slack_message_ts,created_at
```

`Approved_Content` columns:

```text
story_id,run_id,approved_at,approved_by,title,source_name,source_url,topic_category,total_score,why_scaler_should_post,linkedin_hook,instagram_caption,creative_idea,approval_status
```

`Run_Log` columns:

```text
run_id,run_started_at,run_finished_at,trigger_type,candidate_count_raw,candidate_count_after_filters,candidate_count_duplicate,candidate_count_ai_evaluated,selected_count,rejected_count,rss_sources_ok,rss_sources_failed,model_id,input_tokens,output_tokens,estimated_cost_usd,workflow_status,error_summary
```

Create a setup guide explaining how to create the sheet, add the header rows, authorize Google Sheets in n8n and enter the spreadsheet ID. Do not attempt to access the user's Google account automatically.

### 12. Cost implementation

Use current Google pricing only as a documented assumption, not a hard-coded forever value. At the time of writing, Gemini 3.5 Flash-Lite standard global rates are:
- $0.30 / 1M input tokens.
- $2.50 / 1M output tokens.

Illustrative estimate:
- 20,000 input + 3,000 output tokens per daily run.
- Daily cost = `$0.0135` at those global rates.
- 30-run month = `$0.405`.

Calculate estimated cost from actual API usage metadata. Make input/output rates configurable in `config/cost.json`. Do not claim total operating costs are under ₹500 unless hosting and all other paid services are included. Report model API cost separately from hosting/account costs. Include a note to recheck current pricing and taxes.

### 13. Docker and local setup

Create:
- `docker-compose.yml`
- `services/slack-gateway/Dockerfile`
- `.env.example`
- `.gitignore`

Use a pinned stable n8n Docker image version, persistent n8n data volume, stable encryption key, `TZ=Asia/Kolkata` and `GENERIC_TIMEZONE=Asia/Kolkata`.

Bind the n8n editor to localhost for local development. Do not make the n8n editor public. The HTTPS tunnel, when used, should expose only the Slack gateway. Document that the local machine must remain online for scheduled jobs.

The gateway should call the n8n approval webhook over the internal Docker network, for example:

```text
http://n8n:5678/webhook/slack-approval
```

Use placeholder environment values only. Never place real credentials in files.

### 14. Required repository layout

Create this structure (additional files are allowed if justified):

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
│   ├── scoring-rubric.json
│   └── cost.json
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
│       └── tests/
├── test-fixtures/
│   ├── rss/
│   └── gemini/
├── test-results/
└── screenshots/
```

### 15. Test requirements

Create deterministic fixtures for at least these cases:

1. Recent LLM/model API release.
2. New open-source AI framework.
3. Research preprint with practical engineering relevance.
4. Funding announcement — reject.
5. Acquisition — reject unless the actual item is a distinct technical release.
6. Stock-market story — reject.
7. More-than-48-hour-old story — reject.
8. Duplicate canonical URL — retain one.
9. Generic opinion article without new evidence — reject.
10. Developer-focused AI tool release — eligible.

Also test:
- Invalid model JSON.
- Unknown story ID.
- Score total mismatch.
- More than three selected stories.
- Missing source URL.
- Invalid Slack signature.
- Expired Slack timestamp.
- Duplicate approval click.
- Reject action.
- Failed RSS source while others succeed.

Do not claim the workflow passed live integration tests until credentials have been configured and you have executed it in n8n.

### 16. Documentation deliverables

`docs/research-note.md` must answer exactly:
- Who is it for?
- What is in scope and what is not?
- Which tools and data sources were chosen, and why?
- What topics should Scaler post on and what should be excluded?
- How is cost kept low?

`README.md` must include:
- Project overview.
- Architecture diagram (Mermaid).
- Features.
- Prerequisites.
- Local setup instructions.
- How to configure Gemini, Slack and Google Sheets credentials.
- How to import both n8n workflows.
- How to run manually and on schedule.
- How to configure Slack Interactivity Request URL.
- How to run gateway tests.
- Known limitations.
- Demo steps.

`docs/implementation-notes.md` must describe:
- Which AI tool was used and where it helped.
- Where the model failed or needed validation, if observed.
- Actual running cost or an explicitly marked estimate.
- One thing deliberately not built and why.
- What would be built with one more week.

Create a demo script that fits within two minutes.

### 17. Code quality and security

- Prefer simple, readable code and minimal dependencies.
- Add input validation and explicit error messages.
- Use TypeScript for the gateway.
- Add tests for security-sensitive logic.
- Do not commit `.env`, credentials, OAuth exports, tokens or private URLs.
- Do not expose the n8n editor to the public internet.
- Do not log raw Slack payloads, tokens or secrets.
- Use request timeouts and bounded retries.
- Make approval updates idempotent.
- Keep all source links and date provenance.
- Do not silently invent missing values.

### 18. Build order

Implement in this order:

**Phase 1 — Repository and setup**
- Create folder structure, README skeleton, Docker Compose, `.env.example` and gateway service skeleton.
- Confirm the local containers build.

**Phase 2 — Data utilities and tests**
- Implement RSS normalisation, date handling, URL canonicalisation, stable story IDs and deduplication helpers.
- Add deterministic tests and fixtures.

**Phase 3 — Main n8n workflow**
- Create and validate the daily workflow export.
- Implement RSS, filters, Gemini, schema validation and Google Sheets writes.

**Phase 4 — Slack interaction path**
- Implement and test signature-verifying gateway.
- Create approval workflow export.
- Implement Slack card creation, approval/rejection and message update.

**Phase 5 — Documentation and handoff**
- Finish research note, setup guide, test plan, cost report and demo script.
- Run all local tests.
- Verify JSON syntax and workflow importability.

Do not spend time building a web dashboard, multi-agent framework or automatic publisher.

### 19. Quality gate before reporting completion

Before declaring the project complete:

1. List all generated files.
2. Run unit tests for the gateway and helper functions.
3. Run TypeScript type-check/build.
4. Validate every JSON config/schema/fixture.
5. Validate both n8n workflow exports as JSON and check that node connections reference existing node names.
6. If Docker is available, build and start the services and check health endpoints.
7. If n8n is running locally, import each workflow and inspect for missing nodes/invalid parameters.
8. Search the repository for obvious secret patterns and ensure `.env` is ignored.
9. Clearly state which live integrations still need my credentials and manual setup.
10. Do not invent screenshots or live test results. If an n8n instance or credentials are not available, say so and give exact steps to complete those checks.

### 20. Interaction style while building

- Do not ask me to decide routine implementation details; make sensible choices consistent with this specification.
- If a credential is missing, create the integration code and `.env.example` placeholder, then continue with the remaining work.
- If an RSS endpoint cannot be verified from the current environment, keep it configurable and document the verification requirement.
- If an n8n node parameter is uncertain, use the installed n8n version's docs or inspect the node schema rather than inventing a JSON shape.
- Do not stop after writing a plan. Build the actual repository and run the checks that are possible in this environment.
- At the end, provide a concise handoff: what was created, tests run and their results, what requires credentials, how to start the stack, how to import workflows and the first manual test to run.

**Start by inspecting the workspace and implementing Phase 1. Continue through all phases without waiting for another prompt unless a genuinely blocking credential or external permission is required.**

---

## End of master prompt

### How to use this prompt

1. Create/open an empty folder named `scaler-ai-trend-radar` in Antigravity.
2. Paste the complete **MASTER PROMPT** above.
3. Allow Antigravity to create and edit project files in that folder.
4. When it asks for secrets, do not paste them into source files. Add them through n8n Credentials or a local `.env` file that is excluded by `.gitignore`.
5. Ask Antigravity to stop and report clearly if it cannot generate an importable n8n workflow rather than producing a JSON file that only looks plausible.
6. After implementation, run the live workflow yourself with your own Gemini, Slack and Google Sheets credentials. A generated workflow export is not proof of a successful integration until it is imported and executed.
