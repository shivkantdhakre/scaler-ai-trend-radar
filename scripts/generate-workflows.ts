import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CostConfig, EditorialPolicy, ScoringRubric, SourceConfig } from "../lib/types.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

function readJson<T>(relPath: string): T {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, relPath), "utf8")) as T;
}

const sources = readJson<SourceConfig[]>("config/sources.json");
const policy = readJson<EditorialPolicy>("config/editorial-policy.json");
const rubric = readJson<ScoringRubric>("config/scoring-rubric.json");
const costConfig = readJson<CostConfig>("config/cost.json");
const systemPrompt = readFileSync(path.join(REPO_ROOT, "prompts/trend-evaluation-system.md"), "utf8").trim();

const SOURCE_NODE_MAP: Record<string, string> = {
  openai_news: "RSS OpenAI News",
  google_deepmind: "RSS Google DeepMind",
  huggingface_blog: "RSS Hugging Face Blog",
  aws_ml_blog: "RSS AWS ML Blog",
  nvidia_blog: "RSS NVIDIA Blog",
  arxiv_cs_ai: "RSS arXiv cs.AI",
  simon_willison: "RSS Simon Willison",
};

const GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: ["evaluations", "selected_stories", "aggregate_summary"],
  properties: {
    evaluations: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: [
          "story_id",
          "decision",
          "total_score",
          "score_breakdown",
          "topic_category",
          "audience_relevance_reason",
          "technical_significance",
          "selection_reason",
          "rejection_reason",
          "evidence_limitations",
          "published_at",
          "event_date",
        ],
        properties: {
          story_id: { type: "STRING" },
          decision: { type: "STRING", enum: ["selected", "rejected"] },
          total_score: { type: "INTEGER" },
          score_breakdown: {
            type: "OBJECT",
            required: [
              "audience_relevance",
              "practical_technical_usefulness",
              "novelty_significance",
              "source_credibility",
              "freshness",
            ],
            properties: {
              audience_relevance: { type: "INTEGER" },
              practical_technical_usefulness: { type: "INTEGER" },
              novelty_significance: { type: "INTEGER" },
              source_credibility: { type: "INTEGER" },
              freshness: { type: "INTEGER" },
            },
          },
          topic_category: {
            type: "STRING",
            enum: [
              "foundation_models",
              "ai_developer_tools",
              "open_source_ai",
              "ai_engineering",
              "ml_infrastructure",
              "applied_research",
              "ai_security_reliability",
              "funding_or_finance",
              "acquisition_or_corporate",
              "financial_market_news",
              "promotional_event",
              "generic_opinion",
              "off_topic",
              "insufficient_evidence",
            ],
          },
          audience_relevance_reason: { type: "STRING" },
          technical_significance: { type: "STRING" },
          selection_reason: { type: "STRING", nullable: true },
          rejection_reason: { type: "STRING", nullable: true },
          evidence_limitations: { type: "STRING" },
          published_at: { type: "STRING" },
          event_date: { type: "STRING", nullable: true },
        },
      },
    },
    selected_stories: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: [
          "story_id",
          "short_summary",
          "why_scaler_should_post",
          "linkedin_hook",
          "instagram_caption",
          "creative_idea",
          "source_url",
        ],
        properties: {
          story_id: { type: "STRING" },
          short_summary: { type: "STRING" },
          why_scaler_should_post: { type: "STRING" },
          linkedin_hook: { type: "STRING" },
          instagram_caption: { type: "STRING" },
          creative_idea: { type: "STRING" },
          source_url: { type: "STRING" },
        },
      },
    },
    aggregate_summary: {
      type: "OBJECT",
      required: ["total_candidates", "selected_count", "rejected_count"],
      properties: {
        total_candidates: { type: "INTEGER" },
        selected_count: { type: "INTEGER" },
        rejected_count: { type: "INTEGER" },
      },
    },
  },
};

const SHARED_NORMALIZE_JS = `
const cfg = $('Initialize Run Context').first().json;
const runStartedAt = cfg.run_started_at;
const summaryMaxChars = cfg.policy.collection.summary_max_chars || 800;
const perSourceCap = cfg.policy.collection.per_source_item_cap || 20;

// Pure JS SHA-256 fallback in case sandbox restricts require('crypto')
function pureJsSha256(ascii) {
  function rightRotate(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }
  const bytes = unescape(encodeURIComponent(ascii));
  const maxWord = Math.pow(2, 32);
  let result = '';
  const words = [];
  const asciiBitLength = bytes.length * 8;
  const hash = [];
  const k = [];
  let primeCounter = 0;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (Math.pow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  const padded = bytes + '\\x80';
  const padLen = (56 - (padded.length % 64) + 64) % 64;
  const full = padded + '\\x00'.repeat(padLen);
  for (let i = 0; i < full.length; i++) {
    words[i >> 2] |= full.charCodeAt(i) << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const a = hash[0], e = hash[4];
      const temp1 = hash[7] + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) + ((e & hash[5]) ^ (~e & hash[6])) + k[i] + (w[i] = i < 16 ? w[i] : (w[i - 16] + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) | 0);
      const temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash[7] = hash[6]; hash[6] = hash[5]; hash[5] = hash[4];
      hash[4] = (hash[3] + temp1) | 0; hash[3] = hash[2]; hash[2] = hash[1]; hash[1] = hash[0];
      hash[0] = (temp1 + temp2) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

let sha256Hex;
try {
  const cryptoMod = require('crypto');
  sha256Hex = (txt) => cryptoMod.createHash('sha256').update(txt, 'utf8').digest('hex');
} catch {
  sha256Hex = pureJsSha256;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: '...' };
function stripHtml(val, maxLen) {
  if (typeof val !== 'string') return '';
  const cleaned = val
    .replace(/<script\\b[^>]*>[\\s\\S]*?<\\/script>/gi, ' ')
    .replace(/<style\\b[^>]*>[\\s\\S]*?<\\/style>/gi, ' ')
    .replace(/<!--[\\s\\S]*?-->/g, ' ')
    .replace(/<\\/?(?:p|div|br|li|tr|h[1-6]|blockquote)\\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, e) => {
      const l = e.toLowerCase();
      if (l.startsWith('#x')) { const c = parseInt(l.slice(2), 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; }
      if (l.startsWith('#')) { const c = parseInt(l.slice(1), 10); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; }
      return ENTITIES[l] || m;
    })
    .replace(/\\s+/g, ' ')
    .trim();
  if (maxLen && cleaned.length > maxLen) {
    return maxLen <= 3 ? cleaned.slice(0, maxLen) : cleaned.slice(0, maxLen - 3).trimEnd() + '...';
  }
  return cleaned;
}

function parseDateSafe(raw) {
  if (raw === null || raw === undefined) return { valid: false, iso: null, raw: null, error: 'missing_date' };
  const s = String(raw).trim();
  if (!s) return { valid: false, iso: null, raw: null, error: 'missing_date' };
  if (/^\\d{1,6}$/.test(s)) return { valid: false, iso: null, raw: s, error: 'invalid_date_format' };
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return { valid: false, iso: null, raw: s, error: 'unparseable_date' };
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  if (y < 2000 || y > 2100) return { valid: false, iso: null, raw: s, error: 'out_of_range_date' };
  return { valid: true, iso: d.toISOString(), raw: s, error: null };
}

const TRACKING = new Set(['ref', 'ref_src', 'source', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'igshid']);
function canonicalizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  const m = trimmed.match(/^(https?):\\/\\/([^/?#]+)(\\/[^?#]*)?(\\?[^#]*)?(?:#.*)?$/i);
  if (!m) return null;
  const proto = m[1].toLowerCase();
  const authority = m[2];
  const atIdx = authority.lastIndexOf('@');
  const userInfo = atIdx >= 0 ? authority.slice(0, atIdx + 1) : '';
  const hostPort = atIdx >= 0 ? authority.slice(atIdx + 1) : authority;
  let host = hostPort;
  let port = '';
  if (hostPort.startsWith('[')) {
    const closeIdx = hostPort.indexOf(']');
    if (closeIdx < 0) return null;
    host = hostPort.slice(0, closeIdx + 1).toLowerCase();
    const restPort = hostPort.slice(closeIdx + 1);
    if (restPort.startsWith(':')) port = restPort.slice(1);
  } else {
    const colonIdx = hostPort.indexOf(':');
    if (colonIdx >= 0) {
      host = hostPort.slice(0, colonIdx).toLowerCase();
      port = hostPort.slice(colonIdx + 1);
    } else {
      host = hostPort.toLowerCase();
    }
  }
  if (!host) return null;
  if ((proto === 'http' && port === '80') || (proto === 'https' && port === '443')) port = '';
  const portSuffix = port ? ':' + port : '';

  let rawPath = m[3] || '/';
  const rawSegs = rawPath.split('/');
  const resolvedSegs = [];
  for (let i = 0; i < rawSegs.length; i++) {
    const seg = rawSegs[i];
    if (i === 0 && seg === '') { resolvedSegs.push(''); continue; }
    if (seg === '.') {
      if (i === rawSegs.length - 1 && resolvedSegs.length > 1) resolvedSegs.push('');
      continue;
    }
    if (seg === '..') {
      if (resolvedSegs.length > 1) resolvedSegs.pop();
      if (i === rawSegs.length - 1 && resolvedSegs.length > 1) resolvedSegs.push('');
      continue;
    }
    resolvedSegs.push(seg.replace(/[ \\t"<>\\x60^{}|]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')));
  }
  let pathname = resolvedSegs.join('/') || '/';
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.replace(/\\/+$/, '') || '/';
  }

  let queryOut = '';
  if (m[4] && m[4].length > 1) {
    const rawPairs = m[4].slice(1).split('&').filter(Boolean);
    const kept = [];
    for (const pair of rawPairs) {
      const eqIdx = pair.indexOf('=');
      const rawK = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
      const rawV = eqIdx >= 0 ? pair.slice(eqIdx + 1) : '';
      let k = rawK;
      let v = rawV;
      try { k = decodeURIComponent(rawK.replace(/\\+/g, ' ')); } catch {}
      try { v = decodeURIComponent(rawV.replace(/\\+/g, ' ')); } catch {}
      const lk = k.toLowerCase();
      if (lk.startsWith('utm_') || TRACKING.has(lk)) continue;
      kept.push([k, v]);
    }
    if (kept.length > 0) {
      kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
      const enc = (s) => encodeURIComponent(s).replace(/%20/g, '+').replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      queryOut = '?' + kept.map(([k, v]) => enc(k) + '=' + enc(v)).join('&');
    }
  }

  return proto + '://' + userInfo + host + portSuffix + pathname + queryOut;
}

function generateTitleKey(title) {
  return String(title || '').normalize('NFKC').toLowerCase().replace(/['’"\`]/g, '').replace(/[^a-z0-9\\s]+/g, ' ').replace(/\\s+/g, ' ').trim();
}

function extractUrl(item) {
  let fallback = '';
  for (const c of [item.link, item.url, item.id, item.guid]) {
    let val = '';
    if (typeof c === 'string' && c.trim()) val = c.trim();
    else if (Array.isArray(c)) {
      const alt = c.find((e) => e && typeof e === 'object' && e.href && (!e.rel || e.rel === 'alternate')) || c.find((e) => e && typeof e === 'object' && e.href);
      if (alt && typeof alt.href === 'string' && alt.href.trim()) val = alt.href.trim();
    } else if (c && typeof c === 'object') {
      if (typeof c.href === 'string' && c.href.trim()) val = c.href.trim();
      else if (typeof c._ === 'string' && c._.trim()) val = c._.trim();
    }
    if (val) {
      if (!fallback) fallback = val;
      if (/^https?:\\/\\//i.test(val)) return val;
    }
  }
  return fallback;
}

function extractText(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') return v._ || v.value || '';
  return '';
}

const EVENT_MONTHS = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

function extractEventDate(txt) {
  const m = String(txt || '').match(/\\b(?:released|launched|announced|effective|dated|published)\\s+(?:on\\s+)?(\\d{4}-\\d{2}-\\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\s+\\d{1,2},\\s+\\d{4})\\b/i);
  if (!m || !m[1]) return null;
  const tok = m[1].trim();
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(tok)) {
    const p = parseDateSafe(tok + 'T00:00:00.000Z');
    return p.valid && p.iso ? p.iso.slice(0, 10) : null;
  }
  const md = tok.match(/^([A-Za-z]+)\\s+(\\d{1,2}),\\s+(\\d{4})$/);
  if (!md) return null;
  const mi = EVENT_MONTHS[md[1].toLowerCase()];
  const day = parseInt(md[2], 10);
  const yr = parseInt(md[3], 10);
  if (mi === undefined || yr < 2000 || yr > 2100 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(yr, mi, day));
  if (dt.getUTCFullYear() !== yr || dt.getUTCMonth() !== mi || dt.getUTCDate() !== day) return null;
  return dt.toISOString().slice(0, 10);
}

function formatNodeError(err) {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (typeof err === 'object') {
    return err.message || err.description || err.cause?.message || JSON.stringify(err);
  }
  return String(err);
}

const rssOk = [];
const rssFailed = [];
const normalized = [];

for (const src of cfg.sources) {
  if (!src.enabled) continue;
  let rawBranch = [];
  try {
    rawBranch = $(src.node_name).all();
  } catch {
    rawBranch = [];
  }
  const branchItems = rawBranch.map((i) => i.json || {});

  const errWrapper = rawBranch.find((i) => i && (i.error || (i.json && i.json.error)));
  if (errWrapper) {
    const rawErr = (errWrapper.json && errWrapper.json.error) || errWrapper.error;
    rssFailed.push(src.id + ': ' + formatNodeError(rawErr).slice(0, 120));
    continue;
  }

  const realItems = branchItems.filter((r) => r && (r.title || r.link || r.url || r.guid || r.id));
  rssOk.push(realItems.length > 0 ? src.id : src.id + ' (0 items)');

  for (const raw of realItems.slice(0, perSourceCap)) {
    const title = stripHtml(extractText(raw.title), 300);
    const titleKey = generateTitleKey(title);
    const rawUrl = extractUrl(raw);
    const canonicalUrl = canonicalizeUrl(rawUrl) || '';
    const storyId = canonicalUrl ? sha256Hex(canonicalUrl) : sha256Hex('invalid:' + src.id + ':' + (titleKey || rawUrl));
    const dateRes = parseDateSafe(raw.isoDate ?? raw.pubDate ?? raw.published ?? raw.updated ?? raw['dc:date']);
    const rawSummary = extractText(raw.contentSnippet) || extractText(raw.summary) || extractText(raw.description);
    const rawContent = extractText(raw['content:encoded']) || extractText(raw.content);
    const summary = stripHtml(rawSummary || rawContent, summaryMaxChars);
    const contentExcerpt = stripHtml(rawContent || rawSummary, summaryMaxChars);
    const author = stripHtml(extractText(raw.creator || raw['dc:creator'] || (raw.author && raw.author.name) || raw.author), 120) || null;

    normalized.push({
      story_id: storyId,
      source_id: src.id,
      source_name: src.name,
      source_type: src.type,
      title,
      title_key: titleKey,
      url: rawUrl,
      canonical_url: canonicalUrl,
      published_at: dateRes.iso,
      published_at_raw: dateRes.raw,
      date_valid: dateRes.valid,
      date_error: dateRes.error,
      event_date: extractEventDate(title + '. ' + summary),
      summary,
      content_excerpt: contentExcerpt,
      author,
      collected_at: runStartedAt,
      source_priority: src.priority,
      duplicate_sources: [],
      duplicate_count: 0,
    });
  }
}

return [{
  json: {
    candidate_count_raw: normalized.length,
    rss_sources_ok: rssOk,
    rss_sources_failed: rssFailed,
    items: normalized,
  },
}];
`.trim();

