# Test Plan — Scaler AI Trend Radar

## 1. Test Layers

1. **Automated Offline Unit & Integration Tests (Executed Locally — Passing):**
   - `services/slack-gateway/tests/*.test.ts` (20 tests): HMAC-SHA256 verification, invalid signatures, expired/future timestamps (>300s), missing headers, malformed URLs/numeric config validation, invalid JSON, unknown action IDs, action/decision mismatches, HTTP 200 immediate ack, asynchronous forwarding, bounded retries on 503/network errors, no retries on 400.
   - `tests/normalizer-dedup.test.ts` (9 tests): HTML/script stripping, entity decoding, URL canonicalisation (including dot-segments and query encoding), SHA-256 `story_id` invariance across tracking params, UTC `event_date` extraction without timezone shift, Atom `link`/`guid` fallback, strict invalid-date handling, all 10 deterministic RSS fixture cases (including funding/M&A/stock-market/stale exclusions + technical-release exception), current-run & 30-day Sheets deduplication.
   - `tests/gemini-validator-cost.test.ts` (8 tests): valid structured output, malformed JSON, unknown `story_id`, invalid `topic_category`, score sum mismatch, >3 selected stories, missing `source_url`, token-based cost calculation, Slack Block Kit approval & decided card formatting.
   - `tests/workflow-js.test.ts` (2 end-to-end workflow suites): extracts and executes the actual embedded `jsCode` nodes from `workflows/daily-trend-radar.json` and `workflows/slack-approval-handler.json` in a Node `vm` against fixtures, including failed RSS feed (`HTTP 500`) resilience and idempotent duplicate approval checks.
   - `scripts/validate-repo.ts`: JSON validity across all 18 JSON files, workflow graph/connection/`Merge.numberInputs`/`onError` integrity, `$env` prohibition check, `.gitignore` `.env` check, and secret-pattern scan.
   - `scripts/check-sources.ts`: live HTTP reachability & XML sanity check for all 7 configured RSS/Atom URLs.

2. **Live Integration Tests (Requires User Credentials & Local Docker Stack):**
   Execute after completing [docs/setup-guide.md](file:///d:/Projects/scaler-ai-trend-radar/docs/setup-guide.md):

| # | Test Scenario | Expected Outcome | Status |
|---|---|---|---|
| 1–10 | 10-story deterministic RSS fixture evaluation | Selected items (`<=3`) posted to Slack & saved to `Stories`; rejected items saved to `Stories` with clear reasons; pre-filtered items excluded before Gemini | Offline verified; Live pending credentials |
| 11 | Invalid Gemini response (malformed JSON / unknown ID / score mismatch / >3 selected) | Validator rejects; 1 bounded repair attempt runs; if still invalid, logs error to `Run_Log` and stops before Slack | Offline verified |
| 12 | Slack `Approve` clicked twice | Only 1 row appended to `Approved_Content`; `Stories.approval_status = approved`; second click returns idempotent ack | Offline verified; Live pending Slack tunnel |
| 13 | Invalid Slack signature / expired timestamp | Gateway returns `HTTP 401`; zero requests forwarded to n8n | Offline verified |
| 14 | Slack `Reject` clicked | `Stories.approval_status = rejected`; no row added to `Approved_Content`; Slack card updated to `[REJECTED]` | Offline verified; Live pending Slack tunnel |
| 15 | One RSS source fails (`HTTP 500`) | Remaining 6 feeds complete normally; failed source logged in `Run_Log.rss_sources_failed` | Offline verified |
| 16 | Time-of-day runs (3 timestamps: e.g. `08:30`, `13:00`, `18:00 IST`) | Three distinct `run_id` entries recorded in `Run_Log` showing independent execution across times of day | Pending live schedule/manual runs |
| 17 | Daily `08:30 IST` Schedule Trigger | Automated trigger executes while Docker stack is running with `TZ=Asia/Kolkata` | Pending live Docker runtime |

---

## 2. Acceptance Checklist

- [x] `services/slack-gateway` TypeScript typecheck & 19 tests pass.
- [x] Core helper library TypeScript typecheck & 16 tests pass (including embedded workflow JS tests).
- [x] All 18 JSON files and both workflow graphs pass `npm run validate:repo` with zero secret leaks.
- [x] All 7 configured RSS/Atom URLs returned HTTP 200 valid XML on `npm run check:sources`.
- [ ] Docker Compose containers built and verified healthy in a running Docker daemon.
- [ ] Workflows imported into local n8n instance with live Gemini, Google Sheets, and Slack credentials.
- [ ] Live 10-story run, Slack Approve/Reject clicks, and 3 time-of-day runs captured in Google Sheets and `screenshots/`.
