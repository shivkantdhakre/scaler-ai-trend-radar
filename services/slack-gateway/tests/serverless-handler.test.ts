import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { handleHealthEnvCheck, handleSlackActionRequest } from "../src/actions-handler.js";
import type { GatewayConfig } from "../src/config.js";
import { StructuredLogger } from "../src/logger.js";
import type { ValidatedSlackAction } from "../src/payload-validator.js";
import { computeSlackSignature } from "../src/slack-signature.js";

const TEST_SECRET = "serverless_test_signing_secret";
const TEST_GATEWAY_SECRET = "serverless_gateway_auth_secret_012345";
const VALID_STORY_ID = "c".repeat(64);
const VALID_RUN_ID = "run_20261222_083000_ef56";

function makeConfig(overrides: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    port: 3001,
    slackSigningSecret: TEST_SECRET,
    n8nApprovalWebhookUrl: "https://example.app.n8n.cloud/webhook/slack-approval",
    n8nWebhookSecret: TEST_GATEWAY_SECRET,
    n8nWebhookSecretHeader: "x-gateway-secret",
    forwardTimeoutMs: 500,
    maxRetries: 2,
    retryBaseDelayMs: 1,
    timestampToleranceSeconds: 300,
    maxBodyBytes: 65536,
    logLevel: "error",
    ...overrides,
  };
}

function buildFormBody(): string {
  const payload = {
    type: "block_actions",
    user: { id: "U11223344", username: "editor", name: "Editor" },
    channel: { id: "C11223344" },
    message: { ts: "1766360000.000200" },
    actions: [
      {
        action_id: "trend_radar_approve",
        action_ts: "1766360001.000200",
        value: JSON.stringify({
          story_id: VALID_STORY_ID,
          run_id: VALID_RUN_ID,
          decision: "approved",
        }),
      },
    ],
  };
  const params = new URLSearchParams();
  params.set("payload", JSON.stringify(payload));
  return params.toString();
}

describe("Vercel serverless Slack gateway handler", () => {
  it("reports 503 misconfigured when required env vars are missing and 200 ok when present", async () => {
    const bad = handleHealthEnvCheck({});
    assert.equal(bad.status, 503);
    const badJson = (await bad.json()) as { status: string; webhook_auth_configured: boolean };
    assert.equal(badJson.status, "misconfigured");
    assert.equal(badJson.webhook_auth_configured, false);

    const good = handleHealthEnvCheck({
      SLACK_SIGNING_SECRET: "x",
      N8N_APPROVAL_WEBHOOK_URL: "https://example.app.n8n.cloud/webhook/slack-approval",
      GATEWAY_TO_N8N_SECRET: "g".repeat(24),
    });
    assert.equal(good.status, 200);
    const goodText = await good.text();
    assert.equal(goodText.includes("g".repeat(24)), false);
  });

  it("rejects non-POST methods with 405", async () => {
    const resp = await handleSlackActionRequest(
      new Request("https://gateway.vercel.app/slack/actions", { method: "GET" }),
      {
        config: makeConfig(),
        scheduleBackground: () => {},
        logger: new StructuredLogger("error"),
      }
    );
    assert.equal(resp.status, 405);
    assert.equal(resp.headers.get("allow"), "POST");
  });

  it("rejects invalid Slack signatures with 401 without scheduling background forwarding", async () => {
    let scheduled = 0;
    const rawBody = buildFormBody();
    const resp = await handleSlackActionRequest(
      new Request("https://gateway.vercel.app/slack/actions", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Slack-Request-Timestamp": "1766360000",
          "X-Slack-Signature": computeSlackSignature("wrong", 1766360000, rawBody),
        },
        body: rawBody,
      }),
      {
        config: makeConfig(),
        nowSeconds: () => 1766360000,
        scheduleBackground: () => {
          scheduled += 1;
        },
        logger: new StructuredLogger("error"),
      }
    );
    assert.equal(resp.status, 401);
    assert.equal(scheduled, 0);
  });

  it("returns 413 for oversized bodies without forwarding", async () => {
    let scheduled = 0;
    const oversized = "payload=" + "a".repeat(200);
    const resp = await handleSlackActionRequest(
      new Request("https://gateway.vercel.app/slack/actions", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: oversized,
      }),
      {
        config: makeConfig({ maxBodyBytes: 64 }),
        scheduleBackground: () => {
          scheduled += 1;
        },
        logger: new StructuredLogger("error"),
      }
    );
    assert.equal(resp.status, 413);
    assert.equal(scheduled, 0);
  });

  it("returns 200 immediately and forwards via scheduleBackground (waitUntil) with x-gateway-secret", async () => {
    const now = 1766360000;
    const rawBody = buildFormBody();
    const sig = computeSlackSignature(TEST_SECRET, now, rawBody);
    const jobs: Promise<unknown>[] = [];
    let capturedHeader: string | undefined;
    let capturedPayload: ValidatedSlackAction | undefined;

    const resp = await handleSlackActionRequest(
      new Request("https://gateway.vercel.app/slack/actions", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Slack-Request-Timestamp": String(now),
          "X-Slack-Signature": sig,
        },
        body: rawBody,
      }),
      {
        config: makeConfig(),
        nowSeconds: () => now,
        scheduleBackground: (promise) => {
          jobs.push(promise);
        },
        fetchImpl: async (_url, init) => {
          const headers = init?.headers as Record<string, string>;
          capturedHeader = headers["x-gateway-secret"];
          capturedPayload = JSON.parse(String(init?.body)) as ValidatedSlackAction;
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
        logger: new StructuredLogger("error"),
      }
    );

    assert.equal(resp.status, 200);
    assert.equal(jobs.length, 1);
    await Promise.all(jobs);

    assert.equal(capturedHeader, TEST_GATEWAY_SECRET);
    assert.equal(capturedPayload?.action_id, "trend_radar_approve");
    assert.equal(capturedPayload?.story_id, VALID_STORY_ID);
    assert.equal(capturedPayload?.run_id, VALID_RUN_ID);
  });
});
