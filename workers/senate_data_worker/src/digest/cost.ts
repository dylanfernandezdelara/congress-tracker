import type { Env } from "../config";
import { approxTokens } from "./bill-text-parse";
import { budgetLeft } from "./budget";
import type { DigestModel } from "./models";
import type { DigestMessages } from "./prompt";

/** Reasoning plus the JSON answer, per request (Luna at high effort runs 2–5k); summary estimates assume this much. */
const ESTIMATED_OUTPUT_TOKENS = 4_000;

/**
 * Upper-end estimate of what some requests will be charged: every prompt token, plus a full reasoning-and-answer
 * budget per request (capped by the model's output limit; `outputTokens` overrides the budget). Batches and direct
 * calls use the same formula.
 */
export function estimateCost(
  model: DigestModel,
  requests: DigestMessages[],
  api: "batch" | "direct",
  outputTokens = ESTIMATED_OUTPUT_TOKENS
): number {
  const price = api === "batch" ? (model.batchPrice ?? model.price) : model.price;
  const input = requests.reduce((n, r) => n + approxTokens(r.system) + approxTokens(r.user), 0);
  const output = requests.length * Math.min(outputTokens, model.maxTokens);
  return Math.round(((input * price.input + output * price.output) / 1e6) * 1e6) / 1e6;
}

/** The day's budget cannot cover the next paid call. Not the bill's fault and not the model's: it waits for tomorrow. */
export class BudgetShort extends Error {
  constructor(
    readonly left: number,
    readonly needs: number
  ) {
    super(`budget: $${Math.max(0, left).toFixed(3)} left, needs ~$${needs.toFixed(3)}`);
    this.name = "BudgetShort";
  }
}

/**
 * Checked before every paid direct call (a first try, the retry, each slice of long-bill parts, each
 * combine): throws BudgetShort when the day's remaining budget is below the calls' estimate.
 */
export async function ensureBudget(env: Env, model: DigestModel, requests: DigestMessages[]): Promise<void> {
  const needs = estimateCost(model, requests, "direct");
  const left = await budgetLeft(env);
  if (left < needs) throw new BudgetShort(left, needs);
}