const FILTER_JS = `
const cfg = $('Initialize Run Context').first().json;
const norm = $input.first().json;
const policy = cfg.policy;
const rubric = cfg.rubric;
const nowMs = Date.parse(cfg.run_started_at);
const maxHours = policy.collection.freshness_window_hours || 48;

function computeFreshness(iso) {
  const pubMs = Date.parse(iso);
  const rawHours = (nowMs - pubMs) / (1000 * 60 * 60);
  const ageHours = Math.max(0, Math.round(rawHours * 100) / 100);
  if (!Number.isFinite(ageHours) || rawHours > maxHours) {
    return { age_hours: Number.isFinite(ageHours) ? ageHours : maxHours + 1, freshness_points: 0, is_stale: true };
  }
  for (const band of rubric.freshness_bands) {
    const minOk = band.min_hours_inclusive !== undefined ? ageHours >= band.min_hours_inclusive : (band.min_hours_exclusive !== undefined ? ageHours > band.min_hours_exclusive : true);
    const maxOk = band.max_hours_inclusive === null ? true : ageHours <= band.max_hours_inclusive;
    if (minOk && maxOk) return { age_hours: ageHours, freshness_points: band.points, is_stale: !band.eligible };
  }
  return { age_hours: ageHours, freshness_points: 0, is_stale: true };
}

const kept = [];
const dropped = [];
const exceptionTerms = policy.deterministic_exclusion_rules.technical_release_exception_terms || [];

for (const story of (norm.items || [])) {
  if (!story.title || story.title.trim().length < 4 || !story.canonical_url) {
    dropped.push({ story_id: story.story_id, reason: 'missing_title_or_url' });
    continue;
  }
  if (!story.date_valid || !story.published_at) {
    dropped.push({ story_id: story.story_id, reason: story.date_error || 'invalid_date' });
    continue;
  }
  const fresh = computeFreshness(story.published_at);
  if (fresh.is_stale) {
    dropped.push({ story_id: story.story_id, reason: 'stale_story' });
    continue;
  }
  const haystack = (story.title + ' ' + story.summary).toLowerCase();
  const hasTechException = exceptionTerms.some((t) => haystack.includes(t.toLowerCase()));
  let excludedReason = null;
  for (const rule of (policy.deterministic_exclusion_rules.hard_exclude_patterns || [])) {
    if (rule.patterns.some((p) => new RegExp(p, 'i').test(haystack))) {
      if (rule.allow_technical_release_exception && hasTechException) continue;
      excludedReason = 'deterministic_exclusion_' + rule.category;
      break;
    }
  }
  if (excludedReason) {
    dropped.push({ story_id: story.story_id, reason: excludedReason });
    continue;
  }
  kept.push({ ...story, age_hours: fresh.age_hours, freshness_points_hint: fresh.freshness_points });
}

return [{
  json: {
    candidate_count_raw: norm.candidate_count_raw,
    candidate_count_after_filters: kept.length,
    rss_sources_ok: norm.rss_sources_ok,
    rss_sources_failed: norm.rss_sources_failed,
    filtered_out_sample: dropped.slice(0, 20),
    items: kept,
  },
}];
`.trim();

const CURRENT_DEDUP_JS = `
const state = $input.first().json;
function isStronger(cand, existing) {
  if (cand.source_priority !== existing.source_priority) return cand.source_priority < existing.source_priority;
  const cMs = cand.published_at ? Date.parse(cand.published_at) : 0;
  const eMs = existing.published_at ? Date.parse(existing.published_at) : 0;
  if (cMs !== eMs) return cMs > eMs;
  return (cand.summary || '').length > (existing.summary || '').length;
}

const byId = new Map();
let dupes = 0;
for (const raw of (state.items || [])) {
  const s = { ...raw, duplicate_sources: [...(raw.duplicate_sources || [])] };
  const ex = byId.get(s.story_id);
  if (!ex) { byId.set(s.story_id, s); continue; }
  dupes += 1;
  if (isStronger(s, ex)) {
    s.duplicate_sources = Array.from(new Set([...ex.duplicate_sources, ...s.duplicate_sources, ex.source_name])).filter((n) => n !== s.source_name);
    s.duplicate_count = (ex.duplicate_count || 0) + (s.duplicate_count || 0) + 1;
    byId.set(s.story_id, s);
  } else {
    if (s.source_name !== ex.source_name && !ex.duplicate_sources.includes(s.source_name)) ex.duplicate_sources.push(s.source_name);
    ex.duplicate_count = (ex.duplicate_count || 0) + (s.duplicate_count || 0) + 1;
  }
}

const byTitle = new Map();
for (const s of byId.values()) {
  const key = s.title_key || s.story_id;
  const ex = byTitle.get(key);
  if (!ex) { byTitle.set(key, s); continue; }
  dupes += 1;
  if (isStronger(s, ex)) {
    s.duplicate_sources = Array.from(new Set([...ex.duplicate_sources, ...s.duplicate_sources, ex.source_name])).filter((n) => n !== s.source_name);
    s.duplicate_count = (ex.duplicate_count || 0) + (s.duplicate_count || 0) + 1;
    byTitle.set(key, s);
  } else {
    if (s.source_name !== ex.source_name && !ex.duplicate_sources.includes(s.source_name)) ex.duplicate_sources.push(s.source_name);
    ex.duplicate_count = (ex.duplicate_count || 0) + (s.duplicate_count || 0) + 1;
  }
}

return [{
  json: {
    candidate_count_raw: state.candidate_count_raw,
    candidate_count_after_filters: state.candidate_count_after_filters,
    current_run_duplicates_removed: dupes,
    rss_sources_ok: state.rss_sources_ok,
    rss_sources_failed: state.rss_sources_failed,
    items: Array.from(byTitle.values()),
  },
}];
`.trim();

