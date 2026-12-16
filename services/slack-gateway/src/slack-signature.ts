import { createHmac, timingSafeEqual } from "node:crypto";

export interface SignatureVerificationResult {
  valid: boolean;
  reason?:
    | "missing_headers"
    | "invalid_timestamp"
    | "expired_timestamp"
    | "invalid_signature_format"
    | "signature_mismatch";
}

export interface VerifySlackSignatureInput {
  signingSecret: string;
  rawBody: Buffer | string;
  timestampHeader: string | string[] | undefined;
  signatureHeader: string | string[] | undefined;
  nowSeconds?: number;
  toleranceSeconds?: number;
}

function normalizeHeader(value: string | string[] | undefined): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(value) && value.length === 1 && typeof value[0] === "string") {
    const trimmed = value[0].trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

export function computeSlackSignature(
  signingSecret: string,
  timestamp: string | number,
  rawBody: Buffer | string
): string {
  const bodyBuffer = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
  const prefix = Buffer.from(`v0:${String(timestamp)}:`, "utf8");
  const hmac = createHmac("sha256", signingSecret);
  hmac.update(prefix);
  hmac.update(bodyBuffer);
  return `v0=${hmac.digest("hex")}`;
}

export function verifySlackSignature(input: VerifySlackSignatureInput): SignatureVerificationResult {
  const timestampStr = normalizeHeader(input.timestampHeader);
  const signatureStr = normalizeHeader(input.signatureHeader);

  if (!timestampStr || !signatureStr) {
    return { valid: false, reason: "missing_headers" };
  }

  if (!/^\d+$/.test(timestampStr)) {
    return { valid: false, reason: "invalid_timestamp" };
  }

  const parsedTimestamp = Number.parseInt(timestampStr, 10);
  if (!Number.isSafeInteger(parsedTimestamp) || parsedTimestamp <= 0) {
    return { valid: false, reason: "invalid_timestamp" };
  }

  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const toleranceSeconds = input.toleranceSeconds ?? 300;
  if (Math.abs(nowSeconds - parsedTimestamp) > toleranceSeconds) {
    return { valid: false, reason: "expired_timestamp" };
  }

  if (!/^v0=[a-f0-9]{64}$/i.test(signatureStr)) {
    return { valid: false, reason: "invalid_signature_format" };
  }

  const expectedSignature = computeSlackSignature(input.signingSecret, timestampStr, input.rawBody);
  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  const receivedBuf = Buffer.from(signatureStr.toLowerCase(), "utf8");

  if (expectedBuf.length !== receivedBuf.length) {
    return { valid: false, reason: "signature_mismatch" };
  }

  if (!timingSafeEqual(expectedBuf, receivedBuf)) {
    return { valid: false, reason: "signature_mismatch" };
  }

  return { valid: true };
}
