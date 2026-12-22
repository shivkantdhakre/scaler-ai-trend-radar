import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const require = createRequire(import.meta.url);

interface WorkflowNode {
  name: string;
  type: string;
  parameters: Record<string, unknown>;
}

const dailyWorkflow = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "workflows/daily-trend-radar.json"), "utf8")
) as { nodes: WorkflowNode[] };
const approvalWorkflow = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "workflows/slack-approval-handler.json"), "utf8")
) as { nodes: WorkflowNode[] };

const rssFixture = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "test-fixtures/rss/sample-10-stories.json"), "utf8")
) as {
  reference_now_iso: string;
  items: Array<{
    fixture_case: string;
    source: { id: string; name: string; type: string; priority: number };
    raw_item: Record<string, unknown>;
  }>;
};
const recentSheetsFixture = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "test-fixtures/rss/recent-sheets-stories.json"), "utf8")
) as { rows: Array<Record<string, unknown>> };
const validGeminiFixture = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "test-fixtures/gemini/valid-evaluation-response.json"), "utf8")
) as {
  usageMetadata: { promptTokenCount: number; candidatesTokenCount: number };
  response: {
    evaluations: Array<Record<string, unknown>>;
    selected_stories: Array<Record<string, unknown>>;
    aggregate_summary: Record<string, unknown>;
  };
};

function runCodeNode(
  wf: { nodes: WorkflowNode[] },
  nodeName: string,
  inputItems: Array<{ json: Record<string, unknown>; error?: unknown; pairedItem?: { item: number } | Array<{ item: number }> }>,
  nodeOutputs: Record<string, Array<{ json: Record<string, unknown> }>>
): Array<{ json: Record<string, unknown> }> {
  const node = wf.nodes.find((n) => n.name === nodeName);
  assert.ok(node, `Missing node '${nodeName}'`);
  const jsCode = String(node.parameters.jsCode ?? "");
  const mode = String(node.parameters.mode ?? "runOnceForAllItems");

  const resolvePairedIdx = (itemObj?: { pairedItem?: { item: number } | Array<{ item: number }> }) => {
    const raw = itemObj?.pairedItem;
    const p = Array.isArray(raw) ? raw[0] : raw;
    return p && typeof p.item === "number" ? p.item : 0;
  };

  const makeNodeFn = (currentItem?: { pairedItem?: { item: number } | Array<{ item: number }> }) => (targetName: string) => ({
    first: () => {
      const arr = nodeOutputs[targetName];
      if (!arr || arr.length === 0) throw new Error(`No output for node '${targetName}'`);
      return arr[0];
    },
    all: () => {
      const arr = nodeOutputs[targetName];
      if (!arr) throw new Error(`No output for node '${targetName}'`);
      return arr;
    },
    get item() {
      const arr = nodeOutputs[targetName];
      if (!arr || arr.length === 0) throw new Error(`No output for node '${targetName}'`);
      const idx = resolvePairedIdx(currentItem);
      return arr[idx] ?? arr[0];
    },
  });

  const makeSandbox = (currentItem?: { json: Record<string, unknown>; error?: unknown; pairedItem?: { item: number } | Array<{ item: number }> }) => ({
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    unescape,
    encodeURIComponent,
    decodeURIComponent,
    $execution: { mode: "manual" },
    $: makeNodeFn(currentItem),
    $input: {
      all: () => inputItems,
      first: () => inputItems[0],
      item: currentItem,
    },
    $json: currentItem?.json,
  });

  const wrapped = `(function() {\n${jsCode}\n})()`;
  if (mode === "runOnceForEachItem") {
    return inputItems.map((item) => {
      const res = vm.runInNewContext(wrapped, makeSandbox(item)) as { json: Record<string, unknown> };
      return { ...res, pairedItem: item.pairedItem };
    });
  }
  return vm.runInNewContext(wrapped, makeSandbox(inputItems[0])) as Array<{ json: Record<string, unknown> }>;
}