const CROSS_DEDUP_SHORTLIST_JS = `
const cfg = $('Initialize Run Context').first().json;
const dedupState = $('Deduplicate Current Run').first().json;
const recentRows = $input.all().map((i) => i.json).filter((r) => r && (r.story_id || r.title || r.title_key));
const lookbackDays = cfg.policy.collection.dedup_lookback_days || 30;
const cutoffMs = Date.parse(cfg.run_started_at) - lookbackDays * 24 * 60 * 60 * 1000;

const seenIds = new Set();
const seenTitles = new Set();
for (const row of recentRows) {
  const ts = row.created_at || row.published_at;
  if (ts) {
    const ms = Date.parse(ts);
    if (Number.isFinite(ms) && ms < cutoffMs) continue;
  }
  if (row.story_id) seenIds.add(String(row.story_id).trim());
  if (row.title_key) {
    seenTitles.add(String(row.title_key).trim());
  } else if (row.title) {
    const tk = String(row.title).normalize('NFKC').toLowerCase().replace(/['’"\`]/g, '').replace(/[^a-z0-9\\s]+/g, ' ').replace(/\\s+/g, ' ').trim();
    if (tk) seenTitles.add(tk);
  }
}

let crossDupes = 0;
const unique = [];
for (const s of (dedupState.items || [])) {
  if (seenIds.has(s.story_id) || (s.title_key && seenTitles.has(s.title_key))) {
    crossDupes += 1;
    continue;
  }
  unique.push(s);
}

const maxCandidates = cfg.policy.collection.max_candidates_for_ai || 20;
const shortlisted = [...unique]
  .sort((a, b) => {
    if (a.source_priority !== b.source_priority) return a.source_priority - b.source_priority;
    const aMs = a.published_at ? Date.parse(a.published_at) : 0;
    const bMs = b.published_at ? Date.parse(b.published_at) : 0;
    if (aMs !== bMs) return bMs - aMs;
    return a.story_id.localeCompare(b.story_id);
  })
  .slice(0, maxCandidates);

const promptCandidates = shortlisted.map((c) => ({
  story_id: c.story_id,
  source_id: c.source_id,
  source_name: c.source_name,
  source_type: c.source_type,
  source_url: c.canonical_url,
  title: c.title,
  published_at: c.published_at,
  event_date: c.event_date,
  age_hours: c.age_hours,
  freshness_points_hint: c.freshness_points_hint,
  summary: c.summary,
  content_excerpt: c.content_excerpt,
}));

const makeGeminiPayload = (maxOutTokens, useMinimalThinking) => {
  if (shortlisted.length === 0) return null;
  const generationConfig = {
    temperature: cfg.policy.gemini.temperature,
    maxOutputTokens: maxOutTokens,
    responseMimeType: 'application/json',
    responseSchema: cfg.gemini_response_schema,
  };
  if (useMinimalThinking) {
    generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
  }
  return {
    system_instruction: { parts: [{ text: cfg.system_prompt }] },
    contents: [{
      role: 'user',
      parts: [{
        text: 'Evaluate the following ' + promptCandidates.length + ' candidate stories for Scaler AI Trend Radar (run_id=' + cfg.run_id + ', run_started_at=' + cfg.run_started_at + '). Return strict JSON matching the schema.\\n\\n' + JSON.stringify({ candidates: promptCandidates }),
      }],
    }],
    generationConfig,
  };
};

const geminiRequestBody = makeGeminiPayload(cfg.policy.gemini.max_output_tokens, false);
const fallbackGeminiRequestBody = makeGeminiPayload(
  Math.max(cfg.policy.gemini.max_output_tokens || 8192, 16384),
  true
);

return [{
  json: {
    candidate_count_raw: dedupState.candidate_count_raw,
    candidate_count_after_filters: dedupState.candidate_count_after_filters,
    candidate_count_duplicate: (dedupState.current_run_duplicates_removed || 0) + crossDupes,
    candidate_count_ai_evaluated: shortlisted.length,
    rss_sources_ok: dedupState.rss_sources_ok,
    rss_sources_failed: dedupState.rss_sources_failed,
    has_candidates: shortlisted.length > 0,
    shortlisted_candidates: shortlisted,
    gemini_request_body: geminiRequestBody,
    fallback_gemini_request_body: fallbackGeminiRequestBody,
  },
}];
`.trim();

function buildGeminiValidatorJs(isRepairAttempt: boolean): string {
  const modelResolveCode = isRepairAttempt
    ? `const prev = $('Validate Gemini Response').first().json;
const priorIn = prev.input_tokens || 0;
const priorOut = prev.output_tokens || 0;
const resolvedModelId = prev.model_id || cfg.policy.gemini.model_id;
const resolvedModelEndpoint = prev.model_endpoint || cfg.policy.gemini.endpoint;
const usedFallbackModel = Boolean(prev.used_fallback_model);`
    : `const priorIn = 0;
const priorOut = 0;
const fallbacks = Array.isArray(cfg.policy.gemini.fallback_models) ? cfg.policy.gemini.fallback_models : [];
const candidateModels = [
  {
    nodeName: 'Call Fallback Gemini 3.8 Flash',
    model_id: (fallbacks[1] && fallbacks[1].model_id) || 'gemini-3.8-flash',
    endpoint: (fallbacks[1] && fallbacks[1].endpoint) || 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
    isFallback: true,
  },
  {
    nodeName: 'Call Fallback Gemini 3.1 Flash-Lite',
    model_id: (fallbacks[0] && fallbacks[0].model_id) || 'gemini-3.1-flash-lite',
    endpoint: (fallbacks[0] && fallbacks[0].endpoint) || 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
    isFallback: true,
  },
  {
    nodeName: 'Call Gemini 3.5 Flash-Lite',
    model_id: cfg.policy.gemini.model_id,
    endpoint: cfg.policy.gemini.endpoint,
    isFallback: false,
  },
];
let resolved = candidateModels[2];
for (const cm of candidateModels) {
  try {
    const nodeJson = $(cm.nodeName).first().json;
    if (nodeJson && Array.isArray(nodeJson.candidates) && !nodeJson.error) {
      resolved = cm;
      break;
    }
  } catch {}
}
const resolvedModelId = resolved.model_id;
const resolvedModelEndpoint = resolved.endpoint;
const usedFallbackModel = resolved.isFallback;`;

  return `
const cfg = $('Initialize Run Context').first().json;
const shortlist = $('Cross-Run Dedup & Shortlist Top 20').first().json;
const submitted = shortlist.shortlisted_candidates || [];
${modelResolveCode}
const resp = $input.first().json || {};
const usage = resp.usageMetadata || {};
const inTokens = priorIn + (Number(usage.promptTokenCount) || 0);
const outTokens = priorOut + (Number(usage.candidatesTokenCount) || 0);
const parts = Array.isArray(resp.candidates?.[0]?.content?.parts) ? resp.candidates[0].content.parts : [];
const rawText = parts.filter((p) => p && !p.thought && typeof p.text === 'string').map((p) => p.text).join('');

const VALID_TOPICS = new Set([
  'foundation_models', 'ai_developer_tools', 'open_source_ai', 'ai_engineering',
  'ml_infrastructure', 'applied_research', 'ai_security_reliability',
  'funding_or_finance', 'acquisition_or_corporate', 'financial_market_news',
  'promotional_event', 'generic_opinion', 'off_topic', 'insufficient_evidence',
]);
const HARD_EXCLUDED = new Set(['funding_or_finance', 'acquisition_or_corporate', 'financial_market_news', 'promotional_event', 'generic_opinion', 'off_topic', 'insufficient_evidence']);
const rubricMax = Object.fromEntries(cfg.rubric.criteria.map((c) => [c.key, c.max_score]));
const submittedMap = new Map(submitted.map((c) => [c.story_id, c]));
const errors = [];
let parsed = null;

if (typeof rawText !== 'string' || !rawText.trim()) {
  errors.push('empty_model_response');
} else {
  try {
    parsed = JSON.parse(rawText);
  } catch {
    errors.push('invalid_json');
  }
}

if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
  const evals = Array.isArray(parsed.evaluations) ? parsed.evaluations : null;
  const sel = Array.isArray(parsed.selected_stories) ? parsed.selected_stories : null;
  const agg = parsed.aggregate_summary && typeof parsed.aggregate_summary === 'object' ? parsed.aggregate_summary : null;
  if (!evals) errors.push('missing_evaluations');
  if (!sel) errors.push('missing_selected_stories');
  if (!agg) errors.push('missing_aggregate_summary');

  if (evals && sel && agg) {
    if (evals.length !== submitted.length) errors.push('evaluation_count_mismatch:expected=' + submitted.length + ',got=' + evals.length);
    if (sel.length > cfg.policy.selection.max_selected_stories) errors.push('too_many_selected:max=' + cfg.policy.selection.max_selected_stories + ',got=' + sel.length);
    const seen = new Set();
    const evalMap = new Map();
    const scoreAdjustments = [];
    let selCount = 0;
    let rejCount = 0;

    for (let i = 0; i < evals.length; i++) {
      const ev = evals[i];
      if (!ev || typeof ev !== 'object' || !submittedMap.has(ev.story_id) || seen.has(ev.story_id)) {
        errors.push('unknown_or_duplicate_story_id:eval[' + i + ']=' + String(ev && ev.story_id));
        continue;
      }
      seen.add(ev.story_id);
      evalMap.set(ev.story_id, ev);
      const sb = ev.score_breakdown && typeof ev.score_breakdown === 'object' ? ev.score_breakdown : null;
      let sum = 0;
      let allComponentsValid = Boolean(sb);
      if (!sb) {
        errors.push('missing_score_breakdown:eval[' + i + '](' + ev.story_id + ')');
      } else {
        for (const [k, max] of Object.entries(rubricMax)) {
          if (!Number.isInteger(sb[k]) || sb[k] < 0 || sb[k] > max) {
            allComponentsValid = false;
            errors.push('invalid_score_component:eval[' + i + '](' + ev.story_id + ').' + k + '=' + String(sb[k]) + '(expected integer 0..' + max + ')');
          } else {
            sum += sb[k];
          }
        }
      }
      if (allComponentsValid) {
        if (ev.total_score !== sum) {
          scoreAdjustments.push({ story_id: ev.story_id, model_total_score: ev.total_score, recomputed_total_score: sum });
          ev.total_score = sum;
        }
      } else if (!Number.isInteger(ev.total_score) || ev.total_score < 0 || ev.total_score > 100) {
        errors.push('invalid_total_score:eval[' + i + '](' + ev.story_id + ')=' + String(ev.total_score));
      }
      if (typeof ev.topic_category !== 'string' || !VALID_TOPICS.has(ev.topic_category)) errors.push('invalid_topic_category:eval[' + i + '](' + ev.story_id + ')=' + String(ev.topic_category));
      if (typeof ev.audience_relevance_reason !== 'string' || !ev.audience_relevance_reason.trim()) errors.push('missing_audience_relevance_reason:eval[' + i + '](' + ev.story_id + ')');
      if (typeof ev.technical_significance !== 'string' || !ev.technical_significance.trim()) errors.push('missing_technical_significance:eval[' + i + '](' + ev.story_id + ')');
      if (typeof ev.evidence_limitations !== 'string' || !ev.evidence_limitations.trim()) errors.push('missing_evidence_limitations:eval[' + i + '](' + ev.story_id + ')');
      if (typeof ev.published_at !== 'string' || !ev.published_at.trim()) errors.push('missing_published_at:eval[' + i + '](' + ev.story_id + ')');

      if (ev.decision === 'selected') {
        selCount += 1;
        if (ev.total_score < cfg.policy.selection.min_selection_score) errors.push('score_below_threshold:eval[' + i + '](' + ev.story_id + '):recomputed=' + ev.total_score + '<' + cfg.policy.selection.min_selection_score);
        if (HARD_EXCLUDED.has(ev.topic_category)) errors.push('excluded_topic_selected:eval[' + i + '](' + ev.story_id + '):' + ev.topic_category);
        if (!ev.selection_reason || !String(ev.selection_reason).trim()) errors.push('missing_selection_reason:eval[' + i + '](' + ev.story_id + ')');
      } else if (ev.decision === 'rejected') {
        rejCount += 1;
        if (!ev.rejection_reason || !String(ev.rejection_reason).trim()) errors.push('missing_rejection_reason:eval[' + i + '](' + ev.story_id + ')');
      } else {
        errors.push('invalid_decision:eval[' + i + '](' + ev.story_id + ')=' + String(ev.decision));
      }
    }

    for (const c of submitted) {
      if (!seen.has(c.story_id)) errors.push('missing_candidate_evaluation:' + c.story_id);
    }

    const seenSel = new Set();
    for (let j = 0; j < sel.length; j++) {
      const item = sel[j];
      if (!item || !submittedMap.has(item.story_id) || seenSel.has(item.story_id)) {
        errors.push('invalid_selected_story_id:selected[' + j + ']=' + String(item && item.story_id));
        continue;
      }
      seenSel.add(item.story_id);
      const ev = evalMap.get(item.story_id);
      if (!ev || ev.decision !== 'selected') errors.push('selection_decision_mismatch:selected[' + j + '](' + item.story_id + ')');
      const cand = submittedMap.get(item.story_id);
      if (!item.source_url || (item.source_url !== cand.canonical_url && item.source_url !== cand.url)) errors.push('invalid_or_mismatched_source_url:selected[' + j + '](' + item.story_id + '):got=' + String(item.source_url) + ',expected=' + cand.canonical_url);
      for (const f of ['short_summary', 'why_scaler_should_post', 'linkedin_hook', 'instagram_caption', 'creative_idea']) {
        if (!item[f] || !String(item[f]).trim()) errors.push('empty_field:selected[' + j + '](' + item.story_id + ').' + f);
      }
    }

    if (sel.length !== selCount) errors.push('selected_count_mismatch:selected_stories=' + sel.length + ',evaluations_selected=' + selCount);
    if (agg.total_candidates !== submitted.length || agg.selected_count !== selCount || agg.rejected_count !== rejCount) {
      errors.push('aggregate_summary_mismatch:got=' + JSON.stringify(agg) + ',expected=' + JSON.stringify({ total_candidates: submitted.length, selected_count: selCount, rejected_count: rejCount }));
    }
    parsed.__score_adjustments = scoreAdjustments;
  }
} else if (errors.length === 0) {
  errors.push('invalid_root_object');
}

const scoreAdjustmentsOut = parsed && Array.isArray(parsed.__score_adjustments) ? parsed.__score_adjustments : [];
if (parsed && '__score_adjustments' in parsed) delete parsed.__score_adjustments;
const valid = errors.length === 0;
const repairGenConfig = {
  temperature: 0.1,
  maxOutputTokens: usedFallbackModel
    ? Math.max(cfg.policy.gemini.max_output_tokens || 8192, 16384)
    : cfg.policy.gemini.max_output_tokens,
  responseMimeType: 'application/json',
  responseSchema: cfg.gemini_response_schema,
};
if (usedFallbackModel) {
  repairGenConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
}
const repairRequestBody = ${isRepairAttempt ? "null" : `!valid ? {
  system_instruction: { parts: [{ text: cfg.system_prompt }] },
  contents: [{
    role: 'user',
    parts: [{
      text: 'Your previous JSON response failed schema/editorial validation with these errors: ' + errors.join('; ') + '. Repair the JSON so it strictly matches the submitted candidate story_ids, integer score sums, and all required fields. Return JSON only.\\n\\nSubmitted candidates:\\n' + JSON.stringify(submitted.map((c) => ({ story_id: c.story_id, source_id: c.source_id, source_url: c.canonical_url, title: c.title, published_at: c.published_at, age_hours: c.age_hours, freshness_points_hint: c.freshness_points_hint, summary: c.summary }))) + '\\n\\nInvalid response to repair:\\n' + String(rawText).slice(0, 16000),
    }],
  }],
  generationConfig: repairGenConfig,
} : null`};

return [{
  json: {
    valid,
    validation_errors: errors,
    score_adjustments: scoreAdjustmentsOut,
    parsed,
    model_id: resolvedModelId,
    model_endpoint: resolvedModelEndpoint,
    used_fallback_model: usedFallbackModel,
    input_tokens: inTokens,
    output_tokens: outTokens,
    repair_request_body: repairRequestBody,
  },
}];
`.trim();
}

