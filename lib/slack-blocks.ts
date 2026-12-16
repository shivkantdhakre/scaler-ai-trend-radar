import type { GeminiEvaluationItem, GeminiSelectedStory, NormalizedStory } from "./types.js";

export interface SlackBlockKitPayload {
  text: string;
  blocks: Array<Record<string, unknown>>;
}

function truncateSlackText(text: string, maxLen: number): string {
  const clean = text.trim();
  return clean.length > maxLen ? clean.slice(0, maxLen - 3).trimEnd() + "..." : clean;
}

export function buildApprovalCardBlocks(
  selected: GeminiSelectedStory,
  evaluation: GeminiEvaluationItem,
  candidate: Pick<NormalizedStory, "title" | "source_name" | "published_at" | "canonical_url">,
  runId: string
): SlackBlockKitPayload {
  const publishedDate = candidate.published_at ? candidate.published_at.slice(0, 16).replace("T", " ") + " UTC" : "Unknown";
  const reason = evaluation.selection_reason || evaluation.technical_significance;

  const approveValue = JSON.stringify({
    story_id: selected.story_id,
    run_id: runId,
    decision: "approved",
  });
  const rejectValue = JSON.stringify({
    story_id: selected.story_id,
    run_id: runId,
    decision: "rejected",
  });

  const blocks: Array<Record<string, unknown>> = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: truncateSlackText(candidate.title, 150),
        emoji: false,
      },
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `*Source:* ${candidate.source_name}  |  *Published:* ${publishedDate}  |  *Score:* ${evaluation.total_score}/100  |  *Category:* \`${evaluation.topic_category}\``,
        },
      ],
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Summary*\n${truncateSlackText(selected.short_summary, 700)}`,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Selection Reason & Technical Significance*\n${truncateSlackText(reason, 500)}\n\n*Why This Matters to Scaler's Audience*\n${truncateSlackText(selected.why_scaler_should_post, 500)}`,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*LinkedIn Hook*\n${truncateSlackText(selected.linkedin_hook, 500)}`,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Instagram Caption*\n${truncateSlackText(selected.instagram_caption, 650)}`,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Creative Idea*\n${truncateSlackText(selected.creative_idea, 500)}\n\n*Source Link:* <${selected.source_url}|Read original source>`,
      },
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `Run ID: \`${runId}\`  |  Story ID: \`${selected.story_id.slice(0, 12)}...\``,
        },
      ],
    },
    {
      type: "actions",
      block_id: `trend_radar_decision_${selected.story_id.slice(0, 16)}`,
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Approve", emoji: false },
          style: "primary",
          action_id: "trend_radar_approve",
          value: approveValue,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "Reject", emoji: false },
          style: "danger",
          action_id: "trend_radar_reject",
          value: rejectValue,
        },
      ],
    },
  ];

  return {
    text: `Scaler AI Trend Radar candidate (${evaluation.total_score}/100): ${candidate.title}`,
    blocks,
  };
}

export function buildDecidedCardBlocks(params: {
  title: string;
  sourceName: string;
  sourceUrl: string;
  totalScore: number | string;
  decision: "approved" | "rejected";
  reviewerLabel: string;
  decidedAtIso: string;
  storyId: string;
  runId: string;
}): SlackBlockKitPayload {
  const statusLabel = params.decision === "approved" ? "APPROVED" : "REJECTED";
  const blocks: Array<Record<string, unknown>> = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: truncateSlackText(`[${statusLabel}] ${params.title}`, 150),
        emoji: false,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Decision:* ${statusLabel}\n*Reviewed by:* ${params.reviewerLabel}\n*Decided at:* ${params.decidedAtIso}\n*Source:* ${params.sourceName} (${params.totalScore}/100)\n*Link:* <${params.sourceUrl}|Original source>`,
      },
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `Run ID: \`${params.runId}\`  |  Story ID: \`${params.storyId.slice(0, 12)}...\``,
        },
      ],
    },
  ];

  return {
    text: `[${statusLabel}] ${params.title}`,
    blocks,
  };
}
