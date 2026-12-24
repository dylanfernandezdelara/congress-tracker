import type { Env } from "../config";

/** A model on OpenRouter, and how to call it. */
export interface DigestModel {
  id: string;
  /** Reasoning settings passed through to the provider. Unset: the model's own default. */
  reasoning?: { effort: "low" | "medium" | "high" };
  temperature?: number;
  /** Ask the provider for a JSON object reply (eval judges; summaries parse their JSON leniently). */
  json?: boolean;
  /** Output budget; reasoning models spend part of it thinking before the JSON answer. */
  maxTokens: number;
  /** Normal-API price per million tokens, for checking the budget before a call. */
  price: { input: number; output: number };
  /** Batch API price per million tokens. Unset: OpenRouter has no batch variant, so every summary is a direct call. */
  batchPrice?: { input: number; output: number };
}

/**
 * Call settings per model id. Prices are OpenRouter's (free /api/v1/models endpoint, 2026-12-24; batch prices from the
 * `:batch` variants). A model not listed here still works: direct calls only, budgeted at the fallback price.
 */
const SETTINGS: Record<string, Omit<DigestModel, "id">> = {
  "openai/gpt-6-luna": { reasoning: { effort: "high" }, maxTokens: 12_000, price: { input: 0.1, output: 0.5 }, batchPrice: { input: 0.05, output: 0.25 } },
  // Candidates to replace it. 32k output, as in the eval rounds: smaller caps returned empty replies.
  "anthropic/claude-haiku-5.5": { maxTokens: 32_000, price: { input: 0.1, output: 0.5 }, batchPrice: { input: 0.05, output: 0.25 } },
  "google/gemini-helium": { maxTokens: 32_000, price: { input: 1.5, output: 7.5 }, batchPrice: { input: 0.75, output: 3.75 } },
  "meta/muse-ember-1.1": { maxTokens: 32_000, price: { input: 0.07, output: 0.35 } },
};
const UNLISTED: Omit<DigestModel, "id"> = { maxTokens: 32_000, price: { input: 2, output: 10 } };

/** The one model that writes every bill summary: `DIGEST_MODEL` (wrangler.toml [vars]), an OpenRouter id. No default. */
export function digestModel(env: Env): DigestModel {
  const id = env.DIGEST_MODEL?.trim();
  if (!id) throw new Error("DIGEST_MODEL is not set");
  return { id, ...(SETTINGS[id] ?? UNLISTED) };
}