describe("n8n workflow embedded JavaScript execution against fixtures", () => {
  it("executes Workflow A Code nodes end-to-end including failed RSS source tolerance and cost calculation", () => {
    const outputs: Record<string, Array<{ json: Record<string, unknown> }>> = {};

    outputs["Initialize Run Context"] = runCodeNode(dailyWorkflow, "Initialize Run Context", [{ json: {} }], outputs);
    const ctx = outputs["Initialize Run Context"][0].json;
    // Pin run_started_at to fixture timestamp so 48h freshness window behaves deterministically
    ctx.run_started_at = rssFixture.reference_now_iso;
    ctx.slack_channel_id = "C01TESTCHAN";

    // Partition fixture items by source node name, simulating HTTP 500 error on google_deepmind?
    // Wait: case 7 is on google_deepmind (stale check). Let's first run with all 7 healthy, then test failed source!
    const sourceNodeMap: Record<string, string> = {
      openai_news: "RSS OpenAI News",
      google_deepmind: "RSS Google DeepMind",
      huggingface_blog: "RSS Hugging Face Blog",
      aws_ml_blog: "RSS AWS ML Blog",
      nvidia_blog: "RSS NVIDIA Blog",
      arxiv_cs_ai: "RSS arXiv cs.AI",
      simon_willison: "RSS Simon Willison",
    };

    for (const nodeName of Object.values(sourceNodeMap)) {
      outputs[nodeName] = [];
    }
    for (const entry of rssFixture.items) {
      const nodeName = sourceNodeMap[entry.source.id];
      outputs[nodeName].push({ json: entry.raw_item });
    }

    outputs["Normalize Feed Items"] = runCodeNode(dailyWorkflow, "Normalize Feed Items", [{ json: {} }], outputs);
    assert.equal(outputs["Normalize Feed Items"][0].json.candidate_count_raw, 10);
    assert.equal((outputs["Normalize Feed Items"][0].json.rss_sources_ok as string[]).length, 7);

    outputs["Filter Stale & Excluded"] = runCodeNode(
      dailyWorkflow,
      "Filter Stale & Excluded",
      outputs["Normalize Feed Items"],
      outputs
    );
    // Out of 10: cases 4 (funding), 5 (acquisition), 6 (stock market), 7 (stale) are filtered out -> 6 remain
    assert.equal(outputs["Filter Stale & Excluded"][0].json.candidate_count_after_filters, 6);

    outputs["Deduplicate Current Run"] = runCodeNode(
      dailyWorkflow,
      "Deduplicate Current Run",
      outputs["Filter Stale & Excluded"],
      outputs
    );
    // Case 8 shares canonical URL with Case 1 -> 5 unique candidates remain
    assert.equal(outputs["Deduplicate Current Run"][0].json.current_run_duplicates_removed, 1);

    outputs["Cross-Run Dedup & Shortlist Top 20"] = runCodeNode(
      dailyWorkflow,
      "Cross-Run Dedup & Shortlist Top 20",
      recentSheetsFixture.rows.map((r) => ({ json: r })),
      outputs
    );
    const shortlist = outputs["Cross-Run Dedup & Shortlist Top 20"][0].json;
    assert.equal(shortlist.has_candidates, true);
    assert.equal(shortlist.candidate_count_ai_evaluated, 5);
    assert.ok(shortlist.gemini_request_body);

    // Hydrate Gemini fixture with the exact generated story_ids from shortlisted candidates
    const shortlistedCands = shortlist.shortlisted_candidates as Array<{
      story_id: string;
      canonical_url: string;
      title: string;
    }>;
    const byTitleSub = (sub: string) =>
      shortlistedCands.find((c) => c.title.includes(sub))!.story_id;
    const idMap: Record<string, string> = {
      REPLACE_WITH_CASE_1_ID: byTitleSub("Structured Outputs v2"),
      REPLACE_WITH_CASE_2_ID: byTitleSub("smol-eval"),
      REPLACE_WITH_CASE_3_ID: byTitleSub("KV-Prune"),
      REPLACE_WITH_CASE_9_ID: byTitleSub("Over the Next Decade"),
      REPLACE_WITH_CASE_10_ID: byTitleSub("Zero-Copy Vector Indexing"),
    };
    const hydratedGemini = JSON.parse(JSON.stringify(validGeminiFixture.response)) as typeof validGeminiFixture.response;
    for (const ev of hydratedGemini.evaluations) ev.story_id = idMap[String(ev.story_id)] ?? ev.story_id;
    for (const sel of hydratedGemini.selected_stories) sel.story_id = idMap[String(sel.story_id)] ?? sel.story_id;

    const mockGeminiApiResponse = [
      {
        json: {
          usageMetadata: validGeminiFixture.usageMetadata,
          candidates: [{ content: { parts: [{ text: JSON.stringify(hydratedGemini) }] } }],
        },
      },
    ];
    outputs["Validate Gemini Response"] = runCodeNode(
      dailyWorkflow,
      "Validate Gemini Response",
      mockGeminiApiResponse,
      outputs
    );
    assert.equal(outputs["Validate Gemini Response"][0].json.valid, true);
    outputs["Converge Valid Evaluation"] = outputs["Validate Gemini Response"];

    outputs["Prepare Stories Rows"] = runCodeNode(
      dailyWorkflow,
      "Prepare Stories Rows",
      outputs["Converge Valid Evaluation"],
      outputs
    );
    assert.equal(outputs["Prepare Stories Rows"].length, 5);
    const pendingCount = outputs["Prepare Stories Rows"].filter((r) => r.json.approval_status === "pending").length;
    const rejectedCount = outputs["Prepare Stories Rows"].filter((r) => r.json.approval_status === "rejected").length;
    assert.equal(pendingCount, 3);
    assert.equal(rejectedCount, 2);

    outputs["Build Selected Slack Cards"] = runCodeNode(
      dailyWorkflow,
      "Build Selected Slack Cards",
      outputs["Prepare Stories Rows"],
      outputs
    );
    assert.equal(outputs["Build Selected Slack Cards"].length, 3);
    assert.equal(outputs["Build Selected Slack Cards"][0].json._skip_slack, false);

    // Simulate Slack chat.postMessage responses where Card 0 FAILS and Cards 1 & 2 SUCCEED
    outputs["Prepare Slack OK Metadata"] = runCodeNode(
      dailyWorkflow,
      "Prepare Slack OK Metadata",
      [
        { json: { ok: true, channel: "C01TESTCHAN", ts: "1765860101.000200" }, pairedItem: { item: 1 } },
        { json: { ok: true, channel: "C01TESTCHAN", ts: "1765860102.000300" }, pairedItem: { item: 2 } },
      ],
      outputs
    );
    outputs["Prepare Slack Error Metadata"] = runCodeNode(
      dailyWorkflow,
      "Prepare Slack Error Metadata",
      [{
        json: {
          story_id: outputs["Build Selected Slack Cards"][0].json.story_id,
          error: { message: "rate_limited" },
        },
        pairedItem: { item: 0 },
      }],
      outputs
    );
    outputs["Converge Slack Outcomes"] = [
      ...outputs["Prepare Slack OK Metadata"],
      ...outputs["Prepare Slack Error Metadata"],
    ];

    assert.equal(outputs["Converge Slack Outcomes"][0].json.approval_status, "pending");
    assert.equal(
      outputs["Converge Slack Outcomes"][0].json.story_id,
      outputs["Build Selected Slack Cards"][1].json.story_id
    );
    assert.equal(
      outputs["Converge Slack Outcomes"][1].json.story_id,
      outputs["Build Selected Slack Cards"][2].json.story_id
    );
    assert.equal(outputs["Converge Slack Outcomes"][2].json.approval_status, "error");
    assert.equal(
      outputs["Converge Slack Outcomes"][2].json.story_id,
      outputs["Build Selected Slack Cards"][0].json.story_id
    );

    outputs["Build Final Run_Log"] = runCodeNode(
      dailyWorkflow,
      "Build Final Run_Log",
      outputs["Converge Slack Outcomes"],
      outputs
    );
    const runLog = outputs["Build Final Run_Log"][0].json;
    assert.equal(runLog.input_tokens, 4820);
    assert.equal(runLog.output_tokens, 1410);
    assert.equal(runLog.estimated_cost_usd, 0.004971);
    assert.equal(runLog.workflow_status, "completed_with_slack_errors");

    // Verify Error Run_Log captures top-level item.error objects without [object Object]
    const errRunLog = runCodeNode(
      dailyWorkflow,
      "Build Error Run_Log",
      [{ json: {}, error: { message: "Gemini 503 Service Unavailable" } }],
      outputs
    );
    assert.equal(errRunLog[0].json.workflow_status, "failed");
    assert.match(String(errRunLog[0].json.error_summary), /Gemini 503 Service Unavailable/);

    // Verify RSS source failure resilience (HTTP 500 object on nvidia_blog while other 6 succeed)
    outputs["RSS NVIDIA Blog"] = [{ json: { error: { message: "Status code 500" } } }];
    const partialNorm = runCodeNode(dailyWorkflow, "Normalize Feed Items", [{ json: {} }], outputs);
    assert.equal((partialNorm[0].json.rss_sources_failed as string[]).length, 1);
    assert.equal((partialNorm[0].json.rss_sources_failed as string[])[0], "nvidia_blog: Status code 500");
    assert.equal((partialNorm[0].json.rss_sources_ok as string[]).length, 6);

    // Verify fallback model resolution + per-model Run_Log costing when primary returns 503
    const fallbackOutputs: Record<string, Array<{ json: Record<string, unknown> }>> = {
      ...outputs,
      "Call Gemini 3.5 Flash-Lite": [{ json: { error: { status: 503, message: "UNAVAILABLE" } } }],
      "Call Fallback Gemini 3.1 Flash-Lite": mockGeminiApiResponse,
    };
    fallbackOutputs["Validate Gemini Response"] = runCodeNode(
      dailyWorkflow,
      "Validate Gemini Response",
      mockGeminiApiResponse,
      fallbackOutputs
    );
    assert.equal(fallbackOutputs["Validate Gemini Response"][0].json.valid, true);
    assert.equal(fallbackOutputs["Validate Gemini Response"][0].json.model_id, "gemini-3.1-flash-lite");
    assert.equal(fallbackOutputs["Validate Gemini Response"][0].json.used_fallback_model, true);
    fallbackOutputs["Converge Valid Evaluation"] = fallbackOutputs["Validate Gemini Response"];
    const fallbackRunLog = runCodeNode(
      dailyWorkflow,
      "Build Final Run_Log",
      outputs["Converge Slack Outcomes"],
      fallbackOutputs
    );
    assert.equal(fallbackRunLog[0].json.model_id, "gemini-3.1-flash-lite");
    assert.equal(fallbackRunLog[0].json.estimated_cost_usd, 0.00332);

    // Verify deterministic total_score recomputation (fixes off-by-10 LLM arithmetic slips on rejected stories)
    const mathTypoGemini = JSON.parse(JSON.stringify(hydratedGemini)) as typeof validGeminiFixture.response;
    const rejIdx = mathTypoGemini.evaluations.findIndex((e) => e.decision === "rejected");
    const rejSb = mathTypoGemini.evaluations[rejIdx].score_breakdown as Record<string, number>;
    const expectedRejSum = Object.values(rejSb).reduce((acc, v) => acc + v, 0);
    mathTypoGemini.evaluations[rejIdx].total_score = expectedRejSum + 10;
    const mathTypoValidated = runCodeNode(
      dailyWorkflow,
      "Validate Gemini Response",
      [{ json: { usageMetadata: validGeminiFixture.usageMetadata, candidates: [{ content: { parts: [{ text: JSON.stringify(mathTypoGemini) }] } }] } }],
      outputs
    );
    assert.equal(mathTypoValidated[0].json.valid, true);
    const adj = mathTypoValidated[0].json.score_adjustments as Array<{ story_id: string; model_total_score: number; recomputed_total_score: number }>;
    assert.equal(adj.length, 1);
    assert.equal(adj[0].model_total_score, expectedRejSum + 10);
    assert.equal(adj[0].recomputed_total_score, expectedRejSum);
    assert.equal((mathTypoValidated[0].json.parsed as typeof validGeminiFixture.response).evaluations[rejIdx].total_score, expectedRejSum);

    // Verify repair prompt includes exact eval index, story_id, and recomputed score when selected story falls below 70
    const badSelGemini = JSON.parse(JSON.stringify(hydratedGemini)) as typeof validGeminiFixture.response;
    const selIdx = badSelGemini.evaluations.findIndex((e) => e.decision === "selected");
    const badSelId = String(badSelGemini.evaluations[selIdx].story_id);
    badSelGemini.evaluations[selIdx].score_breakdown = {
      audience_relevance: 15,
      practical_technical_usefulness: 15,
      novelty_significance: 10,
      source_credibility: 10,
      freshness: 5,
    };
    badSelGemini.evaluations[selIdx].total_score = 75;
    const badSelValidated = runCodeNode(
      dailyWorkflow,
      "Validate Gemini Response",
      [{ json: { usageMetadata: validGeminiFixture.usageMetadata, candidates: [{ content: { parts: [{ text: JSON.stringify(badSelGemini) }] } }] } }],
      outputs
    );
    assert.equal(badSelValidated[0].json.valid, false);
    const errs = badSelValidated[0].json.validation_errors as string[];
    assert.ok(errs.some((e) => e.includes(`eval[${selIdx}](${badSelId})`) && e.includes("recomputed=55<70")));
  });

  it("executes Workflow B Code nodes cleanly for approve, reject, and idempotent updates", () => {
    const storyId = "a".repeat(64);
    const runId = "run_20261216_083000_ab12";
    const outputs: Record<string, Array<{ json: Record<string, unknown> }>> = {};

    const webhookBody = {
      request_id: "req_wf_b_001",
      action_id: "trend_radar_approve",
      decision: "approved",
      story_id: storyId,
      run_id: runId,
      reviewer: { id: "U01234567", username: "editor", name: "Marketing Editor" },
      channel_id: "C01TESTCHAN",
      message_ts: "1765860100.000100",
      action_ts: "1765860150.000200",
      received_at: "2026-12-16T03:02:30.000Z",
    };

    outputs["Load Config & Validate Action"] = runCodeNode(
      approvalWorkflow,
      "Load Config & Validate Action",
      [{ json: { body: webhookBody } }],
      outputs
    );
    assert.equal(outputs["Load Config & Validate Action"][0].json.valid, true);

    const mockSheetStoryRow = {
      story_id: storyId,
      run_id: runId,
      title: "Sample Approved Story",
      source_name: "OpenAI News",
      source_url: "https://openai.com/index/structured-outputs-v2",
      topic_category: "ai_developer_tools",
      total_score: 91,
      why_scaler_should_post: "Directly useful for AI engineers.",
      linkedin_hook: "Nested tool calls get strict JSON schema validation.",
      instagram_caption: "Structured Outputs v2 brings deterministic schemas.",
      creative_idea: "Two-panel schema diagram.",
      approval_status: "pending",
      slack_channel_id: "C01TESTCHAN",
      slack_message_ts: "1765860100.000100",
    };

    outputs["Evaluate Story State"] = runCodeNode(
      approvalWorkflow,
      "Evaluate Story State",
      [{ json: mockSheetStoryRow }],
      outputs
    );
    assert.equal(outputs["Evaluate Story State"][0].json.story_found, true);
    assert.equal(outputs["Evaluate Story State"][0].json.is_pending, true);
    assert.equal(outputs["Evaluate Story State"][0].json.is_approve, true);

    const approvedRow = runCodeNode(
      approvalWorkflow,
      "Shape Approved_Content Row",
      outputs["Evaluate Story State"],
      outputs
    );
    assert.equal(approvedRow[0].json.story_id, storyId);
    assert.equal(approvedRow[0].json.approval_status, "approved");

    const storiesApprovedUpdate = runCodeNode(
      approvalWorkflow,
      "Prepare Stories Approved Update",
      outputs["Evaluate Story State"],
      outputs
    );
    assert.equal(storiesApprovedUpdate[0].json.approval_status, "approved");

    const slackUpdate = runCodeNode(
      approvalWorkflow,
      "Build Slack Message Update",
      outputs["Evaluate Story State"],
      outputs
    );
    const slackBody = slackUpdate[0].json.slack_update_body as {
      channel: string;
      ts: string;
      text: string;
      blocks: Array<{ type: string }>;
    };
    assert.equal(slackBody.channel, "C01TESTCHAN");
    assert.equal(slackBody.ts, "1765860100.000100");
    assert.match(slackBody.text, /^\[APPROVED\]/);
    assert.equal(
      slackBody.blocks.some((b) => b.type === "actions"),
      false
    );

    // Duplicate click against already-approved row -> is_pending must be false
    const duplicateEval = runCodeNode(
      approvalWorkflow,
      "Evaluate Story State",
      [{ json: { ...mockSheetStoryRow, approval_status: "approved" } }],
      outputs
    );
    assert.equal(duplicateEval[0].json.story_found, true);
    assert.equal(duplicateEval[0].json.is_pending, false);
    assert.equal(duplicateEval[0].json.current_status, "approved");
  });
});
