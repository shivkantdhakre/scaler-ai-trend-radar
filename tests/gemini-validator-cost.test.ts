import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { calculateGeminiCost } from "../lib/cost-calculator.js";
import { deduplicateStories, evaluateDeterministicPreFilter } from "../lib/filtering-dedup.js";
import { validateGeminiResponse } from "../lib/gemini-validator.js";
import { normalizeFeedItem } from "../lib/rss-normalizer.js";
import { buildApprovalCardBlocks, buildDecidedCardBlocks } from "../lib/slack-blocks.js";
import type { CostConfig, EditorialPolicy, ScoringRubric } from "../lib/types.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const policy = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "config/editorial-policy.json"), "utf8")
) as EditorialPolicy;
const rubric = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "config/scoring-rubric.json"), "utf8")
) as ScoringRubric;
const costConfig = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "config/cost.json"), "utf8")
) as CostConfig;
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
const invalidGeminiFixture = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "test-fixtures/gemini/invalid-cases.json"), "utf8")
) as {
  malformed_json_text: string;
  unknown_story_id_payload: unknown;
};

function buildKeptCandidates() {
  const byCase = new Map<string, ReturnType<typeof normalizeFeedItem>>();
  for (const entry of rssFixture.items) {
    byCase.set(
      entry.fixture_case,
      normalizeFeedItem(entry.raw_item, entry.source, rssFixture.reference_now_iso)
    );
  }
  const normalized = Array.from(byCase.values()).filter(
    (story) =>
      evaluateDeterministicPreFilter(story, policy, rubric, rssFixture.reference_now_iso).keep
  );
  const deduped = deduplicateStories(normalized, [], 30, rssFixture.reference_now_iso);
  return { byCase, candidates: deduped.uniqueStories };
}

function hydrateValidResponse(byCase: Map<string, ReturnType<typeof normalizeFeedItem>>) {
  const idMap: Record<string, string> = {
    REPLACE_WITH_CASE_1_ID: byCase.get("1_recent_llm_api_release")!.story_id,
    REPLACE_WITH_CASE_2_ID: byCase.get("2_new_open_source_ai_framework")!.story_id,
    REPLACE_WITH_CASE_3_ID: byCase.get("3_practical_research_preprint")!.story_id,
    REPLACE_WITH_CASE_9_ID: byCase.get("9_generic_opinion_no_evidence_reject")!.story_id,
    REPLACE_WITH_CASE_10_ID: byCase.get("10_developer_ai_tool_release_eligible")!.story_id,
  };
  const cloned = JSON.parse(JSON.stringify(validGeminiFixture.response)) as typeof validGeminiFixture.response;
  for (const ev of cloned.evaluations) {
    ev.story_id = idMap[String(ev.story_id)] ?? ev.story_id;
  }
  for (const sel of cloned.selected_stories) {
    sel.story_id = idMap[String(sel.story_id)] ?? sel.story_id;
  }
  return cloned;
}

