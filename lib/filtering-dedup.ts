import type { EditorialPolicy, NormalizedStory, ScoringRubric } from "./types.js";

export interface FreshnessResult {
  age_hours: number;
  freshness_points: number;
  is_stale: boolean;
}

export interface PreFilterDecision {
  keep: boolean;
  reason: string | null;
  category: string | null;
  freshness: FreshnessResult | null;
}

export interface RecentSheetStoryRow {
  story_id: string;
  title?: string;
  title_key?: string;
  created_at?: string;
  published_at?: string;
}

export interface DeduplicationResult {
  uniqueStories: NormalizedStory[];
  currentRunDuplicatesRemoved: number;
  crossRunDuplicatesRemoved: number;
  totalDuplicatesRemoved: number;
}

export function computeFreshness(
  publishedAtIso: string,
  referenceNowIso: string,
  rubric: ScoringRubric,
  freshnessWindowHours: number
): FreshnessResult {
  const pubMs = Date.parse(publishedAtIso);
  const nowMs = Date.parse(referenceNowIso);
  const rawHours = (nowMs - pubMs) / (1000 * 60 * 60);
  const ageHours = Math.max(0, Math.round(rawHours * 100) / 100);

  if (!Number.isFinite(ageHours) || rawHours > freshnessWindowHours) {
    return {
      age_hours: Number.isFinite(ageHours) ? ageHours : freshnessWindowHours + 1,
      freshness_points: 0,
      is_stale: true,
    };
  }

  for (const band of rubric.freshness_bands) {
    const minOk =
      band.min_hours_inclusive !== undefined
        ? ageHours >= band.min_hours_inclusive
        : band.min_hours_exclusive !== undefined
          ? ageHours > band.min_hours_exclusive
          : true;
    const maxOk =
      band.max_hours_inclusive === null ? true : ageHours <= band.max_hours_inclusive;
    if (minOk && maxOk) {
      return {
        age_hours: ageHours,
        freshness_points: band.points,
        is_stale: !band.eligible,
      };
    }
  }

  return { age_hours: ageHours, freshness_points: 0, is_stale: true };
}

export function evaluateDeterministicPreFilter(
  story: NormalizedStory,
  policy: EditorialPolicy,
  rubric: ScoringRubric,
  referenceNowIso: string
): PreFilterDecision {
  if (!story.title || story.title.trim().length < 4) {
    return { keep: false, reason: "missing_title", category: "missing_data", freshness: null };
  }
  if (!story.canonical_url) {
    return { keep: false, reason: "missing_or_invalid_url", category: "missing_data", freshness: null };
  }
  if (!story.date_valid || !story.published_at) {
    return {
      keep: false,
      reason: story.date_error ?? "invalid_date",
      category: "invalid_date",
      freshness: null,
    };
  }

  const freshness = computeFreshness(
    story.published_at,
    referenceNowIso,
    rubric,
    policy.collection.freshness_window_hours
  );
  if (freshness.is_stale) {
    return {
      keep: false,
      reason: `stale_article_age_${freshness.age_hours}h_exceeds_${policy.collection.freshness_window_hours}h`,
      category: "stale_story",
      freshness,
    };
  }

  const haystack = `${story.title} ${story.summary}`.toLowerCase();
  const hasTechnicalReleaseException =
    policy.deterministic_exclusion_rules.technical_release_exception_terms.some((term) =>
      haystack.includes(term.toLowerCase())
    );

  for (const rule of policy.deterministic_exclusion_rules.hard_exclude_patterns) {
    const matched = rule.patterns.some((pattern) => new RegExp(pattern, "i").test(haystack));
    if (matched) {
      if (rule.allow_technical_release_exception && hasTechnicalReleaseException) {
        continue;
      }
      return {
        keep: false,
        reason: `deterministic_exclusion_${rule.category}`,
        category: rule.category,
        freshness,
      };
    }
  }

  return {
    keep: true,
    reason: null,
    category: null,
    freshness,
  };
}

function isStrongerStory(candidate: NormalizedStory, existing: NormalizedStory): boolean {
  if (candidate.source_priority !== existing.source_priority) {
    return candidate.source_priority < existing.source_priority;
  }
  const candMs = candidate.published_at ? Date.parse(candidate.published_at) : 0;
  const existMs = existing.published_at ? Date.parse(existing.published_at) : 0;
  if (candMs !== existMs) {
    return candMs > existMs;
  }
  return candidate.summary.length > existing.summary.length;
}

