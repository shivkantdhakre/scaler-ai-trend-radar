import { createHash } from "node:crypto";
import type { NormalizedStory, RawFeedItem, SourceConfig } from "./types.js";

const TRACKING_QUERY_PARAMS = new Set([
  "ref",
  "ref_src",
  "source",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "igshid",
]);

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  hellip: "...",
};

export interface ParsedDateResult {
  valid: boolean;
  iso: string | null;
  raw: string | null;
  error: string | null;
}

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (lower.startsWith("#")) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_HTML_ENTITIES[lower] ?? match;
  });
}

export function stripHtml(input: unknown, maxChars?: number): string {
  if (typeof input !== "string") {
    return "";
  }
  const withoutScripts = input
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const withSpaces = withoutScripts.replace(/<\/?(?:p|div|br|li|tr|h[1-6]|blockquote)\b[^>]*>/gi, " ");
  const stripped = withSpaces.replace(/<[^>]+>/g, " ");
  const decoded = decodeHtmlEntities(stripped);
  const collapsed = decoded.replace(/\s+/g, " ").trim();

  if (maxChars !== undefined && maxChars > 0 && collapsed.length > maxChars) {
    if (maxChars <= 3) {
      return collapsed.slice(0, maxChars);
    }
    return collapsed.slice(0, maxChars - 3).trimEnd() + "...";
  }
  return collapsed;
}

export function parseDateSafe(rawInput: unknown): ParsedDateResult {
  if (rawInput === null || rawInput === undefined) {
    return { valid: false, iso: null, raw: null, error: "missing_date" };
  }
  const raw = String(rawInput).trim();
  if (!raw) {
    return { valid: false, iso: null, raw: null, error: "missing_date" };
  }

  // Reject purely arbitrary small integers or non-date gibberish
  if (/^\d{1,6}$/.test(raw)) {
    return { valid: false, iso: null, raw, error: "invalid_date_format" };
  }

  const parsedMs = Date.parse(raw);
  if (!Number.isFinite(parsedMs)) {
    return { valid: false, iso: null, raw, error: "unparseable_date" };
  }

  const date = new Date(parsedMs);
  const year = date.getUTCFullYear();
  if (year < 2000 || year > 2100) {
    return { valid: false, iso: null, raw, error: "out_of_range_date" };
  }

  return {
    valid: true,
    iso: date.toISOString(),
    raw,
    error: null,
  };
}

function extractRawUrl(rawItem: RawFeedItem): string | null {
  const candidates = [rawItem.link, rawItem.url, rawItem.id, rawItem.guid];
  let fallback: string | null = null;
  for (const candidate of candidates) {
    let extracted: string | null = null;
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      extracted = candidate.trim();
    } else if (Array.isArray(candidate)) {
      const alternate = candidate.find(
        (entry) =>
          typeof entry === "object" &&
          entry !== null &&
          (entry as Record<string, unknown>).href &&
          ((entry as Record<string, unknown>).rel === undefined ||
            (entry as Record<string, unknown>).rel === "alternate")
      ) as Record<string, unknown> | undefined;
      if (alternate && typeof alternate.href === "string" && alternate.href.trim().length > 0) {
        extracted = alternate.href.trim();
      } else {
        const firstObj = candidate.find(
          (entry) =>
            typeof entry === "object" &&
            entry !== null &&
            typeof (entry as Record<string, unknown>).href === "string"
        ) as Record<string, unknown> | undefined;
        if (firstObj && typeof firstObj.href === "string" && firstObj.href.trim().length > 0) {
          extracted = firstObj.href.trim();
        }
      }
    } else if (typeof candidate === "object" && candidate !== null) {
      const rec = candidate as Record<string, unknown>;
      if (typeof rec.href === "string" && rec.href.trim().length > 0) {
        extracted = rec.href.trim();
      } else if (typeof rec._ === "string" && rec._.trim().length > 0) {
        extracted = rec._.trim();
      }
    }
    if (extracted) {
      if (!fallback) fallback = extracted;
      if (/^https?:\/\//i.test(extracted)) {
        return extracted;
      }
    }
  }
  return fallback;
}

export function canonicalizeUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "http:" && protocol !== "https:") {
    return null;
  }

  parsed.protocol = protocol;
  parsed.hostname = parsed.hostname.toLowerCase();
  parsed.hash = "";

  // Remove default ports
  if (
    (protocol === "http:" && parsed.port === "80") ||
    (protocol === "https:" && parsed.port === "443")
  ) {
    parsed.port = "";
  }

  // Strip tracking parameters deterministically
  const keptParams: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (lowerKey.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lowerKey)) {
      continue;
    }
    keptParams.push([key, value]);
  }
  keptParams.sort(([aKey, aVal], [bKey, bVal]) =>
    aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey)
  );
  parsed.search = "";
  for (const [key, value] of keptParams) {
    parsed.searchParams.append(key, value);
  }

  // Normalize safe trailing slashes on non-root paths
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
  }

  return parsed.toString();
}

