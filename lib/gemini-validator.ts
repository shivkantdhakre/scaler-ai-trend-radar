import type {
  EditorialPolicy,
  GeminiEvaluationResponse,
  NormalizedStory,
  ScoringRubric,
} from "./types.js";

const VALID_TOPIC_CATEGORIES = new Set([
  "foundation_models",
  "ai_developer_tools",
  "open_source_ai",
  "ai_engineering",
  "ml_infrastructure",
  "applied_research",
  "ai_security_reliability",
  "funding_or_finance",
  "acquisition_or_corporate",
  "financial_market_news",
  "promotional_event",
  "generic_opinion",
  "off_topic",
  "insufficient_evidence",
]);

const HARD_EXCLUDED_CATEGORIES = new Set([
  "funding_or_finance",
  "acquisition_or_corporate",
  "financial_market_news",
  "promotional_event",
  "generic_opinion",
  "off_topic",
  "insufficient_evidence",
]);

export interface ScoreAdjustment {
  story_id: string;
  model_total_score: unknown;
  recomputed_total_score: number;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  score_adjustments?: ScoreAdjustment[];
  parsed?: GeminiEvaluationResponse;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidHttpUrl(value: unknown): boolean {
  if (typeof value !== "string" || value.trim().length === 0) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function validateGeminiResponse(
  rawResponse: string | unknown,
  submittedCandidates: Array<Pick<NormalizedStory, "story_id" | "source_id" | "canonical_url" | "url">>,
  policy: EditorialPolicy,
  rubric: ScoringRubric
): ValidationResult {
  const errors: string[] = [];

  let data: unknown = rawResponse;
  if (typeof rawResponse === "string") {
    try {
      data = JSON.parse(rawResponse);
    } catch {
      return { valid: false, errors: ["invalid_json: Model response is not valid JSON"] };
    }
  }

  if (!isRecord(data)) {
    return { valid: false, errors: ["invalid_shape: Root response must be a JSON object"] };
  }

  if (!Array.isArray(data.evaluations)) {
    errors.push("missing_evaluations: evaluations must be an array");
  }
  if (!Array.isArray(data.selected_stories)) {
    errors.push("missing_selected_stories: selected_stories must be an array");
  }
  if (!isRecord(data.aggregate_summary)) {
    errors.push("missing_aggregate_summary: aggregate_summary must be an object");
  }
  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const submittedMap = new Map(submittedCandidates.map((c) => [c.story_id, c]));
  const rubricMaxByKey = new Map(rubric.criteria.map((c) => [c.key, c.max_score]));

  const evaluations = data.evaluations as unknown[];
  const selectedStories = data.selected_stories as unknown[];
  const aggregateSummary = data.aggregate_summary as Record<string, unknown>;

  if (evaluations.length !== submittedCandidates.length) {
    errors.push(
      `evaluation_count_mismatch: Expected ${submittedCandidates.length} evaluations, received ${evaluations.length}`
    );
  }

  if (selectedStories.length > policy.selection.max_selected_stories) {
    errors.push(
      `too_many_selected: Expected at most ${policy.selection.max_selected_stories} selected_stories, received ${selectedStories.length}`
    );
  }

  const seenEvalIds = new Set<string>();
  const selectedEvalIds = new Set<string>();
  const evalById = new Map<string, Record<string, unknown>>();
  const scoreAdjustments: ScoreAdjustment[] = [];
  let evalSelectedCount = 0;
  let evalRejectedCount = 0;

  for (let i = 0; i < evaluations.length; i += 1) {
    const ev = evaluations[i];
    if (!isRecord(ev)) {
      errors.push(`evaluations[${i}] is not an object`);
      continue;
    }

    const storyId = ev.story_id;
    if (!isNonEmptyString(storyId) || !submittedMap.has(storyId)) {
      errors.push(`unknown_story_id: evaluations[${i}].story_id '${String(storyId)}' was not submitted`);
      continue;
    }

    if (seenEvalIds.has(storyId)) {
      errors.push(`duplicate_evaluation: story_id '${storyId}' evaluated multiple times`);
      continue;
    }
    seenEvalIds.add(storyId);
    evalById.set(storyId, ev);

    if (ev.decision !== "selected" && ev.decision !== "rejected") {
      errors.push(`invalid_decision: evaluations[${i}](${storyId}).decision must be 'selected' or 'rejected' (got '${String(ev.decision)}')`);
    }

    if (!isRecord(ev.score_breakdown)) {
      errors.push(`missing_score_breakdown: evaluations[${i}](${storyId})`);
    } else {
      let sum = 0;
      let allComponentsValid = true;
      for (const [key, maxScore] of rubricMaxByKey.entries()) {
        const val = ev.score_breakdown[key];
        if (typeof val !== "number" || !Number.isInteger(val) || val < 0 || val > maxScore) {
          allComponentsValid = false;
          errors.push(
            `invalid_score_component: evaluations[${i}](${storyId}).score_breakdown.${key}=${String(val)} (expected integer 0..${maxScore})`
          );
        } else {
          sum += val;
        }
      }

      if (allComponentsValid) {
        if (ev.total_score !== sum) {
          scoreAdjustments.push({
            story_id: storyId,
            model_total_score: ev.total_score,
            recomputed_total_score: sum,
          });
          ev.total_score = sum;
        }
      } else if (
        typeof ev.total_score !== "number" ||
        !Number.isInteger(ev.total_score) ||
        ev.total_score < 0 ||
        ev.total_score > rubric.total_max_score
      ) {
        errors.push(`invalid_total_score: evaluations[${i}](${storyId}).total_score must be integer 0..${rubric.total_max_score}`);
      }
    }

    if (!isNonEmptyString(ev.topic_category) || !VALID_TOPIC_CATEGORIES.has(ev.topic_category)) {
      errors.push(`invalid_topic_category: evaluations[${i}](${storyId})='${String(ev.topic_category)}'`);
    }
    if (!isNonEmptyString(ev.audience_relevance_reason)) {
      errors.push(`missing_audience_relevance_reason: evaluations[${i}](${storyId})`);
    }
    if (!isNonEmptyString(ev.technical_significance)) {
      errors.push(`missing_technical_significance: evaluations[${i}](${storyId})`);
    }
    if (!isNonEmptyString(ev.evidence_limitations)) {
      errors.push(`missing_evidence_limitations: evaluations[${i}](${storyId})`);
    }
    if (!isNonEmptyString(ev.published_at)) {
      errors.push(`missing_published_at: evaluations[${i}](${storyId})`);
    }

    if (ev.decision === "selected") {
      evalSelectedCount += 1;
      selectedEvalIds.add(storyId);

      if (typeof ev.total_score === "number" && ev.total_score < policy.selection.min_selection_score) {
        errors.push(
          `score_below_threshold: evaluations[${i}](${storyId}) selected with recomputed total_score ${ev.total_score} < ${policy.selection.min_selection_score}`
        );
      }
      if (isNonEmptyString(ev.topic_category) && HARD_EXCLUDED_CATEGORIES.has(ev.topic_category)) {
        errors.push(
          `excluded_topic_selected: evaluations[${i}](${storyId}) cannot be selected with topic_category '${ev.topic_category}'`
        );
      }
      if (!isNonEmptyString(ev.selection_reason)) {
        errors.push(`missing_selection_reason: evaluations[${i}](${storyId}) selected story must have selection_reason`);
      }
    } else if (ev.decision === "rejected") {
      evalRejectedCount += 1;
      if (!isNonEmptyString(ev.rejection_reason)) {
        errors.push(`missing_rejection_reason: evaluations[${i}](${storyId}) rejected story must have rejection_reason`);
      }
    }
  }

  for (const submitted of submittedCandidates) {
    if (!seenEvalIds.has(submitted.story_id)) {
      errors.push(`missing_candidate_evaluation: submitted story '${submitted.story_id}' missing from evaluations`);
    }
  }

  const seenSelectedStoryIds = new Set<string>();

  for (let i = 0; i < selectedStories.length; i += 1) {
    const item = selectedStories[i];
    if (!isRecord(item)) {
      errors.push(`selected_stories[${i}] is not an object`);
      continue;
    }

    const storyId = item.story_id;
    if (!isNonEmptyString(storyId) || !submittedMap.has(storyId)) {
      errors.push(`unknown_selected_story_id: selected_stories[${i}].story_id '${String(storyId)}' not submitted`);
      continue;
    }
    if (seenSelectedStoryIds.has(storyId)) {
      errors.push(`duplicate_selected_story: '${storyId}' appears multiple times in selected_stories`);
      continue;
    }
    seenSelectedStoryIds.add(storyId);

    const matchingEval = evalById.get(storyId);
    if (!matchingEval || matchingEval.decision !== "selected") {
      errors.push(`selection_decision_mismatch: '${storyId}' in selected_stories is not marked 'selected' in evaluations`);
    }

    if (!isValidHttpUrl(item.source_url)) {
      errors.push(`missing_or_invalid_source_url: selected_stories[${i}] missing valid source_url`);
    } else {
      const expected = submittedMap.get(storyId)!;
      if (item.source_url !== expected.canonical_url && item.source_url !== expected.url) {
        errors.push(`source_url_mismatch: selected_stories[${i}].source_url does not match candidate URL`);
      }
    }

    const requiredTextFields = [
      "short_summary",
      "why_scaler_should_post",
      "linkedin_hook",
      "instagram_caption",
      "creative_idea",
    ];
    for (const field of requiredTextFields) {
      if (!isNonEmptyString(item[field])) {
        errors.push(`empty_draft_field: selected_stories[${i}].${field} must be non-empty`);
      }
    }
  }

  if (selectedStories.length !== selectedEvalIds.size) {
    errors.push(
      `selected_count_mismatch: selected_stories (${selectedStories.length}) != evaluations marked selected (${selectedEvalIds.size})`
    );
  }

  if (aggregateSummary.total_candidates !== submittedCandidates.length) {
    errors.push("aggregate_total_mismatch: aggregate_summary.total_candidates mismatch");
  }
  if (aggregateSummary.selected_count !== evalSelectedCount) {
    errors.push("aggregate_selected_mismatch: aggregate_summary.selected_count mismatch");
  }
  if (aggregateSummary.rejected_count !== evalRejectedCount) {
    errors.push("aggregate_rejected_mismatch: aggregate_summary.rejected_count mismatch");
  }

  if (errors.length > 0) {
    return { valid: false, errors, score_adjustments: scoreAdjustments };
  }

  return {
    valid: true,
    errors: [],
    score_adjustments: scoreAdjustments,
    parsed: data as unknown as GeminiEvaluationResponse,
  };
}