export function deduplicateStories(
  stories: NormalizedStory[],
  recentSheetRows: RecentSheetStoryRow[],
  dedupLookbackDays: number,
  referenceNowIso: string
): DeduplicationResult {
  const byStoryId = new Map<string, NormalizedStory>();
  let currentRunDuplicatesRemoved = 0;

  // Step 1: Deduplicate current run by canonical URL / story_id
  for (const item of stories) {
    const story: NormalizedStory = {
      ...item,
      duplicate_sources: [...item.duplicate_sources],
    };
    const existing = byStoryId.get(story.story_id);
    if (!existing) {
      byStoryId.set(story.story_id, story);
      continue;
    }

    currentRunDuplicatesRemoved += 1;
    if (isStrongerStory(story, existing)) {
      const mergedDupes = Array.from(
        new Set([...existing.duplicate_sources, ...story.duplicate_sources, existing.source_name])
      ).filter((name) => name !== story.source_name);
      story.duplicate_sources = mergedDupes;
      story.duplicate_count = existing.duplicate_count + story.duplicate_count + 1;
      byStoryId.set(story.story_id, story);
    } else {
      if (story.source_name !== existing.source_name && !existing.duplicate_sources.includes(story.source_name)) {
        existing.duplicate_sources.push(story.source_name);
      }
      existing.duplicate_count += story.duplicate_count + 1;
    }
  }

  // Step 2: Deduplicate current run by normalized title_key
  const byTitleKey = new Map<string, NormalizedStory>();
  for (const story of byStoryId.values()) {
    const key = story.title_key || story.story_id;
    const existing = byTitleKey.get(key);
    if (!existing) {
      byTitleKey.set(key, story);
      continue;
    }

    currentRunDuplicatesRemoved += 1;
    if (isStrongerStory(story, existing)) {
      const mergedDupes = Array.from(
        new Set([...existing.duplicate_sources, ...story.duplicate_sources, existing.source_name])
      ).filter((name) => name !== story.source_name);
      story.duplicate_sources = mergedDupes;
      story.duplicate_count = existing.duplicate_count + story.duplicate_count + 1;
      byTitleKey.set(key, story);
    } else {
      if (story.source_name !== existing.source_name && !existing.duplicate_sources.includes(story.source_name)) {
        existing.duplicate_sources.push(story.source_name);
      }
      existing.duplicate_count += story.duplicate_count + 1;
    }
  }

  // Step 3: Filter out stories already recorded in Stories sheet within lookback window
  const cutoffMs = Date.parse(referenceNowIso) - dedupLookbackDays * 24 * 60 * 60 * 1000;
  const seenRecentIds = new Set<string>();
  const seenRecentTitleKeys = new Set<string>();

  for (const row of recentSheetRows) {
    const rowDateStr = row.created_at || row.published_at;
    if (rowDateStr) {
      const rowMs = Date.parse(rowDateStr);
      if (Number.isFinite(rowMs) && rowMs < cutoffMs) {
        continue;
      }
    }
    if (row.story_id) {
      seenRecentIds.add(row.story_id.trim());
    }
    if (row.title_key) {
      seenRecentTitleKeys.add(row.title_key.trim());
    } else if (row.title) {
      const normalized = row.title
        .normalize("NFKC")
        .toLowerCase()
        .replace(/['’"`]/g, "")
        .replace(/[^a-z0-9\s]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (normalized) seenRecentTitleKeys.add(normalized);
    }
  }

  const uniqueStories: NormalizedStory[] = [];
  let crossRunDuplicatesRemoved = 0;

  for (const story of byTitleKey.values()) {
    if (seenRecentIds.has(story.story_id) || (story.title_key && seenRecentTitleKeys.has(story.title_key))) {
      crossRunDuplicatesRemoved += 1;
      continue;
    }
    uniqueStories.push(story);
  }

  return {
    uniqueStories,
    currentRunDuplicatesRemoved,
    crossRunDuplicatesRemoved,
    totalDuplicatesRemoved: currentRunDuplicatesRemoved + crossRunDuplicatesRemoved,
  };
}

export function selectTopCandidates(
  stories: NormalizedStory[],
  maxCandidates: number
): NormalizedStory[] {
  return [...stories]
    .sort((a, b) => {
      if (a.source_priority !== b.source_priority) {
        return a.source_priority - b.source_priority;
      }
      const aMs = a.published_at ? Date.parse(a.published_at) : 0;
      const bMs = b.published_at ? Date.parse(b.published_at) : 0;
      if (aMs !== bMs) {
        return bMs - aMs;
      }
      return a.story_id.localeCompare(b.story_id);
    })
    .slice(0, maxCandidates);
}
