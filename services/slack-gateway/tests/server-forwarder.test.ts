import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { loadConfig, type GatewayConfig } from "../src/config.js";
import { StructuredLogger } from "../src/logger.js";
import { forwardToN8n, type ForwardResult } from "../src/n8n-forwarder.js";
import type { ValidatedSlackAction } from "../src/payload-validator.js";
import { createGatewayServer } from "../src/server.js";
import { computeSlackSignature } from "../src/slack-signature.js";

const TEST_SECRET = "gateway_integration_test_secret";
const VALID_STORY_ID = "b".repeat(64);
const VALID_RUN_ID = "run_20261216_083000_cd34";

function makeConfig(overrides: Partial<GatewayConfig> = {}): GatewayConfig {
  return {
    port: 0,
    slackSigningSecret: TEST_SECRET,
    n8nApprovalWebhookUrl: "https://example.app.n8n.cloud/webhook/slack-approval",
    n8nWebhookSecret: "test_gateway_secret_value_123456",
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

function buildSignedBody(actionId: "trend_radar_approve" | "trend_radar_reject", decision: "approved" | "rejected") {
  const payload = {
    type: "block_actions",
    user: { id: "U99887766", username: "reviewer", name: "Reviewer" },
    channel: { id: "C99887766" },
    message: { ts: "1765860999.000100" },
    actions: [
      {
        action_id: actionId,
        action_ts: "1765861000.000100",
        value: JSON.stringify({
          story_id: VALID_STORY_ID,
          run_id: VALID_RUN_ID,
          decision,
        }),
      },
    ],
  };
  const params = new URLSearchParams();
  params.set("payload", JSON.stringify(payload));
  return params.toString();
}

describe("gateway HTTP server and n8n forwarder", () => {
  it("GET /health returns 200 ok", async () => {
    const { server } = createGatewayServer({ config: makeConfig(), logger: new StructuredLogger("error") });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    try {
      const resp = await fetch(`http://127.0.0.1:${port}/health`);
      assert.equal(resp.status, 200);
      const body = (await resp.json()) as { status: string; service: string };
      assert.equal(body.status, "ok");
      assert.equal(body.service, "slack-gateway");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("POST /slack/actions rejects invalid signatures with 401 and does not forward", async () => {
    let forwardedCount = 0;
    const { server } = createGatewayServer({
      config: makeConfig(),
      logger: new StructuredLogger("error"),
      nowSeconds: () => 1765861000,
      fetchImpl: async () => {
        forwardedCount += 1;
        return new Response("{}", { status: 200 });
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    try {
      const rawBody = buildSignedBody("trend_radar_approve", "approved");
      const badSig = computeSlackSignature("wrong-secret", 1765861000, rawBody);
      const resp = await fetch(`http://127.0.0.1:${port}/slack/actions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Slack-Request-Timestamp": "1765861000",
          "X-Slack-Signature": badSig,
        },
        body: rawBody,
      });
      assert.equal(resp.status, 401);
      assert.equal(forwardedCount, 0);
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("POST /slack/actions returns 400 on unknown action_id even with valid signature", async () => {
    let forwardedCount = 0;
    const now = 1765861000;
    const { server } = createGatewayServer({
      config: makeConfig(),
      logger: new StructuredLogger("error"),
      nowSeconds: () => now,
      fetchImpl: async () => {
        forwardedCount += 1;
        return new Response("{}", { status: 200 });
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    try {
      const params = new URLSearchParams();
      params.set(
        "payload",
        JSON.stringify({
          type: "block_actions",
          user: { id: "U123" },
          channel: { id: "C123" },
          message: { ts: "1765860000.000100" },
          actions: [{ action_id: "unknown_btn", value: "{}" }],
        })
      );
      const rawBody = params.toString();
      const sig = computeSlackSignature(TEST_SECRET, now, rawBody);

      const resp = await fetch(`http://127.0.0.1:${port}/slack/actions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Slack-Request-Timestamp": String(now),
          "X-Slack-Signature": sig,
        },
        body: rawBody,
      });
      assert.equal(resp.status, 400);
      assert.equal(forwardedCount, 0);
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("POST /slack/actions acknowledges immediately with 200 and forwards asynchronously", async () => {
    const now = 1765861000;
    let resolveForward!: (val: { result: ForwardResult; payload: ValidatedSlackAction }) => void;
    const forwardDone = new Promise<{ result: ForwardResult; payload: ValidatedSlackAction }>((r) => {
      resolveForward = r;
    });

    const { server, pendingForwards } = createGatewayServer({
      config: makeConfig(),
      logger: new StructuredLogger("error"),
      nowSeconds: () => now,
      fetchImpl: async (_url, init) => {
        const forwarded = JSON.parse(String(init?.body)) as ValidatedSlackAction;
        assert.equal(forwarded.action_id, "trend_radar_reject");
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      onForwardResult: (result, payload) => {
        resolveForward({ result, payload });
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    try {
      const rawBody = buildSignedBody("trend_radar_reject", "rejected");
      const sig = computeSlackSignature(TEST_SECRET, now, rawBody);
      const resp = await fetch(`http://127.0.0.1:${port}/slack/actions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Slack-Request-Timestamp": String(now),
          "X-Slack-Signature": sig,
        },
        body: rawBody,
      });

      assert.equal(resp.status, 200);
      const outcome = await forwardDone;
      await Promise.allSettled(Array.from(pendingForwards));

      assert.equal(outcome.result.ok, true);
      assert.equal(outcome.result.attempts, 1);
      assert.equal(outcome.payload.action_id, "trend_radar_reject");
      assert.equal(outcome.payload.decision, "rejected");
      assert.equal(outcome.payload.story_id, VALID_STORY_ID);
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("retries bounded number of times on 503/network failure and stops after maxRetries", async () => {
    const sampleAction: ValidatedSlackAction = {
      request_id: "req_retry_test_001",
      action_id: "trend_radar_approve",
      decision: "approved",
      story_id: VALID_STORY_ID,
      run_id: VALID_RUN_ID,
      reviewer: { id: "U01", username: "test", name: "Test" },
      channel_id: "C01",
      message_ts: "1765860000.000100",
      action_ts: "1765860001.000100",
      received_at: "2026-12-16T03:00:00.000Z",
    };

    let callCount = 0;
    const recoveringResult = await forwardToN8n(sampleAction, {
      webhookUrl: "http://n8n:5678/webhook/slack-approval",
      timeoutMs: 200,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        callCount += 1;
        if (callCount < 3) {
          return new Response("busy", { status: 503 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    assert.equal(recoveringResult.ok, true);
    assert.equal(recoveringResult.attempts, 3);

    let permanentFailCount = 0;
    const failedResult = await forwardToN8n(sampleAction, {
      webhookUrl: "http://n8n:5678/webhook/slack-approval",
      timeoutMs: 200,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        permanentFailCount += 1;
        throw new Error("ECONNREFUSED");
      },
    });
    assert.equal(failedResult.ok, false);
    assert.equal(failedResult.attempts, 3);
    assert.equal(failedResult.errorCategory, "network_error");
    assert.equal(permanentFailCount, 3);
  });

  it("does not retry 400 client errors from n8n", async () => {
    const sampleAction: ValidatedSlackAction = {
      request_id: "req_no_retry_400",
      action_id: "trend_radar_approve",
      decision: "approved",
      story_id: VALID_STORY_ID,
      run_id: VALID_RUN_ID,
      reviewer: { id: "U01", username: null, name: null },
      channel_id: "C01",
      message_ts: "1765860000.000100",
      action_ts: null,
      received_at: "2026-12-16T03:00:00.000Z",
    };

    let attempts = 0;
    const result = await forwardToN8n(sampleAction, {
      webhookUrl: "http://n8n:5678/webhook/slack-approval",
      timeoutMs: 200,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      sleepImpl: async () => {},
      fetchImpl: async () => {
        attempts += 1;
        return new Response("bad payload", { status: 400 });
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.attempts, 1);
    assert.equal(result.errorCategory, "upstream_4xx");
    assert.equal(attempts, 1);
  });

  it("rejects non-numeric or zero timeout values in loadConfig", () => {
    assert.throws(
      () =>
        loadConfig({
          SLACK_SIGNING_SECRET: "sec",
          N8N_APPROVAL_WEBHOOK_URL: "https://example.app.n8n.cloud/webhook/slack-approval",
          PORT: "3001abc",
        }),
      /Invalid integer/
    );
    assert.throws(
      () =>
        loadConfig({
          SLACK_SIGNING_SECRET: "sec",
          N8N_APPROVAL_WEBHOOK_URL: "https://example.app.n8n.cloud/webhook/slack-approval",
          GATEWAY_FORWARD_TIMEOUT_MS: "0",
        }),
      /Invalid integer/
    );
  });

  it("enforces HTTPS, non-local target, and gateway secret in production loadConfig", () => {
    assert.throws(() => loadConfig({ SLACK_SIGNING_SECRET: "sec" }), /N8N_APPROVAL_WEBHOOK_URL must be configured/);
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          SLACK_SIGNING_SECRET: "sec",
          N8N_APPROVAL_WEBHOOK_URL: "http://example.app.n8n.cloud/webhook/slack-approval",
          GATEWAY_TO_N8N_SECRET: "s".repeat(24),
        }),
      /must use https/
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          SLACK_SIGNING_SECRET: "sec",
          N8N_APPROVAL_WEBHOOK_URL: "https://localhost:5678/webhook/slack-approval",
          GATEWAY_TO_N8N_SECRET: "s".repeat(24),
        }),
      /localhost or internal/
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          SLACK_SIGNING_SECRET: "sec",
          N8N_APPROVAL_WEBHOOK_URL: "https://n8n/webhook/slack-approval",
          GATEWAY_TO_N8N_SECRET: "s".repeat(24),
        }),
      /localhost or internal/
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          SLACK_SIGNING_SECRET: "sec",
          N8N_APPROVAL_WEBHOOK_URL: "https://example.app.n8n.cloud/webhook/slack-approval",
        }),
      /GATEWAY_TO_N8N_SECRET/
    );
    const validProd = loadConfig({
      NODE_ENV: "production",
      SLACK_SIGNING_SECRET: "sec",
      N8N_APPROVAL_WEBHOOK_URL: "https://example.app.n8n.cloud/webhook/slack-approval",
      GATEWAY_TO_N8N_SECRET: "g".repeat(32),
    });
    assert.equal(validProd.n8nWebhookSecretHeader, "x-gateway-secret");
    assert.equal(validProd.n8nWebhookSecret?.length, 32);
  });

  it("forwards custom gateway auth header and does not retry 401 or 422", async () => {
    const sampleAction: ValidatedSlackAction = {
      request_id: "req_auth_hdr_001",
      action_id: "trend_radar_approve",
      decision: "approved",
      story_id: VALID_STORY_ID,
      run_id: VALID_RUN_ID,
      reviewer: { id: "U01", username: null, name: null },
      channel_id: "C01",
      message_ts: "1765860000.000100",
      action_ts: null,
      received_at: "2026-12-22T03:00:00.000Z",
    };

    let receivedHeader: string | undefined;
    const okResult = await forwardToN8n(sampleAction, {
      webhookUrl: "https://example.app.n8n.cloud/webhook/slack-approval",
      webhookSecret: "test-shared-secret-value-1234",
      webhookSecretHeader: "x-gateway-secret",
      timeoutMs: 200,
      maxRetries: 2,
      retryBaseDelayMs: 1,
      sleepImpl: async () => {},
      fetchImpl: async (_url, init) => {
        const hdrs = init?.headers as Record<string, string>;
        receivedHeader = hdrs["x-gateway-secret"];
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    assert.equal(okResult.ok, true);
    assert.equal(receivedHeader, "test-shared-secret-value-1234");

    for (const status of [401, 422]) {
      let attempts = 0;
      const errResult = await forwardToN8n(sampleAction, {
        webhookUrl: "https://example.app.n8n.cloud/webhook/slack-approval",
        webhookSecret: "test-shared-secret-value-1234",
        timeoutMs: 200,
        maxRetries: 2,
        retryBaseDelayMs: 1,
        sleepImpl: async () => {},
        fetchImpl: async () => {
          attempts += 1;
          return new Response("err", { status });
        },
      });
      assert.equal(errResult.ok, false);
      assert.equal(attempts, 1);
      assert.equal(errResult.errorCategory, "upstream_4xx");
    }
  });

  it("supports /api/health and /api/slack/actions aliases and registers scheduleBackground", async () => {
    const now = 1765861000;
    const scheduled: Promise<unknown>[] = [];
    const { server, pendingForwards } = createGatewayServer({
      config: makeConfig(),
      logger: new StructuredLogger("error"),
      nowSeconds: () => now,
      scheduleBackground: (promise) => {
        scheduled.push(promise);
      },
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    try {
      const healthResp = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(healthResp.status, 200);
      const healthJson = (await healthResp.json()) as { webhook_auth_configured: boolean };
      assert.equal(healthJson.webhook_auth_configured, true);

      const rawBody = buildSignedBody("trend_radar_approve", "approved");
      const sig = computeSlackSignature(TEST_SECRET, now, rawBody);
      const actionResp = await fetch(`http://127.0.0.1:${port}/api/slack/actions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Slack-Request-Timestamp": String(now),
          "X-Slack-Signature": sig,
        },
        body: rawBody,
      });
      assert.equal(actionResp.status, 200);
      assert.equal(scheduled.length, 1);
      await Promise.allSettled(scheduled);
      await Promise.allSettled(Array.from(pendingForwards));
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});