function buildWorkflowA() {
  const initRunContextJs = `
const sources = ${JSON.stringify(
    sources.map((s) => ({ ...s, node_name: SOURCE_NODE_MAP[s.id] ?? s.id })),
    null,
    2
  )};
const policy = ${JSON.stringify(policy, null, 2)};
const rubric = ${JSON.stringify(rubric, null, 2)};
const cost_config = ${JSON.stringify(costConfig, null, 2)};
const gemini_response_schema = ${JSON.stringify(GEMINI_RESPONSE_SCHEMA, null, 2)};
const system_prompt = ${JSON.stringify(systemPrompt)};

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const runId = 'run_' + now.getUTCFullYear() + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()) + '_' + pad(now.getUTCHours()) + pad(now.getUTCMinutes()) + pad(now.getUTCSeconds()) + '_' + Math.random().toString(16).slice(2, 6);
const execMode = (typeof $execution !== 'undefined' && $execution.mode) ? String($execution.mode) : 'manual';
const triggerType = execMode === 'trigger' ? 'schedule' : 'manual';

return [{
  json: {
    run_id: runId,
    run_started_at: now.toISOString(),
    trigger_type: triggerType,
    // Replace these placeholders in this node (or via n8n Variables) before live execution:
    google_sheet_id: 'REPLACE_WITH_GOOGLE_SHEET_ID',
    slack_channel_id: 'REPLACE_WITH_SLACK_CHANNEL_ID',
    sources,
    policy,
    rubric,
    cost_config,
    gemini_response_schema,
    system_prompt,
  },
}];
`.trim();

  const prepareStoriesRowsJs = `
const cfg = $('Initialize Run Context').first().json;
const shortlist = $('Cross-Run Dedup & Shortlist Top 20').first().json;
const evalState = $('Converge Valid Evaluation').first().json;
const parsed = evalState.parsed;
const createdAt = new Date().toISOString();

const candById = new Map((shortlist.shortlisted_candidates || []).map((c) => [c.story_id, c]));
const selById = new Map((parsed.selected_stories || []).map((s) => [s.story_id, s]));

return (parsed.evaluations || []).map((ev) => {
  const cand = candById.get(ev.story_id) || {};
  const sel = selById.get(ev.story_id) || null;
  const isSelected = ev.decision === 'selected' && Boolean(sel);
  return {
    json: {
      story_id: ev.story_id,
      run_id: cfg.run_id,
      title: cand.title || '',
      source_id: cand.source_id || '',
      source_name: cand.source_name || '',
      published_at: ev.published_at || cand.published_at || '',
      event_date: ev.event_date === null || ev.event_date === undefined ? '' : String(ev.event_date),
      source_url: (sel && sel.source_url) || cand.canonical_url || cand.url || '',
      topic_category: ev.topic_category || '',
      total_score: ev.total_score,
      score_breakdown_json: JSON.stringify(ev.score_breakdown || {}),
      decision: ev.decision,
      decision_reason: isSelected ? (ev.selection_reason || '') : (ev.rejection_reason || ''),
      evidence_limitations: ev.evidence_limitations || '',
      short_summary: sel ? sel.short_summary : '',
      why_scaler_should_post: sel ? sel.why_scaler_should_post : '',
      linkedin_hook: sel ? sel.linkedin_hook : '',
      instagram_caption: sel ? sel.instagram_caption : '',
      creative_idea: sel ? sel.creative_idea : '',
      approval_status: isSelected ? 'pending' : 'rejected',
      approved_by: '',
      decision_at: '',
      slack_channel_id: '',
      slack_message_ts: '',
      created_at: createdAt,
    },
  };
});
`.trim();

  const buildSlackCardsJs = `
const cfg = $('Initialize Run Context').first().json;
const shortlist = $('Cross-Run Dedup & Shortlist Top 20').first().json;
const evalState = $('Converge Valid Evaluation').first().json;
const parsed = evalState.parsed;

const candById = new Map((shortlist.shortlisted_candidates || []).map((c) => [c.story_id, c]));
const evalById = new Map((parsed.evaluations || []).map((e) => [e.story_id, e]));
const selected = (parsed.selected_stories || []).slice(0, cfg.policy.selection.max_selected_stories || 3);

if (selected.length === 0) {
  return [{ json: { _skip_slack: true } }];
}

function trunc(txt, max) {
  const s = String(txt || '').trim();
  return s.length > max ? s.slice(0, max - 3).trimEnd() + '...' : s;
}

return selected.map((sel) => {
  const cand = candById.get(sel.story_id) || {};
  const ev = evalById.get(sel.story_id) || {};
  const pubDisplay = cand.published_at ? cand.published_at.slice(0, 16).replace('T', ' ') + ' UTC' : 'Unknown';
  const reason = ev.selection_reason || ev.technical_significance || '';

  const approveVal = JSON.stringify({ story_id: sel.story_id, run_id: cfg.run_id, decision: 'approved' });
  const rejectVal = JSON.stringify({ story_id: sel.story_id, run_id: cfg.run_id, decision: 'rejected' });

  const blocks = [
    { type: 'header', text: { type: 'plain_text', text: trunc(cand.title || 'AI Trend Candidate', 150), emoji: false } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: '*Source:* ' + (cand.source_name || '') + '  |  *Published:* ' + pubDisplay + '  |  *Score:* ' + ev.total_score + '/100  |  *Category:* \`' + ev.topic_category + '\`' }] },
    { type: 'section', text: { type: 'mrkdwn', text: '*Summary*\\n' + trunc(sel.short_summary, 700) } },
    { type: 'section', text: { type: 'mrkdwn', text: '*Selection Reason & Technical Significance*\\n' + trunc(reason, 500) + '\\n\\n*Why This Matters to Scaler\\'s Audience*\\n' + trunc(sel.why_scaler_should_post, 500) } },
    { type: 'section', text: { type: 'mrkdwn', text: '*LinkedIn Hook*\\n' + trunc(sel.linkedin_hook, 500) } },
    { type: 'section', text: { type: 'mrkdwn', text: '*Instagram Caption*\\n' + trunc(sel.instagram_caption, 650) } },
    { type: 'section', text: { type: 'mrkdwn', text: '*Creative Idea*\\n' + trunc(sel.creative_idea, 500) + '\\n\\n*Source Link:* <' + sel.source_url + '|Read original source>' } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: 'Run ID: \`' + cfg.run_id + '\`  |  Story ID: \`' + sel.story_id.slice(0, 12) + '...\`' }] },
    {
      type: 'actions',
      block_id: 'trend_radar_decision_' + sel.story_id.slice(0, 16),
      elements: [
        { type: 'button', text: { type: 'plain_text', text: 'Approve', emoji: false }, style: 'primary', action_id: 'trend_radar_approve', value: approveVal },
        { type: 'button', text: { type: 'plain_text', text: 'Reject', emoji: false }, style: 'danger', action_id: 'trend_radar_reject', value: rejectVal },
      ],
    },
  ];

  return {
    json: {
      _skip_slack: false,
      story_id: sel.story_id,
      slack_request_body: {
        channel: cfg.slack_channel_id,
        text: 'Scaler AI Trend Radar candidate (' + ev.total_score + '/100): ' + (cand.title || ''),
        unfurl_links: false,
        blocks,
      },
    },
  };
});
`.trim();

  const prepareSlackSuccessStatusJs = `
const resp = $input.item.json || {};
let storyId = '';
const blocks = Array.isArray(resp.message && resp.message.blocks) ? resp.message.blocks : [];
const actionsBlk = blocks.find((b) => b && b.type === 'actions' && Array.isArray(b.elements));
if (actionsBlk && actionsBlk.elements[0] && typeof actionsBlk.elements[0].value === 'string') {
  try {
    const valObj = JSON.parse(actionsBlk.elements[0].value);
    if (valObj && typeof valObj.story_id === 'string') storyId = valObj.story_id;
  } catch {}
}
if (!storyId) {
  try {
    storyId = $('Build Selected Slack Cards').item.json.story_id || '';
  } catch {}
}
const ok = resp.ok === true && Boolean(resp.ts);
return {
  json: {
    story_id: storyId,
    approval_status: ok ? 'pending' : 'error',
    slack_channel_id: ok ? String(resp.channel || '') : '',
    slack_message_ts: ok ? String(resp.ts || '') : '',
  },
};
`.trim();

  const prepareSlackErrorStatusJs = `
const cards = $('Build Selected Slack Cards').all();
return $input.all().map((item, idx) => {
  const j = item.json || {};
  let storyId = typeof j.story_id === 'string' ? j.story_id : '';
  if (!storyId) {
    const rawPaired = Array.isArray(item.pairedItem) ? item.pairedItem[0] : item.pairedItem;
    const pairedIdx = (rawPaired && typeof rawPaired.item === 'number') ? rawPaired.item : idx;
    const card = cards[pairedIdx] ? cards[pairedIdx].json : {};
    storyId = card.story_id || '';
  }
  return {
    json: {
      story_id: storyId,
      approval_status: 'error',
      slack_channel_id: '',
      slack_message_ts: '',
    },
  };
});
`.trim();

  const resolveModelRateJs = (modelExpr: string) => `
const activeModelId = ${modelExpr} || cfg.cost_config.model_id;
const tier = cfg.cost_config.active_tier || 'global';
const modelRateMap = cfg.cost_config.model_rates_per_1m_tokens || {};
const rates = (modelRateMap[activeModelId] && modelRateMap[activeModelId][tier]) || cfg.cost_config.rates_per_1m_tokens[tier];
`.trim();

  const buildFinalRunLogJs = `
const cfg = $('Initialize Run Context').first().json;
const shortlist = $('Cross-Run Dedup & Shortlist Top 20').first().json;
const evalState = $('Converge Valid Evaluation').first().json;
const parsed = evalState.parsed || {};
const agg = parsed.aggregate_summary || {};
${resolveModelRateJs('evalState.model_id')}

const inTok = Number(evalState.input_tokens || 0);
const outTok = Number(evalState.output_tokens || 0);
const costUsd = Number(((inTok / 1000000) * rates.input_usd + (outTok / 1000000) * rates.output_usd).toFixed(6));

let slackErrors = [];
try {
  slackErrors = $('Converge Slack Outcomes').all().map((i) => i.json).filter((r) => r && r.approval_status === 'error');
} catch {
  slackErrors = [];
}
const sheetUpdateErrors = $input.all().map((i) => i.json).filter((r) => r && r.error);
let status = 'completed';
let errSummary = '';
if (slackErrors.length > 0 && sheetUpdateErrors.length > 0) {
  status = 'completed_with_slack_errors';
  errSummary = 'Slack post failed for ' + slackErrors.length + ' card(s); Sheets Slack metadata update also errored';
} else if (slackErrors.length > 0) {
  status = 'completed_with_slack_errors';
  errSummary = 'Slack post failed for ' + slackErrors.length + ' card(s)';
} else if (sheetUpdateErrors.length > 0) {
  status = 'completed_with_sheet_update_errors';
  errSummary = 'Failed updating Slack metadata in Stories sheet';
}

return [{
  json: {
    run_id: cfg.run_id,
    run_started_at: cfg.run_started_at,
    run_finished_at: new Date().toISOString(),
    trigger_type: cfg.trigger_type,
    candidate_count_raw: shortlist.candidate_count_raw || 0,
    candidate_count_after_filters: shortlist.candidate_count_after_filters || 0,
    candidate_count_duplicate: shortlist.candidate_count_duplicate || 0,
    candidate_count_ai_evaluated: shortlist.candidate_count_ai_evaluated || 0,
    selected_count: Number(agg.selected_count || 0),
    rejected_count: Number(agg.rejected_count || 0),
    rss_sources_ok: (shortlist.rss_sources_ok || []).join(', '),
    rss_sources_failed: (shortlist.rss_sources_failed || []).join('; '),
    model_id: activeModelId,
    input_tokens: inTok,
    output_tokens: outTok,
    estimated_cost_usd: costUsd,
    workflow_status: status,
    error_summary: errSummary,
  },
}];
`.trim();

  const buildEmptyRunLogJs = `
const cfg = $('Initialize Run Context').first().json;
const shortlist = $('Cross-Run Dedup & Shortlist Top 20').first().json;
const allFeedsFailed = (shortlist.rss_sources_ok || []).length === 0 && (shortlist.rss_sources_failed || []).length > 0;

return [{
  json: {
    run_id: cfg.run_id,
    run_started_at: cfg.run_started_at,
    run_finished_at: new Date().toISOString(),
    trigger_type: cfg.trigger_type,
    candidate_count_raw: shortlist.candidate_count_raw || 0,
    candidate_count_after_filters: shortlist.candidate_count_after_filters || 0,
    candidate_count_duplicate: shortlist.candidate_count_duplicate || 0,
    candidate_count_ai_evaluated: 0,
    selected_count: 0,
    rejected_count: 0,
    rss_sources_ok: (shortlist.rss_sources_ok || []).join(', '),
    rss_sources_failed: (shortlist.rss_sources_failed || []).join('; '),
    model_id: cfg.cost_config.model_id,
    input_tokens: 0,
    output_tokens: 0,
    estimated_cost_usd: 0,
    workflow_status: allFeedsFailed ? 'failed_all_rss_sources' : 'completed_no_candidates',
    error_summary: allFeedsFailed ? 'All enabled RSS sources failed to fetch' : 'No eligible candidates after freshness, filter, and deduplication checks',
  },
}];
`.trim();

  const buildErrorRunLogJs = `
const cfg = $('Initialize Run Context').first().json;
let shortlist = {};
try { shortlist = $('Cross-Run Dedup & Shortlist Top 20').first().json; } catch {}
let rssState = {};
try { rssState = $('Normalize Feed Items').first().json; } catch {}
let valState = {};
try { valState = $('Validate Repaired Response').first().json; } catch {
  try { valState = $('Validate Gemini Response').first().json; } catch {}
}

const errWrapper = $input.first() || {};
const errItem = errWrapper.json || {};
const errObj = errItem.error || errWrapper.error;
const errText =
  (typeof errObj === 'string' && errObj) ||
  errObj?.message ||
  errObj?.description ||
  errObj?.cause?.message ||
  errItem.details?.description ||
  errItem.message ||
  errItem.description ||
  (errObj && typeof errObj === 'object' ? JSON.stringify(errObj) : '') ||
  (Array.isArray(valState.validation_errors) && valState.validation_errors.length ? ('Validation failed after repair: ' + valState.validation_errors.join(', ')) : 'Workflow step failed');
const rawErr = errText;
const sanitizedErr = String(rawErr).replace(/(AIza[0-9A-Za-z_-]{20,}|xoxb-[0-9A-Za-z-]+|ya29\\.[0-9A-Za-z_-]+)/g, '[REDACTED]').slice(0, 300);

${resolveModelRateJs('valState.model_id')}
const inTok = Number(valState.input_tokens || 0);
const outTok = Number(valState.output_tokens || 0);
const costUsd = Number(((inTok / 1000000) * rates.input_usd + (outTok / 1000000) * rates.output_usd).toFixed(6));

return [{
  json: {
    run_id: cfg.run_id,
    run_started_at: cfg.run_started_at,
    run_finished_at: new Date().toISOString(),
    trigger_type: cfg.trigger_type,
    candidate_count_raw: shortlist.candidate_count_raw ?? rssState.candidate_count_raw ?? 0,
    candidate_count_after_filters: shortlist.candidate_count_after_filters ?? 0,
    candidate_count_duplicate: shortlist.candidate_count_duplicate ?? 0,
    candidate_count_ai_evaluated: shortlist.candidate_count_ai_evaluated ?? 0,
    selected_count: 0,
    rejected_count: 0,
    rss_sources_ok: ((shortlist.rss_sources_ok || rssState.rss_sources_ok) || []).join(', '),
    rss_sources_failed: ((shortlist.rss_sources_failed || rssState.rss_sources_failed) || []).join('; '),
    model_id: activeModelId,
    input_tokens: inTok,
    output_tokens: outTok,
    estimated_cost_usd: costUsd,
    workflow_status: 'failed',
    error_summary: sanitizedErr,
  },
}];
`.trim();

  const ifBool = (id: string, leftExpr: string) => ({
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 3 },
      conditions: [
        {
          id,
          leftValue: leftExpr,
          rightValue: true,
          operator: { type: "boolean", operation: "true", singleValue: true },
        },
      ],
      combinator: "and",
    },
    looseTypeValidation: false,
    options: {},
  });

  const transientGeminiErrorExpr =
    "={{ /\\b(429|502|503|504)\\b|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded|ETIMEDOUT|ECONNRESET|timeout/i.test(String(($json.error && (($json.error.status || $json.error.statusCode || '') + ' ' + ($json.error.code || '') + ' ' + ($json.error.message || ''))) || $json.message || '')) }}";

  const geminiHttpNode = (opts: {
    id: string;
    name: string;
    position: [number, number];
    urlExpr: string;
    jsonBodyExpr: string;
    maxTries: number;
    waitBetweenTries: number;
  }) => ({
    id: opts.id,
    name: opts.name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.5,
    position: opts.position,
    onError: "continueErrorOutput",
    retryOnFail: true,
    maxTries: opts.maxTries,
    waitBetweenTries: opts.waitBetweenTries,
    parameters: {
      method: "POST",
      url: opts.urlExpr,
      authentication: "genericCredentialType",
      genericAuthType: "httpHeaderAuth",
      sendHeaders: true,
      specifyHeaders: "keypair",
      headerParameters: { parameters: [{ name: "Content-Type", value: "application/json" }] },
      sendBody: true,
      contentType: "json",
      specifyBody: "json",
      jsonBody: opts.jsonBodyExpr,
      options: { timeout: 45000 },
    },
    credentials: {
      httpHeaderAuth: { id: "CONFIGURE_GEMINI_HEADER_AUTH", name: "Gemini API Key (x-goog-api-key)" },
    },
  });

  const sheetsAppendNode = (id: string, name: string, sheetName: string, pos: [number, number], hasErrorOutput = false) => ({
    id,
    name,
    type: "n8n-nodes-base.googleSheets",
    typeVersion: 4.7,
    position: pos,
    ...(hasErrorOutput ? { onError: "continueErrorOutput" } : {}),
    parameters: {
      authentication: "oAuth2",
      resource: "sheet",
      operation: "append",
      documentId: {
        __rl: true,
        mode: "id",
        value: "={{ $('Initialize Run Context').first().json.google_sheet_id }}",
      },
      sheetName: { __rl: true, mode: "name", value: sheetName },
      columns: { mappingMode: "autoMapInputData", value: {}, matchingColumns: [], schema: [] },
      options: { cellFormat: "RAW", handlingExtraData: "ignoreIt", useAppend: true },
    },
    credentials: {
      googleSheetsOAuth2Api: { id: "CONFIGURE_GOOGLE_SHEETS_CREDENTIAL", name: "Google Sheets account" },
    },
  });

  const rssNodes = sources.map((src, idx) => ({
    id: `rss_${src.id}`,
    name: SOURCE_NODE_MAP[src.id],
    type: "n8n-nodes-base.rssFeedRead",
    typeVersion: 1.2,
    position: [520, -360 + idx * 140] as [number, number],
    alwaysOutputData: true,
    onError: "continueRegularOutput",
    retryOnFail: true,
    maxTries: 2,
    waitBetweenTries: 2000,
    parameters: {
      url: src.url,
      options: { customFields: "summary,description,published,updated" },
    },
  }));

  const nodes = [
    {
      id: "sticky_overview",
      name: "Note: Daily Pipeline Overview",
      type: "n8n-nodes-base.stickyNote",
      typeVersion: 1,
      position: [-60, -460],
      parameters: {
        content:
          "### Scaler AI Trend Radar — Daily Pipeline\nRuns at 08:30 IST (plus Manual Trigger). Replace `google_sheet_id` and `slack_channel_id` inside **Initialize Run Context** and bind Gemini, Google Sheets, and Slack credentials after import.",
        width: 500,
        height: 150,
        color: 7,
      },
    },
    {
      id: "sticky_error_guard",
      name: "Note: Error & Cost Controls",
      type: "n8n-nodes-base.stickyNote",
      typeVersion: 1,
      position: [1980, -340],
      parameters: {
        content:
          "### Validation & Cost Guardrails\nMax 20 candidates per Gemini call, automatic 503/429 model fallback, 1 bounded repair attempt, never posts malformed drafts to Slack, and logs real token usage to `Run_Log`.",
        width: 440,
        height: 140,
        color: 3,
      },
    },
    {
      id: "trigger_schedule",
      name: "Daily 08:30 IST Schedule",
      type: "n8n-nodes-base.scheduleTrigger",
      typeVersion: 1.3,
      position: [-40, -100],
      parameters: {
        rule: { interval: [{ field: "days", daysInterval: 1, triggerAtHour: 8, triggerAtMinute: 30 }] },
      },
    },
    {
      id: "trigger_manual",
      name: "Manual Test Trigger",
      type: "n8n-nodes-base.manualTrigger",
      typeVersion: 1,
      position: [-40, 140],
      parameters: {},
    },
    {
      id: "init_run_context",
      name: "Initialize Run Context",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [220, 20],
      notes: "Generates run_id, detects trigger_type, and holds non-secret policy/source/rubric/cost configs.",
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: initRunContextJs },
    },
    ...rssNodes,
    {
      id: "merge_all_feeds",
      name: "Merge All 7 Feeds",
      type: "n8n-nodes-base.merge",
      typeVersion: 3.2,
      position: [820, 20],
      parameters: { mode: "append", numberInputs: sources.length },
    },
    {
      id: "normalize_feeds",
      name: "Normalize Feed Items",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [1060, 20],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: SHARED_NORMALIZE_JS },
    },
    {
      id: "filter_candidates",
      name: "Filter Stale & Excluded",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [1300, 20],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: FILTER_JS },
    },
    {
      id: "dedup_current_run",
      name: "Deduplicate Current Run",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [1540, 20],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: CURRENT_DEDUP_JS },
    },
    {
      id: "sheets_load_recent",
      name: "Load Recent Stories",
      type: "n8n-nodes-base.googleSheets",
      typeVersion: 4.7,
      position: [1780, 20],
      alwaysOutputData: true,
      onError: "continueErrorOutput",
      retryOnFail: true,
      maxTries: 2,
      waitBetweenTries: 3000,
      parameters: {
        authentication: "oAuth2",
        resource: "sheet",
        operation: "read",
        documentId: {
          __rl: true,
          mode: "id",
          value: "={{ $('Initialize Run Context').first().json.google_sheet_id }}",
        },
        sheetName: { __rl: true, mode: "name", value: "Stories" },
        filtersUI: {},
        options: {},
      },
      credentials: {
        googleSheetsOAuth2Api: { id: "CONFIGURE_GOOGLE_SHEETS_CREDENTIAL", name: "Google Sheets account" },
      },
    },
    {
      id: "cross_dedup_shortlist",
      name: "Cross-Run Dedup & Shortlist Top 20",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [2020, 20],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: CROSS_DEDUP_SHORTLIST_JS },
    },
    {
      id: "if_has_candidates",
      name: "IF Has Candidates?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [2260, 20],
      parameters: ifBool("cond_has_candidates", "={{ $json.has_candidates }}"),
    },
    {
      id: "build_empty_run_log",
      name: "Format No-Candidates Run_Log",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [2520, 260],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: buildEmptyRunLogJs },
    },
    sheetsAppendNode("append_empty_run_log", "Append No-Candidates Run_Log", "Run_Log", [2760, 260]),
    geminiHttpNode({
      id: "call_gemini",
      name: "Call Gemini 3.5 Flash-Lite",
      position: [2520, -60],
      urlExpr: "={{ $('Initialize Run Context').first().json.policy.gemini.endpoint }}",
      jsonBodyExpr: "={{ $('Cross-Run Dedup & Shortlist Top 20').first().json.gemini_request_body }}",
      maxTries: 2,
      waitBetweenTries: 5000,
    }),
    {
      id: "if_primary_transient",
      name: "IF Primary Transient Error?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [2760, 120],
      parameters: ifBool("cond_primary_transient", transientGeminiErrorExpr),
    },
    geminiHttpNode({
      id: "call_gemini_fallback_1",
      name: "Call Fallback Gemini 3.1 Flash-Lite",
      position: [3000, 240],
      urlExpr:
        "={{ ($('Initialize Run Context').first().json.policy.gemini.fallback_models && $('Initialize Run Context').first().json.policy.gemini.fallback_models[0] && $('Initialize Run Context').first().json.policy.gemini.fallback_models[0].endpoint) || 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent' }}",
      jsonBodyExpr:
        "={{ $('Cross-Run Dedup & Shortlist Top 20').first().json.fallback_gemini_request_body || $('Cross-Run Dedup & Shortlist Top 20').first().json.gemini_request_body }}",
      maxTries: 2,
      waitBetweenTries: 3000,
    }),
    {
      id: "if_fallback_1_transient",
      name: "IF Fallback 1 Transient Error?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [3240, 320],
      parameters: ifBool("cond_fallback_1_transient", transientGeminiErrorExpr),
    },
    geminiHttpNode({
      id: "call_gemini_fallback_2",
      name: "Call Fallback Gemini 3.8 Flash",
      position: [3480, 320],
      urlExpr:
        "={{ ($('Initialize Run Context').first().json.policy.gemini.fallback_models && $('Initialize Run Context').first().json.policy.gemini.fallback_models[1] && $('Initialize Run Context').first().json.policy.gemini.fallback_models[1].endpoint) || 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent' }}",
      jsonBodyExpr:
        "={{ $('Cross-Run Dedup & Shortlist Top 20').first().json.fallback_gemini_request_body || $('Cross-Run Dedup & Shortlist Top 20').first().json.gemini_request_body }}",
      maxTries: 2,
      waitBetweenTries: 3000,
    }),
    {
      id: "validate_gemini",
      name: "Validate Gemini Response",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [2760, -140],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: buildGeminiValidatorJs(false) },
    },
    {
      id: "if_gemini_valid",
      name: "IF Gemini Valid?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [3000, -140],
      parameters: ifBool("cond_gemini_valid", "={{ $json.valid }}"),
    },
    geminiHttpNode({
      id: "repair_gemini",
      name: "Repair Gemini Response",
      position: [3240, 80],
      urlExpr:
        "={{ $('Validate Gemini Response').first().json.model_endpoint || $('Initialize Run Context').first().json.policy.gemini.endpoint }}",
      jsonBodyExpr: "={{ $('Validate Gemini Response').first().json.repair_request_body }}",
      maxTries: 2,
      waitBetweenTries: 3000,
    }),
    {
      id: "validate_repaired",
      name: "Validate Repaired Response",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [3480, 80],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: buildGeminiValidatorJs(true) },
    },
    {
      id: "if_repaired_valid",
      name: "IF Repaired Valid?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [3720, 80],
      parameters: ifBool("cond_repaired_valid", "={{ $json.valid }}"),
    },
    {
      id: "noop_converge_eval",
      name: "Converge Valid Evaluation",
      type: "n8n-nodes-base.noOp",
      typeVersion: 1,
      position: [3960, -140],
      parameters: {},
    },
    {
      id: "prepare_stories_rows",
      name: "Prepare Stories Rows",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [4200, -140],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: prepareStoriesRowsJs },
    },
    sheetsAppendNode("append_stories", "Append Stories to Sheet", "Stories", [4440, -140], true),
    {
      id: "build_slack_cards",
      name: "Build Selected Slack Cards",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [4680, -140],
      executeOnce: true,
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: buildSlackCardsJs },
    },
    {
      id: "if_any_selected",
      name: "IF Any Selected Stories?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [4920, -140],
      parameters: ifBool("cond_any_selected", "={{ !$json._skip_slack }}"),
    },
    {
      id: "post_slack_card",
      name: "Post Slack Approval Card",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.5,
      position: [5160, -240],
      onError: "continueErrorOutput",
      retryOnFail: true,
      maxTries: 3,
      waitBetweenTries: 3000,
      parameters: {
        method: "POST",
        url: "https://slack.com/api/chat.postMessage",
        authentication: "predefinedCredentialType",
        nodeCredentialType: "slackApi",
        sendBody: true,
        contentType: "json",
        specifyBody: "json",
        jsonBody: "={{ $json.slack_request_body }}",
        options: { timeout: 10000 },
      },
      credentials: {
        slackApi: { id: "CONFIGURE_SLACK_API_CREDENTIAL", name: "Slack Bot API" },
      },
    },
    {
      id: "prepare_slack_ok_status",
      name: "Prepare Slack OK Metadata",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [5400, -320],
      parameters: { mode: "runOnceForEachItem", language: "javaScript", jsCode: prepareSlackSuccessStatusJs },
    },
    {
      id: "prepare_slack_err_status",
      name: "Prepare Slack Error Metadata",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [5400, -140],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: prepareSlackErrorStatusJs },
    },
    {
      id: "noop_converge_slack",
      name: "Converge Slack Outcomes",
      type: "n8n-nodes-base.merge",
      typeVersion: 3.2,
      position: [5640, -240],
      parameters: { mode: "append", numberInputs: 2 },
    },
    {
      id: "update_stories_slack",
      name: "Update Stories Slack Metadata",
      type: "n8n-nodes-base.googleSheets",
      typeVersion: 4.7,
      position: [5880, -240],
      onError: "continueRegularOutput",
      parameters: {
        authentication: "oAuth2",
        resource: "sheet",
        operation: "update",
        documentId: {
          __rl: true,
          mode: "id",
          value: "={{ $('Initialize Run Context').first().json.google_sheet_id }}",
        },
        sheetName: { __rl: true, mode: "name", value: "Stories" },
        columns: { mappingMode: "autoMapInputData", value: {}, matchingColumns: ["story_id"], schema: [] },
        options: { cellFormat: "RAW", handlingExtraData: "ignoreIt" },
      },
      credentials: {
        googleSheetsOAuth2Api: { id: "CONFIGURE_GOOGLE_SHEETS_CREDENTIAL", name: "Google Sheets account" },
      },
    },
    {
      id: "noop_before_run_log",
      name: "Converge Before Run_Log",
      type: "n8n-nodes-base.noOp",
      typeVersion: 1,
      position: [6120, -140],
      parameters: {},
    },
    {
      id: "build_final_run_log",
      name: "Build Final Run_Log",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [6360, -140],
      executeOnce: true,
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: buildFinalRunLogJs },
    },
    sheetsAppendNode("append_final_run_log", "Append Final Run_Log", "Run_Log", [6600, -140]),
    {
      id: "build_error_run_log",
      name: "Build Error Run_Log",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [3960, 520],
      executeOnce: true,
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: buildErrorRunLogJs },
    },
    sheetsAppendNode("append_error_run_log", "Append Error Run_Log", "Run_Log", [4200, 520]),
  ];

  const conn = (node: string, index = 0) => ({ node, type: "main", index });

  const connections: Record<string, { main: Array<Array<{ node: string; type: string; index: number }>> }> = {
    "Daily 08:30 IST Schedule": { main: [[conn("Initialize Run Context")]] },
    "Manual Test Trigger": { main: [[conn("Initialize Run Context")]] },
    "Initialize Run Context": { main: [sources.map((s) => conn(SOURCE_NODE_MAP[s.id]))] },
    "Merge All 7 Feeds": { main: [[conn("Normalize Feed Items")]] },
    "Normalize Feed Items": { main: [[conn("Filter Stale & Excluded")]] },
    "Filter Stale & Excluded": { main: [[conn("Deduplicate Current Run")]] },
    "Deduplicate Current Run": { main: [[conn("Load Recent Stories")]] },
    "Load Recent Stories": {
      main: [[conn("Cross-Run Dedup & Shortlist Top 20")], [conn("Build Error Run_Log")]],
    },
    "Cross-Run Dedup & Shortlist Top 20": { main: [[conn("IF Has Candidates?")]] },
    "IF Has Candidates?": {
      main: [[conn("Call Gemini 3.5 Flash-Lite")], [conn("Format No-Candidates Run_Log")]],
    },
    "Format No-Candidates Run_Log": { main: [[conn("Append No-Candidates Run_Log")]] },
    "Call Gemini 3.5 Flash-Lite": {
      main: [[conn("Validate Gemini Response")], [conn("IF Primary Transient Error?")]],
    },
    "IF Primary Transient Error?": {
      main: [[conn("Call Fallback Gemini 3.1 Flash-Lite")], [conn("Build Error Run_Log")]],
    },
    "Call Fallback Gemini 3.1 Flash-Lite": {
      main: [[conn("Validate Gemini Response")], [conn("IF Fallback 1 Transient Error?")]],
    },
    "IF Fallback 1 Transient Error?": {
      main: [[conn("Call Fallback Gemini 3.8 Flash")], [conn("Build Error Run_Log")]],
    },
    "Call Fallback Gemini 3.8 Flash": {
      main: [[conn("Validate Gemini Response")], [conn("Build Error Run_Log")]],
    },
    "Validate Gemini Response": { main: [[conn("IF Gemini Valid?")]] },
    "IF Gemini Valid?": {
      main: [[conn("Converge Valid Evaluation")], [conn("Repair Gemini Response")]],
    },
    "Repair Gemini Response": {
      main: [[conn("Validate Repaired Response")], [conn("Build Error Run_Log")]],
    },
    "Validate Repaired Response": { main: [[conn("IF Repaired Valid?")]] },
    "IF Repaired Valid?": {
      main: [[conn("Converge Valid Evaluation")], [conn("Build Error Run_Log")]],
    },
    "Converge Valid Evaluation": { main: [[conn("Prepare Stories Rows")]] },
    "Prepare Stories Rows": { main: [[conn("Append Stories to Sheet")]] },
    "Append Stories to Sheet": {
      main: [[conn("Build Selected Slack Cards")], [conn("Build Error Run_Log")]],
    },
    "Build Selected Slack Cards": { main: [[conn("IF Any Selected Stories?")]] },
    "IF Any Selected Stories?": {
      main: [[conn("Post Slack Approval Card")], [conn("Converge Before Run_Log")]],
    },
    "Post Slack Approval Card": {
      main: [[conn("Prepare Slack OK Metadata")], [conn("Prepare Slack Error Metadata")]],
    },
    "Prepare Slack OK Metadata": { main: [[conn("Converge Slack Outcomes", 0)]] },
    "Prepare Slack Error Metadata": { main: [[conn("Converge Slack Outcomes", 1)]] },
    "Converge Slack Outcomes": { main: [[conn("Update Stories Slack Metadata")]] },
    "Update Stories Slack Metadata": { main: [[conn("Converge Before Run_Log")]] },
    "Converge Before Run_Log": { main: [[conn("Build Final Run_Log")]] },
    "Build Final Run_Log": { main: [[conn("Append Final Run_Log")]] },
    "Build Error Run_Log": { main: [[conn("Append Error Run_Log")]] },
  };

  sources.forEach((src, idx) => {
    connections[SOURCE_NODE_MAP[src.id]] = { main: [[conn("Merge All 7 Feeds", idx)]] };
  });

  return {
    name: "Scaler AI Trend Radar - Daily Trend Radar",
    nodes,
    connections,
    pinData: {},
    settings: {
      executionOrder: "v1",
      timezone: "Asia/Kolkata",
      saveExecutionProgress: true,
      saveManualExecutions: true,
      callerPolicy: "workflowsFromSameOwner",
    },
    active: false,
    meta: { templateCredsSetupCompleted: false },
    tags: [{ name: "trend-radar" }, { name: "daily" }],
  };
}

