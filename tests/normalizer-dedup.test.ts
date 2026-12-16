import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  deduplicateStories,
  evaluateDeterministicPreFilter,
  selectTopCandidates,
} from "../lib/filtering-dedup.js";
import {
  canonicalizeUrl,
  extractExplicitEventDate,
  generateStoryId,
  generateTitleKey,
  normalizeFeedItem,
  parseDateSafe,
  stripHtml,
} from "../lib/rss-normalizer.js";
import type { EditorialPolicy, NormalizedStory, ScoringRubric } from "../lib/types.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const policy = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "config/editorial-policy.json"), "utf8")
) as EditorialPolicy;
const rubric = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "config/scoring-rubric.json"), "utf8")
) as ScoringRubric;
const fixtureData = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "test-fixtures/rss/sample-10-stories.json"), "utf8")
) as {
  reference_now_iso: string;
  items: Array<{
    fixture_case: string;
    expected_prefilter: string;
    source: { id: string; name: string; type: string; priority: number };
    raw_item: Record<string, unknown>;
  }>;
};
const recentSheetData = JSON.parse(
  readFileSync(path.join(REPO_ROOT, "test-fixtures/rss/recent-sheets-stories.json"), "utf8")
) as {
  rows: Array<{ story_id: string; title?: string; created_at?: string }>;
};

describe("RSS normalizer utilities", () => {
  it("strips HTML tags, scripts, styles, and decodes entities safely", () => {
    const raw =
      '<style>.x{color:red}</style><script>alert(1)</script><p>Hello &amp; welcome to <b>OpenAI&#39;s</b> SDK &mdash; v2!</p>';
    assert.equal(stripHtml(raw), "Hello & welcome to OpenAI's SDK - v2!");
  });

  it("canonicalizes URLs by lowercasing host, removing fragments and tracking params, and trimming trailing slashes", () => {
    const dirty =
      "HTTPS://OpenAI.COM:443/index/structured-outputs-v2/?utm_source=rss&utm_medium=feed&fbclid=xyz&gclid=123&ref=home&source=daily&keep=1#section";
    assert.equal(
      canonicalizeUrl(dirty),
      "https://openai.com/index/structured-outputs-v2?keep=1"
    );
    assert.equal(canonicalizeUrl("javascript:alert(1)"), null);
    assert.equal(canonicalizeUrl("https://example.com/"), "https://example.com/");
  });

  it("produces identical SHA-256 story_id for tracking-variant URLs", () => {
    const urlA = canonicalizeUrl("https://OpenAI.com/index/structured-outputs-v2/?utm_source=rss#top")!;
    const urlB = canonicalizeUrl("https://openai.com/index/structured-outputs-v2?gclid=EAI&utm_campaign=daily")!;
    assert.equal(urlA, urlB);
    assert.equal(generateStoryId(urlA), generateStoryId(urlB));
    assert.match(generateStoryId(urlA), /^[a-f0-9]{64}$/);
  });

  it("parses valid dates and explicitly rejects missing or invalid dates", () => {
    assert.equal(parseDateSafe("Tue, 15 Dec 2026 21:00:00 GMT").valid, true);
    assert.equal(parseDateSafe("2026-12-16T00:30:00Z").iso, "2026-12-16T00:30:00.000Z");

    const invalid = parseDateSafe("not-a-valid-date");
    assert.equal(invalid.valid, false);
    assert.equal(invalid.iso, null);
    assert.equal(invalid.error, "unparseable_date");

    const missing = parseDateSafe(undefined);
    assert.equal(missing.valid, false);
    assert.equal(missing.error, "missing_date");
  });

  it("normalizes Atom link objects and preserves null event_date when absent", () => {
    const normalized = normalizeFeedItem(
      {
        title: "Atom Test Entry — New Tool",
        link: [{ rel: "self", href: "https://simonwillison.net/atom/" }, { rel: "alternate", href: "https://simonwillison.net/2026/Dec/15/tool/?utm_source=atom" }],
        updated: "2026-12-16T01:00:00Z",
        summary: "A concise engineering note with no explicit release date string.",
        author: { name: "Simon Willison" },
      },
      { id: "simon_willison", name: "Simon Willison's Weblog", type: "independent_technical_commentary", priority: 2 },
      "2026-12-16T03:00:00.000Z"
    );

    assert.equal(normalized.canonical_url, "https://simonwillison.net/2026/Dec/15/tool");
    assert.equal(normalized.event_date, null);
    assert.equal(normalized.author, "Simon Willison");
  });

  it("extracts Month DD, YYYY event_date accurately in UTC without local-timezone day shift", () => {
    assert.equal(extractExplicitEventDate("Released on December 16, 2026 with SDK updates."), "2026-12-16");
    assert.equal(extractExplicitEventDate("Launched Jan 1, 2026 for all builders."), "2026-01-01");
    assert.equal(extractExplicitEventDate("Announced 2026-12-16 in the developer changelog."), "2026-12-16");
    assert.equal(extractExplicitEventDate("Published on February 30, 2026"), null);
    assert.equal(stripHtml("<p>Hello world</p>", 2), "He");
  });

  it("prefers http(s) URL from guid when Atom id is a non-HTTP tag URI", () => {
    const normalized = normalizeFeedItem(
      {
        title: "Atom Tag ID Fallback Test",
        id: "tag:example.org,2026:entry-42",
        guid: "https://example.org/blog/entry-42/?utm_source=atom",
        isoDate: "2026-12-16T01:00:00Z",
        summary: "Testing fallback URL extraction.",
      },
      { id: "simon_willison", name: "Simon Willison's Weblog", type: "independent_technical_commentary", priority: 2 },
      "2026-12-16T03:00:00.000Z"
    );
    assert.equal(normalized.canonical_url, "https://example.org/blog/entry-42");
  });
});

