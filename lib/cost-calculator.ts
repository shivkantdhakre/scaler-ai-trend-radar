import type { CostConfig } from "./types.js";

export interface CostCalculationResult {
  model_id: string;
  tier: "global" | "non_global";
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
  exceeds_daily_alert_threshold: boolean;
}

export function calculateGeminiCost(
  inputTokens: number,
  outputTokens: number,
  costConfig: CostConfig,
  modelIdOverride?: string
): CostCalculationResult {
  const safeIn = Number.isFinite(inputTokens) && inputTokens >= 0 ? inputTokens : 0;
  const safeOut = Number.isFinite(outputTokens) && outputTokens >= 0 ? outputTokens : 0;
  const effectiveModelId = modelIdOverride || costConfig.model_id;
  const rates =
    costConfig.model_rates_per_1m_tokens?.[effectiveModelId]?.[costConfig.active_tier] ??
    costConfig.rates_per_1m_tokens[costConfig.active_tier];

  const inputCost = (safeIn / 1_000_000) * rates.input_usd;
  const outputCost = (safeOut / 1_000_000) * rates.output_usd;
  const totalUsd = Number((inputCost + outputCost).toFixed(6));

  return {
    model_id: effectiveModelId,
    tier: costConfig.active_tier,
    input_tokens: safeIn,
    output_tokens: safeOut,
    estimated_cost_usd: totalUsd,
    exceeds_daily_alert_threshold: totalUsd > costConfig.controls.daily_cost_alert_threshold_usd,
  };
}