function buildWorkflowB() {
  const validateActionJs = `
const raw = $input.first().json || {};
const body = (raw.body && typeof raw.body === 'object') ? raw.body : raw;
const ALLOWED = { trend_radar_approve: 'approved', trend_radar_reject: 'rejected' };

const errors = [];
const actionId = typeof body.action_id === 'string' ? body.action_id.trim() : '';
const decision = typeof body.decision === 'string' ? body.decision.trim() : '';
const storyId = typeof body.story_id === 'string' ? body.story_id.trim() : '';
const runId = typeof body.run_id === 'string' ? body.run_id.trim() : '';
const reviewer = (body.reviewer && typeof body.reviewer === 'object') ? body.reviewer : {};
const reviewerId = typeof reviewer.id === 'string' ? reviewer.id.trim() : '';
const channelId = typeof body.channel_id === 'string' ? body.channel_id.trim() : '';
const messageTs = typeof body.message_ts === 'string' ? body.message_ts.trim() : '';

if (!Object.prototype.hasOwnProperty.call(ALLOWED, actionId)) errors.push('unsupported_action_id');
else if (decision !== ALLOWED[actionId]) errors.push('decision_action_mismatch');
if (!/^[a-f0-9]{64}$/.test(storyId)) errors.push('invalid_story_id');
if (!/^[A-Za-z0-9._-]{4,128}$/.test(runId)) errors.push('invalid_run_id');
if (!reviewerId || reviewerId.length < 2) errors.push('missing_reviewer_id');
if (!channelId || channelId.length < 2) errors.push('missing_channel_id');
if (!/^[0-9]+\\.[0-9]+$/.test(messageTs)) errors.push('invalid_message_ts');

const displayName = reviewer.name || reviewer.username || reviewerId;
const reviewerLabel = reviewerId ? ('<@' + reviewerId + '> (' + displayName + ')') : 'Unknown';

return [{
  json: {
    valid: errors.length === 0,
    error_message: errors.join(', '),
    // Replace with the same Google Sheet ID used in Workflow A:
    google_sheet_id: 'REPLACE_WITH_GOOGLE_SHEET_ID',
    request_id: body.request_id || '',
    action_id: actionId,
    decision,
    story_id: storyId,
    run_id: runId,
    reviewer_id: reviewerId,
    reviewer_label: reviewerLabel,
    channel_id: channelId,
    message_ts: messageTs,
    decision_at: new Date().toISOString(),
  },
}];
`.trim();

  const evaluateStoryStateJs = `
const action = $('Load Config & Validate Action').first().json;
const rows = $input.all().map((i) => i.json).filter((r) => r && r.story_id === action.story_id);
const storyRow = rows.find((r) => r.run_id === action.run_id) || rows[0] || null;
const currentStatus = storyRow ? String(storyRow.approval_status || '').trim().toLowerCase() : '';

return [{
  json: {
    story_found: Boolean(storyRow),
    is_pending: currentStatus === 'pending',
    current_status: currentStatus || 'not_found',
    is_approve: action.decision === 'approved',
    story_row: storyRow,
    action,
  },
}];
`.trim();

  const shapeApprovedRowJs = `
const state = $('Evaluate Story State').first().json;
const row = state.story_row || {};
const action = state.action;
return [{
  json: {
    story_id: action.story_id,
    run_id: row.run_id || action.run_id,
    approved_at: action.decision_at,
    approved_by: action.reviewer_label,
    title: row.title || '',
    source_name: row.source_name || '',
    source_url: row.source_url || '',
    topic_category: row.topic_category || '',
    total_score: row.total_score || '',
    why_scaler_should_post: row.why_scaler_should_post || '',
    linkedin_hook: row.linkedin_hook || '',
    instagram_caption: row.instagram_caption || '',
    creative_idea: row.creative_idea || '',
    approval_status: 'approved',
  },
}];
`.trim();

  const shapeStoriesDecisionUpdateJs = (decision: "approved" | "rejected") => `
const action = $('Load Config & Validate Action').first().json;
return [{
  json: {
    story_id: action.story_id,
    approval_status: '${decision}',
    approved_by: action.reviewer_label,
    decision_at: action.decision_at,
  },
}];
`.trim();

  const buildSlackUpdateJs = `
const state = $('Evaluate Story State').first().json;
const row = state.story_row || {};
const action = state.action;
const statusLabel = action.decision === 'approved' ? 'APPROVED' : 'REJECTED';
const title = String(row.title || 'Scaler AI Trend Radar Story');
const truncTitle = title.length > 135 ? title.slice(0, 132) + '...' : title;

const blocks = [
  { type: 'header', text: { type: 'plain_text', text: '[' + statusLabel + '] ' + truncTitle, emoji: false } },
  {
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: '*Decision:* ' + statusLabel + '\\n*Reviewed by:* ' + action.reviewer_label + '\\n*Decided at:* ' + action.decision_at + '\\n*Source:* ' + (row.source_name || '') + ' (' + (row.total_score || '') + '/100)\\n*Link:* <' + (row.source_url || '') + '|Original source>',
    },
  },
  {
    type: 'context',
    elements: [{ type: 'mrkdwn', text: 'Run ID: \`' + (row.run_id || action.run_id) + '\`  |  Story ID: \`' + action.story_id.slice(0, 12) + '...\`' }],
  },
];

return [{
  json: {
    slack_update_body: {
      channel: action.channel_id || String(row.slack_channel_id || ''),
      ts: action.message_ts || String(row.slack_message_ts || ''),
      text: '[' + statusLabel + '] ' + title,
      blocks,
    },
  },
}];
`.trim();

  const ifBool = (id: string, leftExpr: string) => ({
    conditions: {
      options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 3 },
      conditions: [
        {
          id,
          leftValue: leftExpr,
          rightValue: true,
          operator: { type: "boolean", operation: "true", singleValue: true },
        },
      ],
      combinator: "and",
    },
    looseTypeValidation: false,
    options: {},
  });

  const respondJson = (id: string, name: string, statusCode: number, bodyExpr: string, pos: [number, number]) => ({
    id,
    name,
    type: "n8n-nodes-base.respondToWebhook",
    typeVersion: 1.5,
    position: pos,
    parameters: {
      respondWith: "json",
      responseBody: bodyExpr,
      options: {
        responseCode: statusCode,
        responseHeaders: { entries: [{ name: "Content-Type", value: "application/json" }] },
      },
    },
  });

  const nodes = [
    {
      id: "sticky_b_overview",
      name: "Note: Idempotent Approval Flow",
      type: "n8n-nodes-base.stickyNote",
      typeVersion: 1,
      position: [-40, -340],
      parameters: {
        content:
          "### Slack Approval Handler\nReceives verified actions from `slack-gateway` at `/webhook/slack-approval`. Enforces pending-state & duplicate checks before updating Slack via `chat.update`.",
        width: 520,
        height: 140,
        color: 4,
      },
    },
    {
      id: "webhook_trigger",
      name: "Webhook: Slack Approval",
      type: "n8n-nodes-base.webhook",
      typeVersion: 2.2,
      position: [-40, 0],
      webhookId: "scaler-ai-trend-radar-slack-approval",
      parameters: {
        httpMethod: "POST",
        path: "slack-approval",
        authentication: "none",
        responseMode: "responseNode",
        options: {},
      },
    },
    {
      id: "validate_action",
      name: "Load Config & Validate Action",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [220, 0],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: validateActionJs },
    },
    {
      id: "if_action_valid",
      name: "IF Action Valid?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [460, 0],
      parameters: ifBool("cond_action_valid", "={{ $json.valid }}"),
    },
    respondJson(
      "respond_400",
      "Respond 400 Invalid Action",
      400,
      '={{ { "ok": false, "error": "validation_error", "message": $("Load Config & Validate Action").first().json.error_message || "Invalid action payload" } }}',
      [720, 260]
    ),
    {
      id: "lookup_story",
      name: "Lookup Story in Stories",
      type: "n8n-nodes-base.googleSheets",
      typeVersion: 4.7,
      position: [720, -40],
      alwaysOutputData: true,
      onError: "continueErrorOutput",
      retryOnFail: true,
      maxTries: 2,
      waitBetweenTries: 2000,
      parameters: {
        authentication: "oAuth2",
        resource: "sheet",
        operation: "read",
        documentId: {
          __rl: true,
          mode: "id",
          value: "={{ $('Load Config & Validate Action').first().json.google_sheet_id }}",
        },
        sheetName: { __rl: true, mode: "name", value: "Stories" },
        filtersUI: {
          values: [
            {
              lookupColumn: "story_id",
              lookupValue: "={{ $('Load Config & Validate Action').first().json.story_id }}",
            },
          ],
        },
        combineFilters: "AND",
        options: {},
      },
      credentials: {
        googleSheetsOAuth2Api: { id: "CONFIGURE_GOOGLE_SHEETS_CREDENTIAL", name: "Google Sheets account" },
      },
    },
    {
      id: "eval_story_state",
      name: "Evaluate Story State",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [980, -100],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: evaluateStoryStateJs },
    },
    {
      id: "if_story_found",
      name: "IF Story Found?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [1220, -100],
      parameters: ifBool("cond_story_found", "={{ $json.story_found }}"),
    },
    respondJson(
      "respond_404",
      "Respond 404 Story Not Found",
      404,
      '={{ { "ok": false, "error": "not_found", "message": "Story ID not found in Stories sheet" } }}',
      [1480, 140]
    ),
    {
      id: "if_status_pending",
      name: "IF Status Is Pending?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [1480, -160],
      parameters: ifBool("cond_status_pending", "={{ $json.is_pending }}"),
    },
    respondJson(
      "respond_already_decided",
      "Respond 200 Already Decided",
      200,
      '={{ { "ok": true, "idempotent": true, "status": "already_decided", "current_status": $("Evaluate Story State").first().json.current_status } }}',
      [1740, 120]
    ),
    {
      id: "if_decision_approve",
      name: "IF Decision Is Approve?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [1740, -240],
      parameters: ifBool("cond_decision_approve", "={{ $json.is_approve }}"),
    },
    {
      id: "check_approved_dup",
      name: "Check Approved_Content For Duplicate",
      type: "n8n-nodes-base.googleSheets",
      typeVersion: 4.7,
      position: [2000, -340],
      alwaysOutputData: true,
      onError: "continueErrorOutput",
      retryOnFail: true,
      maxTries: 2,
      waitBetweenTries: 2000,
      parameters: {
        authentication: "oAuth2",
        resource: "sheet",
        operation: "read",
        documentId: {
          __rl: true,
          mode: "id",
          value: "={{ $('Load Config & Validate Action').first().json.google_sheet_id }}",
        },
        sheetName: { __rl: true, mode: "name", value: "Approved_Content" },
        filtersUI: {
          values: [
            {
              lookupColumn: "story_id",
              lookupValue: "={{ $('Load Config & Validate Action').first().json.story_id }}",
            },
          ],
        },
        combineFilters: "AND",
        options: {},
      },
      credentials: {
        googleSheetsOAuth2Api: { id: "CONFIGURE_GOOGLE_SHEETS_CREDENTIAL", name: "Google Sheets account" },
      },
    },
    {
      id: "if_not_already_approved",
      name: "IF Not In Approved_Content?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [2260, -380],
      parameters: ifBool("cond_not_in_approved", "={{ !$json.story_id }}"),
    },
    {
      id: "shape_approved_row",
      name: "Shape Approved_Content Row",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [2520, -440],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: shapeApprovedRowJs },
    },
    {
      id: "append_approved_content",
      name: "Append to Approved_Content",
      type: "n8n-nodes-base.googleSheets",
      typeVersion: 4.7,
      position: [2760, -440],
      onError: "continueErrorOutput",
      retryOnFail: true,
      maxTries: 2,
      waitBetweenTries: 2000,
      parameters: {
        authentication: "oAuth2",
        resource: "sheet",
        operation: "append",
        documentId: {
          __rl: true,
          mode: "id",
          value: "={{ $('Load Config & Validate Action').first().json.google_sheet_id }}",
        },
        sheetName: { __rl: true, mode: "name", value: "Approved_Content" },
        columns: { mappingMode: "autoMapInputData", value: {}, matchingColumns: [], schema: [] },
        options: { cellFormat: "RAW", handlingExtraData: "ignoreIt", useAppend: true },
      },
      credentials: {
        googleSheetsOAuth2Api: { id: "CONFIGURE_GOOGLE_SHEETS_CREDENTIAL", name: "Google Sheets account" },
      },
    },
    {
      id: "noop_after_approved_check",
      name: "Converge Approved_Content Write",
      type: "n8n-nodes-base.noOp",
      typeVersion: 1,
      position: [3000, -380],
      parameters: {},
    },
    {
      id: "prepare_stories_approved",
      name: "Prepare Stories Approved Update",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [3240, -380],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: shapeStoriesDecisionUpdateJs("approved") },
    },
    {
      id: "update_stories_approved",
      name: "Update Stories Approved",
      type: "n8n-nodes-base.googleSheets",
      typeVersion: 4.7,
      position: [3480, -380],
      onError: "continueErrorOutput",
      retryOnFail: true,
      maxTries: 2,
      waitBetweenTries: 2000,
      parameters: {
        authentication: "oAuth2",
        resource: "sheet",
        operation: "update",
        documentId: {
          __rl: true,
          mode: "id",
          value: "={{ $('Load Config & Validate Action').first().json.google_sheet_id }}",
        },
        sheetName: { __rl: true, mode: "name", value: "Stories" },
        columns: { mappingMode: "autoMapInputData", value: {}, matchingColumns: ["story_id"], schema: [] },
        options: { cellFormat: "RAW", handlingExtraData: "ignoreIt" },
      },
      credentials: {
        googleSheetsOAuth2Api: { id: "CONFIGURE_GOOGLE_SHEETS_CREDENTIAL", name: "Google Sheets account" },
      },
    },
    {
      id: "prepare_stories_rejected",
      name: "Prepare Stories Rejection Update",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [2520, -100],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: shapeStoriesDecisionUpdateJs("rejected") },
    },
    {
      id: "update_stories_rejected",
      name: "Update Stories Rejected",
      type: "n8n-nodes-base.googleSheets",
      typeVersion: 4.7,
      position: [2760, -100],
      onError: "continueErrorOutput",
      retryOnFail: true,
      maxTries: 2,
      waitBetweenTries: 2000,
      parameters: {
        authentication: "oAuth2",
        resource: "sheet",
        operation: "update",
        documentId: {
          __rl: true,
          mode: "id",
          value: "={{ $('Load Config & Validate Action').first().json.google_sheet_id }}",
        },
        sheetName: { __rl: true, mode: "name", value: "Stories" },
        columns: { mappingMode: "autoMapInputData", value: {}, matchingColumns: ["story_id"], schema: [] },
        options: { cellFormat: "RAW", handlingExtraData: "ignoreIt" },
      },
      credentials: {
        googleSheetsOAuth2Api: { id: "CONFIGURE_GOOGLE_SHEETS_CREDENTIAL", name: "Google Sheets account" },
      },
    },
    {
      id: "noop_before_slack_update",
      name: "Converge Before Slack Update",
      type: "n8n-nodes-base.noOp",
      typeVersion: 1,
      position: [3740, -240],
      parameters: {},
    },
    {
      id: "build_slack_update",
      name: "Build Slack Message Update",
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      position: [3980, -240],
      parameters: { mode: "runOnceForAllItems", language: "javaScript", jsCode: buildSlackUpdateJs },
    },
    {
      id: "slack_chat_update",
      name: "Update Slack Card (chat.update)",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.5,
      position: [4220, -240],
      onError: "continueErrorOutput",
      retryOnFail: true,
      maxTries: 3,
      waitBetweenTries: 3000,
      parameters: {
        method: "POST",
        url: "https://slack.com/api/chat.update",
        authentication: "predefinedCredentialType",
        nodeCredentialType: "slackApi",
        sendBody: true,
        contentType: "json",
        specifyBody: "json",
        jsonBody: "={{ $json.slack_update_body }}",
        options: { timeout: 10000 },
      },
      credentials: {
        slackApi: { id: "CONFIGURE_SLACK_API_CREDENTIAL", name: "Slack Bot API" },
      },
    },
    {
      id: "if_slack_update_ok",
      name: "IF Slack Update OK?",
      type: "n8n-nodes-base.if",
      typeVersion: 2.3,
      position: [4460, -280],
      parameters: ifBool("cond_slack_update_ok", "={{ $json.ok === true }}"),
    },
    respondJson(
      "respond_200_success",
      "Respond 200 Decision Recorded",
      200,
      '={{ { "ok": true, "story_id": $("Load Config & Validate Action").first().json.story_id, "decision": $("Load Config & Validate Action").first().json.decision } }}',
      [4720, -340]
    ),
    respondJson(
      "respond_502_error",
      "Respond 502 Upstream Error",
      502,
      '={{ { "ok": false, "error": "upstream_error", "message": "Google Sheets or Slack API update failed; decision not finalized in Slack." } }}',
      [3740, 320]
    ),
  ];

  const conn = (node: string, index = 0) => ({ node, type: "main", index });

  const connections: Record<string, { main: Array<Array<{ node: string; type: string; index: number }>> }> = {
    "Webhook: Slack Approval": { main: [[conn("Load Config & Validate Action")]] },
    "Load Config & Validate Action": { main: [[conn("IF Action Valid?")]] },
    "IF Action Valid?": {
      main: [[conn("Lookup Story in Stories")], [conn("Respond 400 Invalid Action")]],
    },
    "Lookup Story in Stories": {
      main: [[conn("Evaluate Story State")], [conn("Respond 502 Upstream Error")]],
    },
    "Evaluate Story State": { main: [[conn("IF Story Found?")]] },
    "IF Story Found?": {
      main: [[conn("IF Status Is Pending?")], [conn("Respond 404 Story Not Found")]],
    },
    "IF Status Is Pending?": {
      main: [[conn("IF Decision Is Approve?")], [conn("Respond 200 Already Decided")]],
    },
    "IF Decision Is Approve?": {
      main: [[conn("Check Approved_Content For Duplicate")], [conn("Prepare Stories Rejection Update")]],
    },
    "Check Approved_Content For Duplicate": {
      main: [[conn("IF Not In Approved_Content?")], [conn("Respond 502 Upstream Error")]],
    },
    "IF Not In Approved_Content?": {
      main: [[conn("Shape Approved_Content Row")], [conn("Converge Approved_Content Write")]],
    },
    "Shape Approved_Content Row": { main: [[conn("Append to Approved_Content")]] },
    "Append to Approved_Content": {
      main: [[conn("Converge Approved_Content Write")], [conn("Respond 502 Upstream Error")]],
    },
    "Converge Approved_Content Write": { main: [[conn("Prepare Stories Approved Update")]] },
    "Prepare Stories Approved Update": { main: [[conn("Update Stories Approved")]] },
    "Update Stories Approved": {
      main: [[conn("Converge Before Slack Update")], [conn("Respond 502 Upstream Error")]],
    },
    "Prepare Stories Rejection Update": { main: [[conn("Update Stories Rejected")]] },
    "Update Stories Rejected": {
      main: [[conn("Converge Before Slack Update")], [conn("Respond 502 Upstream Error")]],
    },
    "Converge Before Slack Update": { main: [[conn("Build Slack Message Update")]] },
    "Build Slack Message Update": { main: [[conn("Update Slack Card (chat.update)")]] },
    "Update Slack Card (chat.update)": {
      main: [[conn("IF Slack Update OK?")], [conn("Respond 502 Upstream Error")]],
    },
    "IF Slack Update OK?": {
      main: [[conn("Respond 200 Decision Recorded")], [conn("Respond 502 Upstream Error")]],
    },
  };

  return {
    name: "Scaler AI Trend Radar - Slack Approval Handler",
    nodes,
    connections,
    pinData: {},
    settings: {
      executionOrder: "v1",
      timezone: "Asia/Kolkata",
      saveExecutionProgress: true,
      saveManualExecutions: true,
      callerPolicy: "workflowsFromSameOwner",
    },
    active: false,
    meta: { templateCredsSetupCompleted: false },
    tags: [{ name: "trend-radar" }, { name: "slack-approval" }],
  };
}

mkdirSync(path.join(REPO_ROOT, "workflows"), { recursive: true });
writeFileSync(
  path.join(REPO_ROOT, "workflows/daily-trend-radar.json"),
  JSON.stringify(buildWorkflowA(), null, 2) + "\n",
  "utf8"
);
writeFileSync(
  path.join(REPO_ROOT, "workflows/slack-approval-handler.json"),
  JSON.stringify(buildWorkflowB(), null, 2) + "\n",
  "utf8"
);

console.log("Generated workflows/daily-trend-radar.json and workflows/slack-approval-handler.json");
