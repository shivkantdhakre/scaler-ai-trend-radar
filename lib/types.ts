export interface SourceConfig {
  id: string;
  name: string;
  url: string;
  type: string;
  priority: number;
  enabled: boolean;
}

export interface HardExcludeRule {
  category: string;
  patterns: string[];
  allow_technical_release_exception: boolean;
}

export interface EditorialPolicy {
  version: string;
  timezone: string;
  schedule: {
    hour: number;
    minute: number;
    cron: string;
  };
  collection: {
    freshness_window_hours: number;
    dedup_lookback_days: number;
    per_source_item_cap: number;
    max_candidates_for_ai: number;
    summary_max_chars: number;
  };
  selection: {
    max_selected_stories: number;
    min_selection_score: number;
    strong_candidate_min_score: number;
    default_max_per_source: number;
    relax_source_diversity_when_fewer_sources: boolean;
    never_pad_below_threshold: boolean;
  };
  gemini: {
    model_id: string;
    endpoint: string;
    fallback_models?: Array<{
      model_id: string;
      endpoint: string;
    }>;
    temperature: number;
    max_output_tokens: number;
    max_repair_attempts: number;
    request_timeout_ms: number;
  };
  deterministic_exclusion_rules: {
    hard_exclude_patterns: HardExcludeRule[];
    technical_release_exception_terms: string[];
  };
}

export interface ScoringRubricCriterion {
  key: keyof ScoreBreakdown;
  label: string;
  max_score: number;
  description: string;
}

export interface FreshnessBand {
  label: string;
  min_hours_inclusive?: number;
  min_hours_exclusive?: number;
  max_hours_inclusive: number | null;
  points: number;
  eligible: boolean;
}

export interface ScoringRubric {
  version: string;
  total_max_score: number;
  score_sum_tolerance: number;
  criteria: ScoringRubricCriterion[];
  thresholds: {
    strong_candidate_min: number;
    eligible_candidate_min: number;
    reject_below: number;
  };
  freshness_bands: FreshnessBand[];
}

export interface CostConfig {
  version: string;
  model_id: string;
  currency: string;
  active_tier: "global" | "non_global";
  rates_per_1m_tokens: {
    global: { input_usd: number; output_usd: number };
    non_global: { input_usd: number; output_usd: number };
  };
  model_rates_per_1m_tokens?: Record<
    string,
    {
      global: { input_usd: number; output_usd: number };
      non_global: { input_usd: number; output_usd: number };
    }
  >;
  controls: {
    daily_cost_alert_threshold_usd: number;
    monthly_api_budget_reference_inr: number;
    recheck_pricing_and_taxes_note: string;
  };
}

export interface RawFeedItem {
  title?: unknown;
  link?: unknown;
  url?: unknown;
  id?: unknown;
  guid?: unknown;
  pubDate?: unknown;
  isoDate?: unknown;
  published?: unknown;
  updated?: unknown;
  "dc:date"?: unknown;
  contentSnippet?: unknown;
  summary?: unknown;
  description?: unknown;
  content?: unknown;
  "content:encoded"?: unknown;
  creator?: unknown;
  author?: unknown;
  "dc:creator"?: unknown;
}

export interface NormalizedStory {
  story_id: string;
  source_id: string;
  source_name: string;
  source_type: string;
  title: string;
  title_key: string;
  url: string;
  canonical_url: string;
  published_at: string | null;
  published_at_raw: string | null;
  date_valid: boolean;
  date_error: string | null;
  event_date: string | null;
  summary: string;
  content_excerpt: string;
  author: string | null;
  collected_at: string;
  source_priority: number;
  duplicate_sources: string[];
  duplicate_count: number;
}

export interface ScoreBreakdown {
  audience_relevance: number;
  practical_technical_usefulness: number;
  novelty_significance: number;
  source_credibility: number;
  freshness: number;
}

export interface GeminiEvaluationItem {
  story_id: string;
  decision: "selected" | "rejected";
  total_score: number;
  score_breakdown: ScoreBreakdown;
  topic_category: string;
  audience_relevance_reason: string;
  technical_significance: string;
  selection_reason: string | null;
  rejection_reason: string | null;
  evidence_limitations: string;
  published_at: string;
  event_date: string | null;
}

export interface GeminiSelectedStory {
  story_id: string;
  short_summary: string;
  why_scaler_should_post: string;
  linkedin_hook: string;
  instagram_caption: string;
  creative_idea: string;
  source_url: string;
}

export interface GeminiEvaluationResponse {
  evaluations: GeminiEvaluationItem[];
  selected_stories: GeminiSelectedStory[];
  aggregate_summary: {
    total_candidates: number;
    selected_count: number;
    rejected_count: number;
  };
}