describe("Gemini response validation, cost calculation, and Slack Block Kit builders", () => {
  it("accepts a valid structured Gemini evaluation response and builds Slack Block Kit cards", () => {
    const { byCase, candidates } = buildKeptCandidates();
    assert.equal(candidates.length, 5);

    const payload = hydrateValidResponse(byCase);
    const result = validateGeminiResponse(JSON.stringify(payload), candidates, policy, rubric);
    assert.equal(result.valid, true, `Unexpected validation errors: ${result.errors.join("; ")}`);
    assert.equal(result.parsed?.selected_stories.length, 3);

    const firstSelected = result.parsed!.selected_stories[0];
    const firstEval = result.parsed!.evaluations.find((e) => e.story_id === firstSelected.story_id)!;
    const firstCandidate = candidates.find((c) => c.story_id === firstSelected.story_id)!;
    const card = buildApprovalCardBlocks(firstSelected, firstEval, firstCandidate, "run_test_001");

    assert.ok(card.blocks.length >= 6);
    const actionsBlock = card.blocks.find((b) => b.type === "actions") as {
      elements: Array<{ action_id: string; value: string }>;
    };
    assert.equal(actionsBlock.elements[0].action_id, "trend_radar_approve");
    assert.equal(actionsBlock.elements[1].action_id, "trend_radar_reject");
    assert.deepEqual(JSON.parse(actionsBlock.elements[0].value), {
      story_id: firstSelected.story_id,
      run_id: "run_test_001",
      decision: "approved",
    });

    const decidedCard = buildDecidedCardBlocks({
      title: firstCandidate.title,
      sourceName: firstCandidate.source_name,
      sourceUrl: firstSelected.source_url,
      totalScore: firstEval.total_score,
      decision: "approved",
      reviewerLabel: "<@U12345>",
      decidedAtIso: "2026-12-16T03:15:00.000Z",
      storyId: firstSelected.story_id,
      runId: "run_test_001",
    });
    assert.match(decidedCard.text, /^\[APPROVED\]/);
    assert.equal(
      decidedCard.blocks.some((b) => b.type === "actions"),
      false
    );
  });

  it("rejects malformed JSON", () => {
    const { candidates } = buildKeptCandidates();
    const res = validateGeminiResponse(invalidGeminiFixture.malformed_json_text, candidates, policy, rubric);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.startsWith("invalid_json")));
  });

  it("rejects unknown story ID", () => {
    const { candidates } = buildKeptCandidates();
    const res = validateGeminiResponse(
      invalidGeminiFixture.unknown_story_id_payload,
      [candidates[0]],
      policy,
      rubric
    );
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.startsWith("unknown_story_id")));
  });

  it("recomputes total_score deterministically from valid breakdown integers and rejects selected stories below threshold", () => {
    const { byCase, candidates } = buildKeptCandidates();
    const payload = hydrateValidResponse(byCase);
    const sb = payload.evaluations[0].score_breakdown as Record<string, number>;
    const expectedSum = Object.values(sb).reduce((acc, v) => acc + v, 0);
    payload.evaluations[0].total_score = 99;
    const res = validateGeminiResponse(payload, candidates, policy, rubric);
    assert.equal(res.valid, true, `Expected deterministic recompute to pass: ${res.errors.join("; ")}`);
    assert.equal(res.parsed?.evaluations[0].total_score, expectedSum);
    assert.equal(res.score_adjustments?.length, 1);
    assert.equal(res.score_adjustments?.[0].model_total_score, 99);
    assert.equal(res.score_adjustments?.[0].recomputed_total_score, expectedSum);

    // Selected story whose true breakdown sums below 70 must still fail even if model wrote total_score: 75
    const belowPayload = hydrateValidResponse(byCase);
    belowPayload.evaluations[0].score_breakdown = {
      audience_relevance: 15,
      practical_technical_usefulness: 15,
      novelty_significance: 10,
      source_credibility: 10,
      freshness: 5,
    };
    belowPayload.evaluations[0].total_score = 75;
    const belowRes = validateGeminiResponse(belowPayload, candidates, policy, rubric);
    assert.equal(belowRes.valid, false);
    assert.ok(belowRes.errors.some((e) => e.startsWith("score_below_threshold") && e.includes("55 < 70")));
  });

  it("rejects more than three selected stories", () => {
    const { byCase, candidates } = buildKeptCandidates();
    const payload = hydrateValidResponse(byCase);
    const fourthEval = payload.evaluations[3];
    fourthEval.decision = "selected";
    fourthEval.selection_reason = "Fourth item forced into selection";
    fourthEval.rejection_reason = null;
    payload.selected_stories.push({
      story_id: fourthEval.story_id,
      short_summary: "Fourth summary that exceeds max 3 limit.",
      why_scaler_should_post: "Reason for fourth story.",
      linkedin_hook: "LinkedIn hook for fourth story.",
      instagram_caption: "Instagram caption for fourth story.",
      creative_idea: "Creative diagram for fourth story.",
      source_url: byCase.get("10_developer_ai_tool_release_eligible")!.canonical_url,
    });
    payload.aggregate_summary.selected_count = 4;
    payload.aggregate_summary.rejected_count = 1;

    const res = validateGeminiResponse(payload, candidates, policy, rubric);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.startsWith("too_many_selected")));
  });

  it("rejects selected story with missing source_url", () => {
    const { byCase, candidates } = buildKeptCandidates();
    const payload = hydrateValidResponse(byCase);
    payload.selected_stories[0].source_url = "";
    const res = validateGeminiResponse(payload, candidates, policy, rubric);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.startsWith("missing_or_invalid_source_url")));
  });

  it("rejects unknown topic_category outside the schema enum", () => {
    const { byCase, candidates } = buildKeptCandidates();
    const payload = hydrateValidResponse(byCase);
    payload.evaluations[0].topic_category = "invented_category";
    const res = validateGeminiResponse(payload, candidates, policy, rubric);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.startsWith("invalid_topic_category")));
  });

  it("calculates Gemini cost accurately from actual usage metadata", () => {
    // Prompt illustrative example: 20,000 input + 3,000 output = $0.0135
    const illustrative = calculateGeminiCost(20000, 3000, costConfig);
    assert.equal(illustrative.estimated_cost_usd, 0.0135);
    assert.equal(illustrative.exceeds_daily_alert_threshold, false);

    const fixtureCost = calculateGeminiCost(
      validGeminiFixture.usageMetadata.promptTokenCount,
      validGeminiFixture.usageMetadata.candidatesTokenCount,
      costConfig
    );
    // 4820/1e6 * 0.30 + 1410/1e6 * 2.50 = 0.001446 + 0.003525 = 0.004971
    assert.equal(fixtureCost.estimated_cost_usd, 0.004971);

    const fallbackLiteCost = calculateGeminiCost(4820, 1410, costConfig, "gemini-3.1-flash-lite");
    // 4820/1e6 * 0.25 + 1410/1e6 * 1.50 = 0.001205 + 0.002115 = 0.00332
    assert.equal(fallbackLiteCost.model_id, "gemini-3.1-flash-lite");
    assert.equal(fallbackLiteCost.estimated_cost_usd, 0.00332);

    const fallbackFlashCost = calculateGeminiCost(4820, 1410, costConfig, "gemini-3.8-flash");
    // 4820/1e6 * 0.75 + 1410/1e6 * 3.75 = 0.0089024999... -> 0.008902
    assert.equal(fallbackFlashCost.model_id, "gemini-3.8-flash");
    assert.equal(fallbackFlashCost.estimated_cost_usd, 0.008902);
  });
});
