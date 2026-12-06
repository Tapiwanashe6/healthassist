import "server-only";
import { z } from "zod";

/**
 * AI settings (D27, D30). Server-only; read per call so a missing key only
 * affects the AI feature. `AI_PROVIDER=mock` uses a deterministic test model
 * (CI and end-to-end tests): no network, no key, and every reply is labelled.
 */
const schema = z.object({
  AI_PROVIDER: z.enum(["openai", "mock"]).default("openai"),
  OPENAI_API_KEY: z.string().min(20).optional(),
  // A pinned snapshot keeps behaviour and evaluations reproducible (D27).
  OPENAI_MODEL: z.string().min(3).default("gpt-5.4-mini-2026-03-17"),
  AI_DAILY_BUDGET_USD: z.coerce.number().positive().default(5),
  // Prices per million tokens. Placeholders: set them to your contract prices.
  AI_PRICE_INPUT_PER_MTOK_USD: z.coerce.number().nonnegative().default(0.75),
  AI_PRICE_OUTPUT_PER_MTOK_USD: z.coerce.number().nonnegative().default(4.5),
  // D28: Kinyarwanda conversations stay off until a native-speaking clinician
  // has reviewed the prompts and red-flag rules. Never enable in production.
  AI_KINYARWANDA_ENABLED: z.enum(["true", "false"]).default("false"),
});

export type AiConfig = z.infer<typeof schema> & { kinyarwanda: boolean };

export function aiConfig(): AiConfig {
  const parsed = schema.parse({
    AI_PROVIDER: process.env.AI_PROVIDER || undefined,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY || undefined,
    OPENAI_MODEL: process.env.OPENAI_MODEL || undefined,
    AI_DAILY_BUDGET_USD: process.env.AI_DAILY_BUDGET_USD || undefined,
    AI_PRICE_INPUT_PER_MTOK_USD: process.env.AI_PRICE_INPUT_PER_MTOK_USD || undefined,
    AI_PRICE_OUTPUT_PER_MTOK_USD: process.env.AI_PRICE_OUTPUT_PER_MTOK_USD || undefined,
    AI_KINYARWANDA_ENABLED: process.env.AI_KINYARWANDA_ENABLED || undefined,
  });
  return {
    ...parsed,
    kinyarwanda:
      parsed.AI_KINYARWANDA_ENABLED === "true" && process.env.VERCEL_ENV !== "production",
  };
}

/** Cost in micro-dollars (integer) for the usage ledger. */
export function costMicroUsd(config: AiConfig, inputTokens: number, outputTokens: number) {
  return Math.round(
    inputTokens * config.AI_PRICE_INPUT_PER_MTOK_USD +
      outputTokens * config.AI_PRICE_OUTPUT_PER_MTOK_USD,
  );
}
