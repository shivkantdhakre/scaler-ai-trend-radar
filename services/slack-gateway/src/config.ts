export type LogLevel = "debug" | "info" | "warn" | "error";

export interface GatewayConfig {
  port: number;
  slackSigningSecret: string;
  n8nApprovalWebhookUrl: string;
  n8nWebhookSecret?: string;
  n8nWebhookSecretHeader: string;
  forwardTimeoutMs: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  timestampToleranceSeconds: number;
  maxBodyBytes: number;
  logLevel: LogLevel;
}

const HEADER_NAME_REGEX = /^[a-z0-9-]+$/;

function isLocalOrInternalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower === "0.0.0.0" ||
    lower === "n8n" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  );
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
  const isProduction = env.NODE_ENV === "production" || Boolean(env.VERCEL);
  const allowInsecureUrl = env.ALLOW_INSECURE_N8N_URL === "true";

  const slackSigningSecret = env.SLACK_SIGNING_SECRET?.trim() ?? "";
  if (!slackSigningSecret) {
    throw new Error("SLACK_SIGNING_SECRET must be configured");
  }

  const n8nApprovalWebhookUrl = env.N8N_APPROVAL_WEBHOOK_URL?.trim() ?? "";
  if (!n8nApprovalWebhookUrl) {
    throw new Error("N8N_APPROVAL_WEBHOOK_URL must be configured");
  }

  let parsedWebhookUrl: URL;
  try {
    parsedWebhookUrl = new URL(n8nApprovalWebhookUrl);
  } catch {
    throw new Error("N8N_APPROVAL_WEBHOOK_URL must be a valid URL");
  }

  if (parsedWebhookUrl.protocol !== "https:" && parsedWebhookUrl.protocol !== "http:") {
    throw new Error("N8N_APPROVAL_WEBHOOK_URL must use http or https");
  }

  if (isProduction && !allowInsecureUrl) {
    if (parsedWebhookUrl.protocol !== "https:") {
      throw new Error("N8N_APPROVAL_WEBHOOK_URL must use https in production");
    }
    if (isLocalOrInternalHost(parsedWebhookUrl.hostname)) {
      throw new Error("N8N_APPROVAL_WEBHOOK_URL must not target a localhost or internal host in production");
    }
  }

  const rawWebhookSecret = env.GATEWAY_TO_N8N_SECRET?.trim() ?? "";
  if (isProduction && rawWebhookSecret.length < 16) {
    throw new Error("GATEWAY_TO_N8N_SECRET must be configured (at least 16 characters) in production");
  }

  const rawHeader = (env.GATEWAY_TO_N8N_SECRET_HEADER?.trim().toLowerCase() || "x-gateway-secret");
  if (!HEADER_NAME_REGEX.test(rawHeader)) {
    throw new Error("GATEWAY_TO_N8N_SECRET_HEADER must contain only lowercase letters, digits, and hyphens");
  }

  const rawLevel = (env.LOG_LEVEL?.trim().toLowerCase() ?? "info") as LogLevel;
  const logLevel: LogLevel = ["debug", "info", "warn", "error"].includes(rawLevel)
    ? rawLevel
    : "info";

  return {
    port: parsePositiveInt(env.PORT ?? env.SLACK_GATEWAY_PORT, 3001, "PORT"),
    slackSigningSecret,
    n8nApprovalWebhookUrl,
    n8nWebhookSecret: rawWebhookSecret || undefined,
    n8nWebhookSecretHeader: rawHeader,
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
