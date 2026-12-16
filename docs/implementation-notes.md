# Implementation Notes — Scaler AI Trend Radar

## 1. AI Tooling Used & Where It Helped

- **AI engineering assistant:** Used Google Antigravity to scaffold the repository structure, implement the TypeScript Slack gateway and reusable RSS/dedup/validator utilities, generate the n8n workflow JSON exports, write deterministic fixtures and tests, and author the documentation.
- **Where it accelerated delivery:**
  - Rapidly building zero-dependency Node 22 + TypeScript services (`services/slack-gateway` and `lib/`) with comprehensive `node:test` coverage.
  - Implementing consistent 3-stage deduplication, URL canonicalisation, and idempotent state checks across both TypeScript and n8n Code nodes.
  - Extracting the `n8n-nodes-base@2.49.9` package definitions directly so every node `type`, `typeVersion`, and parameter shape matches the pinned Docker image (`docker.n8n.io/n8nio/n8n:2.49.9`).

---

## 2. Where Assumptions Needed Verification & Explicit Guardrails

1. **n8n Node Schema Inspection (`n8n-nodes-base@2.49.9`):**
   - Inspecting the compiled node schemas revealed three silent pitfalls that would otherwise break imported workflows:
     - `Respond to Webhook` (`typeVersion: 1.5`) reads HTTP status code from `options.responseCode`, **not** a top-level `responseCode` field.
     - `Merge` (`typeVersion: 3.2`) uses `numberInputs` (not `numberOfInputs`) for >2 input branches.
     - `Google Sheets` (`typeVersion: 4.7`) `append`/`update` throws if `columns.mappingMode` is `"defineBelow"` with an empty `columns.schema` array; switching to `mappingMode: "autoMapInputData"` with `handlingExtraData: "ignoreIt"` and matching keys in preceding Code nodes lets the exported workflows run immediately upon credential binding without manual column-schema fetching.
2. **Gemini `responseSchema` Dialect:**
   - Standard JSON Schema 2020-12 features (`$schema`, `additionalProperties`, `type: ["string", "null"]`) are kept in [schemas/gemini-response.schema.json](file:///d:/Projects/scaler-ai-trend-radar/schemas/gemini-response.schema.json) for validation, while the Gemini REST request payload uses Gemini's OpenAPI-subset `responseSchema` (`OBJECT`/`ARRAY`/`STRING`/`INTEGER` + `nullable: true`) so the API does not reject requests with `400 INVALID_ARGUMENT`.
3. **n8n Code Sandbox Isolation (`@n8n/task-runner` in n8n 2.49.9):**
   - Live execution in the local Docker `n8n:2.49.9` container revealed that n8n's JS Task Runner omits both Node's `require('crypto')` and the WHATWG global `URL` constructor in isolated Code execution, causing `new URL(...)` inside `try/catch` to return `null` for all 138 live feed items on the first run (`Run_Log` reported `candidate_count_raw: 138`, `candidate_count_after_filters: 0`).
   - Replaced `new URL(...)` in `Normalize Feed Items` with a pure-JavaScript RFC-3986 parser/canonicaliser alongside the pure-JavaScript SHA-256 fallback, removed `URL`/`require` from the `tests/workflow-js.test.ts` `vm` sandbox so tests enforce the same restriction, and avoided `$env` everywhere.
4. **Live RSS Latency Observation:**
   - Checking all 7 RSS/Atom endpoints locally succeeded (`7/7` HTTP 200), but `simon_willison` timed out once on an initial 10s check before responding in 511ms on subsequent checks — validating our decision to enable `onError: "continueRegularOutput"`, `alwaysOutputData: true`, and `retryOnFail: true` on every RSS node.
5. **Model Output Validation & Output Token Cap:**
   - Even with Gemini structured output enabled, `Validate Gemini Response` strictly enforces candidate ID membership, rubric bounds, exact integer score sums, non-empty drafts, and exact `source_url` preservation before touching `Stories` or Slack, with one bounded repair retry.
   - During live testing (`run_20261216_012338_6716`, `ExecId: 3`), `gemini-3.5-flash-lite` evaluated 20 candidates (`6,439` input tokens) and truncated mid-JSON at `finishReason: MAX_TOKENS` (`4,079` output tokens), triggering the repair attempt (`12,550` input / `8,158` output tokens total, `$0.02416` logged in `Run_Log`) and safely halting before Slack. Raised `max_output_tokens` to `8192` and tightened per-evaluation reason length guidance to 1 concise sentence.

---

## 3. Running Cost (Measured vs. Estimated)

- **Actual live Gemini charges incurred during build:** `$0.00` (no live Gemini API key was configured in this workspace; all Gemini tests used deterministic fixtures).
- **Estimated recurring API cost:** `$0.0135` per daily run (`$0.4050/month` for 30 runs) at Gemini 3.5 Flash-Lite standard global rates assuming 20,000 input + 3,000 output tokens. See [docs/cost-report.md](file:///d:/Projects/scaler-ai-trend-radar/docs/cost-report.md) for tier breakdowns and separate hosting notes.

---

## 4. One Thing Deliberately Not Built (and Why)

- **Automatic social publishing (LinkedIn / Instagram API auto-posting)** was deliberately omitted. The assignment asks for an editorial radar with human-in-the-loop approval; adding automated social OAuth flows, media upload pipelines, and platform compliance risk would add fragile surface area while weakening human editorial oversight.

---

## 5. What Would Be Built With One More Week

1. **Domain-allowlisted full-article text extraction** with strict timeouts and `robots.txt` respect so thin RSS summaries do not limit scoring quality.
2. **Slack modal / thread feedback capture** so reviewers can edit hooks or record rejection reasons directly from Slack back into `Stories` to refine the rubric.
3. **Source health & topic-diversity analytics** summarizing weekly feed error rates and preventing over-coverage of a single vendor/model.
4. **Automated end-to-end Docker integration smoke test** using a mock Gemini/Slack/Sheets HTTP stub inside `docker-compose.test.yml` to exercise the real n8n execution engine in CI.
