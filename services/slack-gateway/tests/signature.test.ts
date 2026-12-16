import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeSlackSignature, verifySlackSignature } from "../src/slack-signature.js";

const TEST_SECRET = "test_signing_secret_do_not_use_in_prod";
const SAMPLE_BODY =
  "payload=%7B%22type%22%3A%22block_actions%22%2C%22user%22%3A%7B%22id%22%3A%22U12345%22%7D%7D";

describe("verifySlackSignature", () => {
  it("accepts a valid Slack HMAC-SHA256 signature within the timestamp window", () => {
    const now = 1765860000;
    const timestamp = String(now - 30);
    const sig = computeSlackSignature(TEST_SECRET, timestamp, SAMPLE_BODY);

    const result = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: Buffer.from(SAMPLE_BODY, "utf8"),
      timestampHeader: timestamp,
      signatureHeader: sig,
      nowSeconds: now,
    });

    assert.equal(result.valid, true);
    assert.equal(result.reason, undefined);
  });

  it("rejects an invalid signature generated with the wrong secret or tampered body", () => {
    const now = 1765860000;
    const timestamp = String(now);
    const wrongSig = computeSlackSignature("wrong_secret", timestamp, SAMPLE_BODY);

    const resultWrongSecret = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: Buffer.from(SAMPLE_BODY, "utf8"),
      timestampHeader: timestamp,
      signatureHeader: wrongSig,
      nowSeconds: now,
    });
    assert.equal(resultWrongSecret.valid, false);
    assert.equal(resultWrongSecret.reason, "signature_mismatch");

    const validSig = computeSlackSignature(TEST_SECRET, timestamp, SAMPLE_BODY);
    const resultTampered = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: Buffer.from(SAMPLE_BODY + "tamper", "utf8"),
      timestampHeader: timestamp,
      signatureHeader: validSig,
      nowSeconds: now,
    });
    assert.equal(resultTampered.valid, false);
    assert.equal(resultTampered.reason, "signature_mismatch");
  });

  it("rejects expired timestamps older than 300 seconds", () => {
    const now = 1765860000;
    const staleTimestamp = String(now - 301);
    const sig = computeSlackSignature(TEST_SECRET, staleTimestamp, SAMPLE_BODY);

    const result = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: SAMPLE_BODY,
      timestampHeader: staleTimestamp,
      signatureHeader: sig,
      nowSeconds: now,
    });

    assert.equal(result.valid, false);
    assert.equal(result.reason, "expired_timestamp");
  });

  it("rejects future timestamps skewed by more than 300 seconds", () => {
    const now = 1765860000;
    const futureTimestamp = String(now + 305);
    const sig = computeSlackSignature(TEST_SECRET, futureTimestamp, SAMPLE_BODY);

    const result = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: SAMPLE_BODY,
      timestampHeader: futureTimestamp,
      signatureHeader: sig,
      nowSeconds: now,
    });

    assert.equal(result.valid, false);
    assert.equal(result.reason, "expired_timestamp");
  });

  it("rejects requests missing signature or timestamp headers", () => {
    const now = 1765860000;
    const sig = computeSlackSignature(TEST_SECRET, now, SAMPLE_BODY);

    const missingTs = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: SAMPLE_BODY,
      timestampHeader: undefined,
      signatureHeader: sig,
      nowSeconds: now,
    });
    assert.equal(missingTs.valid, false);
    assert.equal(missingTs.reason, "missing_headers");

    const missingSig = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: SAMPLE_BODY,
      timestampHeader: String(now),
      signatureHeader: undefined,
      nowSeconds: now,
    });
    assert.equal(missingSig.valid, false);
    assert.equal(missingSig.reason, "missing_headers");
  });

  it("rejects malformed signature format or non-numeric timestamp", () => {
    const now = 1765860000;
    const badTs = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: SAMPLE_BODY,
      timestampHeader: "not-a-number",
      signatureHeader: "v0=" + "a".repeat(64),
      nowSeconds: now,
    });
    assert.equal(badTs.valid, false);
    assert.equal(badTs.reason, "invalid_timestamp");

    const badSigFmt = verifySlackSignature({
      signingSecret: TEST_SECRET,
      rawBody: SAMPLE_BODY,
      timestampHeader: String(now),
      signatureHeader: "v1=short",
      nowSeconds: now,
    });
    assert.equal(badSigFmt.valid, false);
    assert.equal(badSigFmt.reason, "invalid_signature_format");
  });
});
