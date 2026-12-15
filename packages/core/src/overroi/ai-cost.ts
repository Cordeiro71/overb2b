/**
 * OpenRouter / OpenAI-compatible usage cost calculation in USD micros (1 USD = 1_000_000 micros).
 * Mirrors OverIntel's `ai-cost.ts` contract so `chargeAi` reports exact OpenRouter spend
 * (including BYOK upstream inference costs) and falls back cleanly to a pricing table.
 */

export interface RawCompletionUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  /** OpenRouter exact billed USD cost when `usage: { include: true }` is sent. */
  cost?: number;
  is_byok?: boolean;
  cost_details?: {
    upstream_inference_cost?: number;
  };
}

/** USD per 1 million tokens (input / output) for fallback calculation when provider omits `usage.cost`. */
const FALLBACK_PRICING_PER_1M: Array<{ match: RegExp; inputUsd: number; outputUsd: number }> = [
  { match: /gemini-2\.5-flash-lite|gemini-2\.0-flash-lite/i, inputUsd: 0.1, outputUsd: 0.4 },
  { match: /gemini-2\.5-flash|gemini-2\.0-flash/i, inputUsd: 0.3, outputUsd: 2.5 },
  { match: /gemini-2\.5-pro|gemini-3/i, inputUsd: 1.25, outputUsd: 10.0 },
  { match: /gpt-4o-mini|gpt-4\.1-mini|gpt-5-mini/i, inputUsd: 0.15, outputUsd: 0.6 },
  { match: /gpt-4o|gpt-4\.1|gpt-5/i, inputUsd: 2.5, outputUsd: 10.0 },
  { match: /claude-3\.5-haiku|claude-haiku/i, inputUsd: 0.8, outputUsd: 4.0 },
  { match: /claude-3\.7-sonnet|claude-sonnet|claude-4/i, inputUsd: 3.0, outputUsd: 15.0 },
  { match: /deepseek-chat|deepseek-v3/i, inputUsd: 0.27, outputUsd: 1.1 },
  { match: /deepseek-r1|deepseek-reasoner/i, inputUsd: 0.55, outputUsd: 2.19 },
  { match: /llama-3\.3|llama-3\.1/i, inputUsd: 0.18, outputUsd: 0.3 },
];

const DEFAULT_FALLBACK_PRICE = { inputUsd: 0.5, outputUsd: 2.0 };

export function usdToMicros(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  return Math.max(1, Math.floor(usd * 1_000_000 + 0.5));
}

export function calculateAiCostMicros(
  model: string,
  inputTokens: number,
  outputTokens: number,
  rawUsage?: RawCompletionUsage | null,
): number {
  if (rawUsage && typeof rawUsage.cost === 'number' && Number.isFinite(rawUsage.cost) && rawUsage.cost >= 0) {
    let totalUsd = rawUsage.cost;
    if (
      rawUsage.is_byok === true &&
      typeof rawUsage.cost_details?.upstream_inference_cost === 'number' &&
      Number.isFinite(rawUsage.cost_details.upstream_inference_cost) &&
      rawUsage.cost_details.upstream_inference_cost > 0
    ) {
      totalUsd += rawUsage.cost_details.upstream_inference_cost;
    }
    if (totalUsd > 0) {
      return usdToMicros(totalUsd);
    }
  }

  const safeIn = Math.max(0, Number(inputTokens) || 0);
  const safeOut = Math.max(0, Number(outputTokens) || 0);
  if (safeIn === 0 && safeOut === 0) return 0;

  const entry =
    FALLBACK_PRICING_PER_1M.find((p) => p.match.test(model)) ?? DEFAULT_FALLBACK_PRICE;

  const estimatedUsd = (safeIn / 1_000_000) * entry.inputUsd + (safeOut / 1_000_000) * entry.outputUsd;
  return usdToMicros(estimatedUsd);
}