export function generateStoryId(canonicalUrl: string): string {
  return createHash("sha256").update(canonicalUrl, "utf8").digest("hex");
}

export function generateTitleKey(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’"`]/g, "")
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const EVENT_MONTHS: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

export function extractExplicitEventDate(text: string): string | null {
  // Only return a date if the supplied text explicitly describes an event/release date.
  // Parse strictly in UTC to avoid local-timezone off-by-one shifts (e.g. Asia/Kolkata).
  const explicitMatch = text.match(
    /\b(?:released|launched|announced|effective|dated|published)\s+(?:on\s+)?(\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},\s+\d{4})\b/i
  );
  if (!explicitMatch?.[1]) {
    return null;
  }
  const token = explicitMatch[1].trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) {
    const parsed = parseDateSafe(`${token}T00:00:00.000Z`);
    return parsed.valid && parsed.iso ? parsed.iso.slice(0, 10) : null;
  }
  const m = token.match(/^([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})$/);
  if (!m) return null;
  const monthIdx = EVENT_MONTHS[m[1].toLowerCase()];
  const day = Number.parseInt(m[2], 10);
  const year = Number.parseInt(m[3], 10);
  if (monthIdx === undefined || year < 2000 || year > 2100 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, monthIdx, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== monthIdx || dt.getUTCDate() !== day) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

function extractTextField(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "object" && value !== null) {
    const rec = value as Record<string, unknown>;
    if (typeof rec._ === "string") return rec._;
    if (typeof rec.value === "string") return rec.value;
  }
  return "";
}

function extractAuthor(rawItem: RawFeedItem): string | null {
  const candidates = [rawItem.creator, rawItem["dc:creator"], rawItem.author];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return stripHtml(candidate, 120);
    }
    if (typeof candidate === "object" && candidate !== null) {
      const rec = candidate as Record<string, unknown>;
      if (typeof rec.name === "string" && rec.name.trim().length > 0) {
        return stripHtml(rec.name, 120);
      }
    }
  }
  return null;
}

export function normalizeFeedItem(
  rawItem: RawFeedItem,
  source: Pick<SourceConfig, "id" | "name" | "type" | "priority">,
  collectedAtIso: string,
  summaryMaxChars: number = 800
): NormalizedStory {
  const rawTitle = extractTextField(rawItem.title);
  const title = stripHtml(rawTitle, 300);
  const titleKey = generateTitleKey(title);

  const rawUrl = extractRawUrl(rawItem) ?? "";
  const canonicalUrl = canonicalizeUrl(rawUrl) ?? "";
  const storyId = canonicalUrl
    ? generateStoryId(canonicalUrl)
    : generateStoryId(`invalid:${source.id}:${titleKey || rawUrl}`);

  const rawDateCandidate =
    rawItem.isoDate ??
    rawItem.pubDate ??
    rawItem.published ??
    rawItem.updated ??
    rawItem["dc:date"] ??
    null;
  const dateResult = parseDateSafe(rawDateCandidate);

  const rawSummary =
    extractTextField(rawItem.contentSnippet) ||
    extractTextField(rawItem.summary) ||
    extractTextField(rawItem.description);
  const rawContent =
    extractTextField(rawItem["content:encoded"]) || extractTextField(rawItem.content);

  const summary = stripHtml(rawSummary || rawContent, summaryMaxChars);
  const contentExcerpt = stripHtml(rawContent || rawSummary, summaryMaxChars);
  const eventDate = extractExplicitEventDate(`${title}. ${summary}`);

  return {
    story_id: storyId,
    source_id: source.id,
    source_name: source.name,
    source_type: source.type,
    title,
    title_key: titleKey,
    url: rawUrl,
    canonical_url: canonicalUrl,
    published_at: dateResult.iso,
    published_at_raw: dateResult.raw,
    date_valid: dateResult.valid,
    date_error: dateResult.error,
    event_date: eventDate,
    summary,
    content_excerpt: contentExcerpt,
    author: extractAuthor(rawItem),
    collected_at: collectedAtIso,
    source_priority: source.priority,
    duplicate_sources: [],
    duplicate_count: 0,
  };
}
