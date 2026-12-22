import type { StructuredLogger } from "./logger.js";
import type { ValidatedSlackAction } from "./payload-validator.js";

export interface ForwardOptions {
  webhookUrl: string;
  webhookSecret?: string;
  webhookSecretHeader?: string;
  timeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: StructuredLogger;
}

export interface ForwardResult {
  ok: boolean;
  attempts: number;
  statusCode?: number;
  errorCategory?: "network_error" | "timeout" | "upstream_5xx" | "upstream_4xx" | "rate_limited";
  errorMessage?: string;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetryStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export async function forwardToN8n(
  payload: ValidatedSlackAction,
  options: ForwardOptions
): Promise<ForwardResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const sleepFn = options.sleepImpl ?? defaultSleep;
  const maxAttempts = Math.max(1, options.maxRetries + 1);

  let lastStatusCode: number | undefined;
  let lastErrorCategory: ForwardResult["errorCategory"];
  let lastErrorMessage = "Unknown forwarding failure";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const retryCount = attempt - 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Request-Id": payload.request_id,
      };
      if (options.webhookSecret) {
        headers[options.webhookSecretHeader ?? "x-gateway-secret"] = options.webhookSecret;
      }

      const response = await fetchFn(options.webhookUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);
      lastStatusCode = response.status;
      await response.body?.cancel().catch(() => {});

      if (response.ok) {
        options.logger?.info({
          event: "n8n_forward_succeeded",
          request_id: payload.request_id,
          story_id: payload.story_id,
          run_id: payload.run_id,
          action_id: payload.action_id,
          decision: payload.decision,
          status: response.status,
          retry_count: retryCount,
        });
        return {
          ok: true,
          attempts: attempt,
          statusCode: response.status,
        };
      }

      if (response.status === 429) {
        lastErrorCategory = "rate_limited";
      } else if (response.status >= 500) {
        lastErrorCategory = "upstream_5xx";
      } else {
        lastErrorCategory = "upstream_4xx";
      }
      lastErrorMessage = `n8n webhook returned HTTP ${response.status}`;

      if (!shouldRetryStatus(response.status) || attempt === maxAttempts) {
        options.logger?.error({
          event: "n8n_forward_failed",
          request_id: payload.request_id,
          story_id: payload.story_id,
          run_id: payload.run_id,
          action_id: payload.action_id,
          decision: payload.decision,
          status: response.status,
          retry_count: retryCount,
          error_category: lastErrorCategory,
          message: lastErrorMessage,
        });
        return {
          ok: false,
          attempts: attempt,
          statusCode: response.status,
          errorCategory: lastErrorCategory,
          errorMessage: lastErrorMessage,
        };
      }

      options.logger?.warn({
        event: "n8n_forward_retrying",
        request_id: payload.request_id,
        story_id: payload.story_id,
        run_id: payload.run_id,
        action_id: payload.action_id,
        decision: payload.decision,
        status: response.status,
        retry_count: retryCount,
        error_category: lastErrorCategory,
      });
    } catch (error) {
      clearTimeout(timer);
      const isTimeout = error instanceof Error && error.name === "AbortError";
      lastErrorCategory = isTimeout ? "timeout" : "network_error";
      lastErrorMessage = isTimeout
        ? `Forwarding timed out after ${options.timeoutMs}ms`
        : error instanceof Error
          ? error.message
          : "Network request failed";

      if (attempt === maxAttempts) {
        options.logger?.error({
          event: "n8n_forward_failed",
          request_id: payload.request_id,
          story_id: payload.story_id,
          run_id: payload.run_id,
          action_id: payload.action_id,
          decision: payload.decision,
          retry_count: retryCount,
          error_category: lastErrorCategory,
          message: lastErrorMessage,
        });
        return {
          ok: false,
          attempts: attempt,
          statusCode: lastStatusCode,
          errorCategory: lastErrorCategory,
          errorMessage: lastErrorMessage,
        };
      }

      options.logger?.warn({
        event: "n8n_forward_retrying",
        request_id: payload.request_id,
        story_id: payload.story_id,
        run_id: payload.run_id,
        action_id: payload.action_id,
        decision: payload.decision,
        retry_count: retryCount,
        error_category: lastErrorCategory,
      });
    }

    const delayMs = options.retryBaseDelayMs * Math.pow(2, retryCount);
    if (delayMs > 0) {
      await sleepFn(delayMs);
    }
  }

  return {
    ok: false,
    attempts: maxAttempts,
    statusCode: lastStatusCode,
    errorCategory: lastErrorCategory ?? "network_error",
    errorMessage: lastErrorMessage,
  };
}
