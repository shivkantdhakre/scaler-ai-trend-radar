export type LogLevel = "debug" | "info" | "warn" | "error";

export interface GatewayConfig {
  port: number;
  slackSigningSecret: string;
  n8nApprovalWebhookUrl: string;
  forwardTimeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  timestampToleranceSeconds: number;
  maxBodyBytes: number;
  logLevel: LogLevel;
}

function parsePositiveInt(value: string | undefined, fallback: number, name: string, minValue: number = 0): number {
  if (value === undefined || value.trim() === "") {
    return fallback;
  }
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid integer configuration for ${name}`);
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < minValue) {
    throw new Error(`Invalid integer configuration for ${name}`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): GatewayConfig {
  const slackSigningSecret = env.SLACK_SIGNING_SECRET?.trim() ?? "";
  if (!slackSigningSecret) {
    throw new Error("SLACK_SIGNING_SECRET must be configured");
  }

  const n8nApprovalWebhookUrl =
    env.N8N_APPROVAL_WEBHOOK_URL?.trim() || "http://n8n:5678/webhook/slack-approval";
  try {
    new URL(n8nApprovalWebhookUrl);
  } catch {
    throw new Error("N8N_APPROVAL_WEBHOOK_URL must be a valid URL");
  }

  const rawLevel = (env.LOG_LEVEL?.trim().toLowerCase() ?? "info") as LogLevel;
  const logLevel: LogLevel = ["debug", "info", "warn", "error"].includes(rawLevel)
    ? rawLevel
    : "info";

  return {
    port: parsePositiveInt(env.PORT ?? env.SLACK_GATEWAY_PORT, 3001, "PORT"),
    slackSigningSecret,
    n8nApprovalWebhookUrl,
    forwardTimeoutMs: parsePositiveInt(env.GATEWAY_FORWARD_TIMEOUT_MS, 15000, "GATEWAY_FORWARD_TIMEOUT_MS", 1),
    maxRetries: parsePositiveInt(env.GATEWAY_MAX_RETRIES, 2, "GATEWAY_MAX_RETRIES", 0),
    retryBaseDelayMs: parsePositiveInt(env.GATEWAY_RETRY_BASE_DELAY_MS, 300, "GATEWAY_RETRY_BASE_DELAY_MS", 0),
    timestampToleranceSeconds: parsePositiveInt(
      env.SLACK_TIMESTAMP_TOLERANCE_SECONDS,
      300,
      "SLACK_TIMESTAMP_TOLERANCE_SECONDS",
      1
    ),
    maxBodyBytes: parsePositiveInt(env.MAX_BODY_BYTES, 262144, "MAX_BODY_BYTES", 1),
    logLevel,
  };
}
