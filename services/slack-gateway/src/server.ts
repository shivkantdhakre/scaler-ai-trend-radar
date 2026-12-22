import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { GatewayConfig } from "./config.js";
import { StructuredLogger } from "./logger.js";
import { forwardToN8n, type ForwardResult } from "./n8n-forwarder.js";
import { parseAndValidateSlackFormBody, type ValidatedSlackAction } from "./payload-validator.js";
import { verifySlackSignature } from "./slack-signature.js";

export interface GatewayServerDependencies {
  config: GatewayConfig;
  logger?: StructuredLogger;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowSeconds?: () => number;
  scheduleBackground?: (promise: Promise<unknown>) => void;
  onForwardResult?: (result: ForwardResult, payload: ValidatedSlackAction) => void;
}

class PayloadTooLargeError extends Error {
  constructor(limitBytes: number) {
    super(`Request body exceeds ${limitBytes} bytes`);
    this.name = "PayloadTooLargeError";
  }
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks);
}

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>, requestId?: string): void {
  const payload = JSON.stringify(body);
  const headers: Record<string, string | number> = {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload, "utf8"),
    "Cache-Control": "no-store",
  };
  if (requestId) {
    headers["X-Request-Id"] = requestId;
  }
  res.writeHead(statusCode, headers);
  res.end(payload);
}

export function createGatewayServer(deps: GatewayServerDependencies): {
  server: Server;
  pendingForwards: Set<Promise<void>>;
} {
  const logger = deps.logger ?? new StructuredLogger(deps.config.logLevel);
  const startedAtMs = Date.now();
  const pendingForwards = new Set<Promise<void>>();

  const server = createServer(async (req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    let requestPath: string;
    try {
      requestPath = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      sendJson(res, 400, { error: "invalid_request", message: "Malformed request URL" });
      return;
    }

    if (requestPath === "/health" || requestPath === "/api/health") {
      if (method !== "GET") {
        sendJson(res, 405, { error: "method_not_allowed", message: "Use GET /health" });
        return;
      }
      sendJson(res, 200, {
        status: "ok",
        service: "slack-gateway",
        uptime_seconds: Math.floor((Date.now() - startedAtMs) / 1000),
        forward_target_configured: Boolean(deps.config.n8nApprovalWebhookUrl),
        webhook_auth_configured: Boolean(deps.config.n8nWebhookSecret),
      });
      return;
    }

    if (requestPath !== "/slack/actions" && requestPath !== "/api/slack/actions") {
      sendJson(res, 404, { error: "not_found", message: "Route not found" });
      return;
    }

    if (method !== "POST") {
      sendJson(res, 405, { error: "method_not_allowed", message: "Use POST /slack/actions" });
      return;
    }

    const requestId = randomUUID();
    let rawBody: Buffer;

    try {
      rawBody = await readRawBody(req, deps.config.maxBodyBytes);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        logger.warn({
          event: "slack_request_rejected",
          request_id: requestId,
          status: 413,
          error_category: "payload_too_large",
        });
        sendJson(res, 413, { error: "payload_too_large", message: "Request body too large" }, requestId);
        return;
      }
      logger.error({
        event: "slack_request_read_error",
        request_id: requestId,
        status: 400,
        error_category: "body_read_error",
      });
      sendJson(res, 400, { error: "invalid_request", message: "Failed to read request body" }, requestId);
      return;
    }

    const sigCheck = verifySlackSignature({
      signingSecret: deps.config.slackSigningSecret,
      rawBody,
      timestampHeader: req.headers["x-slack-request-timestamp"],
      signatureHeader: req.headers["x-slack-signature"],
      nowSeconds: deps.nowSeconds ? deps.nowSeconds() : Math.floor(Date.now() / 1000),
      toleranceSeconds: deps.config.timestampToleranceSeconds,
    });

    if (!sigCheck.valid) {
      logger.warn({
        event: "slack_signature_rejected",
        request_id: requestId,
        status: 401,
        error_category: sigCheck.reason,
      });
      sendJson(
        res,
        401,
        { error: "unauthorized", message: "Slack signature verification failed" },
        requestId
      );
      return;
    }

    const parsed = parseAndValidateSlackFormBody(rawBody, requestId);
    if (!parsed.valid || !parsed.data) {
      logger.warn({
        event: "slack_payload_rejected",
        request_id: requestId,
        status: 400,
        error_category: parsed.errorCode,
        message: parsed.message,
      });
      sendJson(
        res,
        400,
        {
          error: "invalid_payload",
          code: parsed.errorCode,
          message: parsed.message ?? "Malformed Slack action payload",
        },
        requestId
      );
      return;
    }

    const validatedAction = parsed.data;

    logger.info({
      event: "slack_action_accepted",
      request_id: requestId,
      story_id: validatedAction.story_id,
      run_id: validatedAction.run_id,
      action_id: validatedAction.action_id,
      decision: validatedAction.decision,
      status: 200,
    });

    const forwardJob = forwardToN8n(validatedAction, {
      webhookUrl: deps.config.n8nApprovalWebhookUrl,
      webhookSecret: deps.config.n8nWebhookSecret,
      webhookSecretHeader: deps.config.n8nWebhookSecretHeader,
      timeoutMs: deps.config.forwardTimeoutMs,
      maxRetries: deps.config.maxRetries,
      retryBaseDelayMs: deps.config.retryBaseDelayMs,
      fetchImpl: deps.fetchImpl,
      sleepImpl: deps.sleepImpl,
      logger,
    })
      .then((result) => {
        deps.onForwardResult?.(result, validatedAction);
      })
      .catch((error: unknown) => {
        logger.error({
          event: "n8n_forward_unhandled_error",
          request_id: requestId,
          story_id: validatedAction.story_id,
          run_id: validatedAction.run_id,
          action_id: validatedAction.action_id,
          decision: validatedAction.decision,
          error_category: "unhandled_exception",
          message: error instanceof Error ? error.message : "Unhandled forwarding error",
        });
      })
      .finally(() => {
        pendingForwards.delete(forwardJob);
      });

    pendingForwards.add(forwardJob);
    // Register background work (e.g., Vercel waitUntil) before closing the HTTP response.
    deps.scheduleBackground?.(forwardJob);

    // Acknowledge Slack immediately with 200 OK while forwarding proceeds asynchronously.
    res.writeHead(200, {
      "X-Request-Id": requestId,
      "Cache-Control": "no-store",
      "Content-Length": "0",
    });
    res.end();
  });

  return { server, pendingForwards };
}
