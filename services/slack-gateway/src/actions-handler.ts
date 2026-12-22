import { randomUUID } from "node:crypto";
import type { GatewayConfig } from "./config.js";
import { StructuredLogger } from "./logger.js";
import { forwardToN8n, type ForwardResult } from "./n8n-forwarder.js";
import { parseAndValidateSlackFormBody, type ValidatedSlackAction } from "./payload-validator.js";
import { verifySlackSignature } from "./slack-signature.js";

export interface ServerlessHandlerDependencies {
  config: GatewayConfig;
  scheduleBackground: (promise: Promise<unknown>) => void;
  logger?: StructuredLogger;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  nowSeconds?: () => number;
  onForwardResult?: (result: ForwardResult, payload: ValidatedSlackAction) => void;
}

class PayloadTooLargeError extends Error {
  constructor(limitBytes: number) {
    super(`Request body exceeds ${limitBytes} bytes`);
    this.name = "PayloadTooLargeError";
  }
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  requestId?: string,
  extraHeaders?: Record<string, string>
): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...extraHeaders,
  };
  if (requestId) {
    headers["X-Request-Id"] = requestId;
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function readRawBodyBytes(request: Request, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader && /^\d+$/.test(contentLengthHeader.trim())) {
    const declaredLength = Number.parseInt(contentLengthHeader.trim(), 10);
    if (declaredLength > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
  }

  if (!request.body) {
    return Buffer.alloc(0);
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks);
}

export function handleHealthEnvCheck(env: NodeJS.ProcessEnv = process.env): Response {
  const signingSecretConfigured = Boolean(env.SLACK_SIGNING_SECRET?.trim());
  const webhookUrlConfigured = Boolean(env.N8N_APPROVAL_WEBHOOK_URL?.trim());
  const webhookAuthConfigured = Boolean((env.GATEWAY_TO_N8N_SECRET?.trim() ?? "").length >= 16);

  if (!signingSecretConfigured || !webhookUrlConfigured || !webhookAuthConfigured) {
    return jsonResponse(503, {
      status: "misconfigured",
      service: "slack-gateway",
      runtime: "vercel-serverless",
      signing_secret_configured: signingSecretConfigured,
      forward_target_configured: webhookUrlConfigured,
      webhook_auth_configured: webhookAuthConfigured,
    });
  }

  return jsonResponse(200, {
    status: "ok",
    service: "slack-gateway",
    runtime: "vercel-serverless",
    signing_secret_configured: true,
    forward_target_configured: true,
    webhook_auth_configured: true,
  });
}

export async function handleSlackActionRequest(
  request: Request,
  deps: ServerlessHandlerDependencies
): Promise<Response> {
  const logger = deps.logger ?? new StructuredLogger(deps.config.logLevel);
  const method = request.method.toUpperCase();

  if (method !== "POST") {
    return jsonResponse(
      405,
      { error: "method_not_allowed", message: "Use POST /slack/actions" },
      undefined,
      { Allow: "POST" }
    );
  }

  const requestId = randomUUID();
  let rawBody: Buffer;

  try {
    rawBody = await readRawBodyBytes(request, deps.config.maxBodyBytes);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      logger.warn({
        event: "slack_request_rejected",
        request_id: requestId,
        status: 413,
        error_category: "payload_too_large",
      });
      return jsonResponse(
        413,
        { error: "payload_too_large", message: "Request body too large" },
        requestId
      );
    }
    logger.error({
      event: "slack_request_read_error",
      request_id: requestId,
      status: 400,
      error_category: "body_read_error",
    });
    return jsonResponse(
      400,
      { error: "invalid_request", message: "Failed to read request body" },
      requestId
    );
  }

  const sigCheck = verifySlackSignature({
    signingSecret: deps.config.slackSigningSecret,
    rawBody,
    timestampHeader: request.headers.get("x-slack-request-timestamp") ?? undefined,
    signatureHeader: request.headers.get("x-slack-signature") ?? undefined,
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
    return jsonResponse(
      401,
      { error: "unauthorized", message: "Slack signature verification failed" },
      requestId
    );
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
    return jsonResponse(
      400,
      {
        error: "invalid_payload",
        code: parsed.errorCode,
        message: parsed.message ?? "Malformed Slack action payload",
      },
      requestId
    );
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
    });

  // Schedule forwarding via platform waitUntil so it completes reliably after the 200 response.
  deps.scheduleBackground(forwardJob);

  return new Response(null, {
    status: 200,
    headers: {
      "X-Request-Id": requestId,
      "Cache-Control": "no-store",
    },
  });
}
