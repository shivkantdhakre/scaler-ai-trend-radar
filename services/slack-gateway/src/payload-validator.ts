import { randomUUID } from "node:crypto";

export const ALLOWED_ACTION_DECISION_MAP = {
  trend_radar_approve: "approved",
  trend_radar_reject: "rejected",
} as const;

export type AllowedActionId = keyof typeof ALLOWED_ACTION_DECISION_MAP;
export type DecisionValue = (typeof ALLOWED_ACTION_DECISION_MAP)[AllowedActionId];

export interface ValidatedSlackAction {
  request_id: string;
  action_id: AllowedActionId;
  decision: DecisionValue;
  story_id: string;
  run_id: string;
  reviewer: {
    id: string;
    username: string | null;
    name: string | null;
  };
  channel_id: string;
  message_ts: string;
  action_ts: string | null;
  received_at: string;
}

export interface PayloadValidationResult {
  valid: boolean;
  data?: ValidatedSlackAction;
  errorCode?:
    | "invalid_form_body"
    | "missing_payload_field"
    | "invalid_payload_json"
    | "unsupported_interaction_type"
    | "missing_actions"
    | "unsupported_action_id"
    | "invalid_action_value"
    | "invalid_story_id"
    | "invalid_run_id"
    | "decision_action_mismatch"
    | "missing_reviewer"
    | "missing_channel_or_message_ts";
  message?: string;
}

const STORY_ID_REGEX = /^[a-f0-9]{64}$/;
const RUN_ID_REGEX = /^[A-Za-z0-9._-]{4,128}$/;
const MESSAGE_TS_REGEX = /^[0-9]+\.[0-9]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function parseAndValidateSlackFormBody(
  rawBody: Buffer | string,
  requestId: string = randomUUID(),
  nowIso: string = new Date().toISOString()
): PayloadValidationResult {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
  if (!bodyStr.trim()) {
    return {
      valid: false,
      errorCode: "invalid_form_body",
      message: "Request body is empty",
    };
  }

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(bodyStr);
  } catch {
    return {
      valid: false,
      errorCode: "invalid_form_body",
      message: "Request body is not valid form-urlencoded data",
    };
  }

  const rawPayload = params.get("payload");
  if (!rawPayload || rawPayload.trim().length === 0) {
    return {
      valid: false,
      errorCode: "missing_payload_field",
      message: "Missing form field 'payload'",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawPayload);
  } catch {
    return {
      valid: false,
      errorCode: "invalid_payload_json",
      message: "Form field 'payload' does not contain valid JSON",
    };
  }

  if (!isRecord(parsed)) {
    return {
      valid: false,
      errorCode: "invalid_payload_json",
      message: "Slack payload must be a JSON object",
    };
  }

  if (parsed.type !== "block_actions") {
    return {
      valid: false,
      errorCode: "unsupported_interaction_type",
      message: "Only Slack 'block_actions' payloads are supported",
    };
  }

  if (!Array.isArray(parsed.actions) || parsed.actions.length === 0 || !isRecord(parsed.actions[0])) {
    return {
      valid: false,
      errorCode: "missing_actions",
      message: "Slack payload must include at least one action",
    };
  }

  const action = parsed.actions[0];
  const actionIdRaw = asNonEmptyString(action.action_id);
  if (
    !actionIdRaw ||
    !Object.prototype.hasOwnProperty.call(ALLOWED_ACTION_DECISION_MAP, actionIdRaw)
  ) {
    return {
      valid: false,
      errorCode: "unsupported_action_id",
      message: "Unsupported or missing Slack action_id",
    };
  }
  const actionId = actionIdRaw as AllowedActionId;
  const expectedDecision = ALLOWED_ACTION_DECISION_MAP[actionId];

  const actionValueStr = asNonEmptyString(action.value);
  if (!actionValueStr) {
    return {
      valid: false,
      errorCode: "invalid_action_value",
      message: "Missing action.value metadata",
    };
  }

  let actionValue: unknown;
  try {
    actionValue = JSON.parse(actionValueStr);
  } catch {
    return {
      valid: false,
      errorCode: "invalid_action_value",
      message: "action.value must be a compact JSON string",
    };
  }

  if (!isRecord(actionValue)) {
    return {
      valid: false,
      errorCode: "invalid_action_value",
      message: "action.value must decode to a JSON object",
    };
  }

  const storyId = asNonEmptyString(actionValue.story_id);
  if (!storyId || !STORY_ID_REGEX.test(storyId)) {
    return {
      valid: false,
      errorCode: "invalid_story_id",
      message: "story_id must be a 64-character lowercase SHA-256 hex digest",
    };
  }

  const runId = asNonEmptyString(actionValue.run_id);
  if (!runId || !RUN_ID_REGEX.test(runId)) {
    return {
      valid: false,
      errorCode: "invalid_run_id",
      message: "run_id is missing or does not match expected format",
    };
  }

  const decision = asNonEmptyString(actionValue.decision);
  if (decision !== expectedDecision) {
    return {
      valid: false,
      errorCode: "decision_action_mismatch",
      message: `action.value.decision must equal '${expectedDecision}' for action_id '${actionId}'`,
    };
  }

  if (!isRecord(parsed.user) || !asNonEmptyString(parsed.user.id) || asNonEmptyString(parsed.user.id)!.length < 2) {
    return {
      valid: false,
      errorCode: "missing_reviewer",
      message: "Slack payload missing user.id",
    };
  }
  const reviewerId = asNonEmptyString(parsed.user.id)!;
  const reviewerUsername = asNonEmptyString(parsed.user.username);
  const reviewerName = asNonEmptyString(parsed.user.name);

  const channelObj = isRecord(parsed.channel) ? parsed.channel : null;
  const containerObj = isRecord(parsed.container) ? parsed.container : null;
  const messageObj = isRecord(parsed.message) ? parsed.message : null;

  const channelId =
    asNonEmptyString(channelObj?.id) ?? asNonEmptyString(containerObj?.channel_id);
  const messageTs =
    asNonEmptyString(messageObj?.ts) ?? asNonEmptyString(containerObj?.message_ts);

  if (!channelId || channelId.length < 2 || !messageTs || !MESSAGE_TS_REGEX.test(messageTs)) {
    return {
      valid: false,
      errorCode: "missing_channel_or_message_ts",
      message: "Slack payload missing valid channel_id or message_ts",
    };
  }

  const actionTs = asNonEmptyString(action.action_ts);

  return {
    valid: true,
    data: {
      request_id: requestId,
      action_id: actionId,
      decision: expectedDecision,
      story_id: storyId,
      run_id: runId,
      reviewer: {
        id: reviewerId,
        username: reviewerUsername,
        name: reviewerName,
      },
      channel_id: channelId,
      message_ts: messageTs,
      action_ts: actionTs,
      received_at: nowIso,
    },
  };
}
