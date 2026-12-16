import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseAndValidateSlackFormBody } from "../src/payload-validator.js";

const VALID_STORY_ID = "a".repeat(64);
const VALID_RUN_ID = "run_20261216_083000_ab12";

function encodeSlackForm(payloadObj: unknown): string {
  const params = new URLSearchParams();
  params.set("payload", JSON.stringify(payloadObj));
  return params.toString();
}

function makeBasePayload(actionId: string, valueObj: unknown) {
  return {
    type: "block_actions",
    user: { id: "U01234567", username: "editor", name: "Marketing Reviewer" },
    channel: { id: "C01234567" },
    message: { ts: "1765860123.000200" },
    actions: [
      {
        action_id: actionId,
        action_ts: "1765860125.000300",
        value: typeof valueObj === "string" ? valueObj : JSON.stringify(valueObj),
      },
    ],
  };
}

describe("parseAndValidateSlackFormBody", () => {
  it("parses and validates a valid approve action", () => {
    const body = encodeSlackForm(
      makeBasePayload("trend_radar_approve", {
        story_id: VALID_STORY_ID,
        run_id: VALID_RUN_ID,
        decision: "approved",
      })
    );
    const result = parseAndValidateSlackFormBody(body, "req-12345678", "2026-12-16T03:05:00.000Z");

    assert.equal(result.valid, true);
    assert.equal(result.data?.action_id, "trend_radar_approve");
    assert.equal(result.data?.decision, "approved");
    assert.equal(result.data?.story_id, VALID_STORY_ID);
    assert.equal(result.data?.run_id, VALID_RUN_ID);
    assert.equal(result.data?.reviewer.id, "U01234567");
    assert.equal(result.data?.channel_id, "C01234567");
    assert.equal(result.data?.message_ts, "1765860123.000200");
  });

  it("parses and validates a valid reject action", () => {
    const body = encodeSlackForm(
      makeBasePayload("trend_radar_reject", {
        story_id: VALID_STORY_ID,
        run_id: VALID_RUN_ID,
        decision: "rejected",
      })
    );
    const result = parseAndValidateSlackFormBody(body, "req-87654321", "2026-12-16T03:05:00.000Z");

    assert.equal(result.valid, true);
    assert.equal(result.data?.action_id, "trend_radar_reject");
    assert.equal(result.data?.decision, "rejected");
  });

  it("rejects invalid JSON inside the payload form field", () => {
    const params = new URLSearchParams();
    params.set("payload", "{not-valid-json");
    const result = parseAndValidateSlackFormBody(params.toString());

    assert.equal(result.valid, false);
    assert.equal(result.errorCode, "invalid_payload_json");
  });

  it("rejects unknown action_id", () => {
    const body = encodeSlackForm(
      makeBasePayload("delete_everything", {
        story_id: VALID_STORY_ID,
        run_id: VALID_RUN_ID,
        decision: "approved",
      })
    );
    const result = parseAndValidateSlackFormBody(body);

    assert.equal(result.valid, false);
    assert.equal(result.errorCode, "unsupported_action_id");
  });

  it("rejects decision mismatched with action_id", () => {
    const body = encodeSlackForm(
      makeBasePayload("trend_radar_approve", {
        story_id: VALID_STORY_ID,
        run_id: VALID_RUN_ID,
        decision: "rejected",
      })
    );
    const result = parseAndValidateSlackFormBody(body);

    assert.equal(result.valid, false);
    assert.equal(result.errorCode, "decision_action_mismatch");
  });

  it("rejects malformed story_id", () => {
    const body = encodeSlackForm(
      makeBasePayload("trend_radar_approve", {
        story_id: "not-a-sha256",
        run_id: VALID_RUN_ID,
        decision: "approved",
      })
    );
    const result = parseAndValidateSlackFormBody(body);

    assert.equal(result.valid, false);
    assert.equal(result.errorCode, "invalid_story_id");
  });

  it("rejects missing payload field", () => {
    const result = parseAndValidateSlackFormBody("other=value");
    assert.equal(result.valid, false);
    assert.equal(result.errorCode, "missing_payload_field");
  });
});