describe("Deterministic pre-filtering and deduplication across 10-story fixtures", () => {
  it("filters funding, corporate acquisition, stock-market, and >48h stale items while allowing technical-release exceptions", () => {
    const normalizedAll = fixtureData.items.map((entry) =>
      normalizeFeedItem(entry.raw_item, entry.source, fixtureData.reference_now_iso)
    );

    const results = normalizedAll.map((story, idx) => ({
      caseName: fixtureData.items[idx].fixture_case,
      decision: evaluateDeterministicPreFilter(story, policy, rubric, fixtureData.reference_now_iso),
      story,
    }));

    const byCase = new Map(results.map((r) => [r.caseName, r]));

    assert.equal(byCase.get("1_recent_llm_api_release")?.decision.keep, true);
    assert.equal(byCase.get("2_new_open_source_ai_framework")?.decision.keep, true);
    assert.equal(byCase.get("3_practical_research_preprint")?.decision.keep, true);
    assert.equal(byCase.get("4_funding_announcement_reject")?.decision.keep, false);
    assert.equal(byCase.get("4_funding_announcement_reject")?.decision.category, "funding_or_finance");
    assert.equal(byCase.get("5_acquisition_corporate_reject")?.decision.keep, false);
    assert.equal(byCase.get("5_acquisition_corporate_reject")?.decision.category, "acquisition_or_corporate");
    assert.equal(byCase.get("6_stock_market_news_reject")?.decision.keep, false);
    assert.equal(byCase.get("6_stock_market_news_reject")?.decision.category, "financial_market_news");
    assert.equal(byCase.get("7_stale_story_over_48h_reject")?.decision.keep, false);
    assert.equal(byCase.get("7_stale_story_over_48h_reject")?.decision.category, "stale_story");
    assert.equal(byCase.get("8_duplicate_canonical_url_retain_one")?.decision.keep, true);
    assert.equal(byCase.get("9_generic_opinion_no_evidence_reject")?.decision.keep, true);
    assert.equal(byCase.get("10_developer_ai_tool_release_eligible")?.decision.keep, true);

    // Exception path: acquisition title that announces an actual open-source release
    const exceptionStory = normalizeFeedItem(
      {
        title: "Vendor Acquires InferenceLab and Releases Open-Source Apache 2.0 Inference Engine",
        link: "https://example.com/acquires-and-open-sources-engine",
        isoDate: "2026-12-16T01:00:00.000Z",
        summary: "Includes Apache 2.0 model weights and CLI tool on github.com/example/engine.",
      },
      { id: "huggingface_blog", name: "Hugging Face Blog", type: "primary_ecosystem", priority: 1 },
      fixtureData.reference_now_iso
    );
    const exceptionCheck = evaluateDeterministicPreFilter(
      exceptionStory,
      policy,
      rubric,
      fixtureData.reference_now_iso
    );
    assert.equal(exceptionCheck.keep, true);
  });

  it("deduplicates current-run canonical URLs, title keys, and 30-day Sheets history while retaining strongest source", () => {
    const kept = fixtureData.items
      .map((entry) => normalizeFeedItem(entry.raw_item, entry.source, fixtureData.reference_now_iso))
      .filter((story) =>
        evaluateDeterministicPreFilter(story, policy, rubric, fixtureData.reference_now_iso).keep
      );

    // Add a second title-only duplicate and a recent-sheet duplicate + an expired-sheet row
    const titleDuplicate: NormalizedStory = normalizeFeedItem(
      {
        title: "smol-eval: Open-Source Apache 2.0 Evaluation Harness for RAG and Tool-Using Agents!",
        link: "https://mirror.example.org/smol-eval-repost",
        isoDate: "2026-12-15T22:00:00.000Z",
        summary: "Syndicated repost.",
      },
      { id: "nvidia_blog", name: "NVIDIA Blog", type: "primary_infrastructure", priority: 2 },
      fixtureData.reference_now_iso
    );

    const oldSheetStory: NormalizedStory = normalizeFeedItem(
      {
        title: "Old Story Outside 30 Day Lookback",
        link: "https://example.com/old-revisited",
        isoDate: "2026-12-16T02:00:00.000Z",
        summary: "Fresh technical release whose title matches an entry older than 30 days.",
      },
      { id: "aws_ml_blog", name: "AWS Machine Learning Blog", type: "primary_engineering", priority: 2 },
      fixtureData.reference_now_iso
    );

    const recentSheetDuplicate: NormalizedStory = normalizeFeedItem(
      {
        title: "Previously Evaluated Story Within 30 Days",
        link: "https://example.com/previously-evaluated-alt-url",
        isoDate: "2026-12-16T02:00:00.000Z",
        summary: "Should be dropped by cross-run title_key check.",
      },
      { id: "aws_ml_blog", name: "AWS Machine Learning Blog", type: "primary_engineering", priority: 2 },
      fixtureData.reference_now_iso
    );

    const dedup = deduplicateStories(
      [...kept, titleDuplicate, oldSheetStory, recentSheetDuplicate],
      recentSheetData.rows,
      policy.collection.dedup_lookback_days,
      fixtureData.reference_now_iso
    );

    assert.equal(dedup.currentRunDuplicatesRemoved, 2);
    assert.equal(dedup.crossRunDuplicatesRemoved, 1);

    const openaiKept = dedup.uniqueStories.find((s) => s.source_id === "openai_news");
    assert.ok(openaiKept);
    assert.equal(openaiKept.duplicate_count, 1);
    assert.deepEqual(openaiKept.duplicate_sources, ["Simon Willison's Weblog"]);

    const hfKept = dedup.uniqueStories.find((s) => s.source_id === "huggingface_blog");
    assert.ok(hfKept);
    assert.equal(hfKept.duplicate_count, 1);
    assert.deepEqual(hfKept.duplicate_sources, ["NVIDIA Blog"]);

    // Verify 30-day expired item was NOT dropped
    assert.ok(dedup.uniqueStories.some((s) => s.story_id === oldSheetStory.story_id));

    // Verify shortlist cap
    const shortlisted = selectTopCandidates(dedup.uniqueStories, 3);
    assert.equal(shortlisted.length, 3);
    assert.equal(generateTitleKey("Hello, World! (v2)"), "hello world v2");
  });
});
