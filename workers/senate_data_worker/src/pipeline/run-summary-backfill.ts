import { DIGEST_BACKFILL_BUDGET_SHARE, DIGEST_BATCH_BILLS_PER_RUN, DIGEST_REWRITES_PER_RUN } from "../constants";
import type { Env } from "../config";
import { congressNumber } from "../config";
import { countCurrentSummaries, enqueueDigestJobs, selectBackfillSiteBills } from "../d1/digest-jobs";
import { getPipelineState, setPipelineState } from "../d1/pipeline-state";
import { dailyBudget } from "../digest/budget";
import { digestModel } from "../digest/models";
import { fetchUpdatedBillsPage } from "../sources/updated-bills";

/** Tokens one summary uses, at a price per million: matches what a batch cost in production ($0.035 for 40 bills). */
const costPerBill = (price: { input: number; output: number }) => (8_000 * price.input + 2_000 * price.output) / 1e6;

/** What `rest` first summaries (batched when the model can be) and `matters` direct ones should cost. */
function backfillCost(env: Env, rest: number, matters: number): number {
  const model = digestModel(env);
  return rest * costPerBill(model.batchPrice ?? model.price) + matters * costPerBill(model.price);
}

export const BACKFILL_CURSOR_KEY = "digest_backfill_cursor";

/** Every bill of the Congress, walked a page per sweep run until done: by update day, with an offset inside the day. */
export interface BackfillCursor {
  congress: number;
  /** YYYY-MM-DD: the walk has passed every bill last updated before this day. */
  fromDay: string;
  offset: number;
  done: boolean;
  startedAt: string;
}

export interface BackfillPlan {
  scope: "site" | "congress";
  applied: boolean;
  bills: number;
  /** Bills that matter (written directly); the rest go to batches. Unknown for bills not yet on the site. */
  matters: number | null;
  estimatedUsd: number;
  /** At the current per-run caps and the backfill's share of the daily budget; -1 when the budget is 0. */
  estimatedDays: number;
  notes: string[];
}

function round(n: number, places = 2): number {
  return Math.round(n * 10 ** places) / 10 ** places;
}

/** Days to drain `rest` batch bills and `matters` direct ones at the sweep's hourly caps and the daily budget. */
function daysFor(env: Env, rest: number, matters: number): number {
  const byCaps = Math.max(rest / (DIGEST_BATCH_BILLS_PER_RUN * 24), matters / (DIGEST_REWRITES_PER_RUN * 24));
  const perDay = dailyBudget(env);
  if (perDay <= 0) return -1;
  const byBudget = backfillCost(env, rest, matters) / (perDay * DIGEST_BACKFILL_BUDGET_SHARE);
  return round(Math.max(byCaps, byBudget), 1);
}

/**
 * Summaries for bills written before the current writer. Dry run by default: it only counts and estimates.
 * - scope "site": bills already on the site without a current summary, queued now (the sweep writes them).
 * - scope "congress": every bill of the current Congress; the sweep walks Congress.gov a page per run.
 * Spend still goes through the sweep's daily budget and caps.
 */
export async function runSummaryBackfill(
  env: Env,
  options: { scope: "site" | "congress"; apply: boolean; limit?: number; now?: Date }
): Promise<BackfillPlan> {
  const congress = congressNumber(env);
  const site = await selectBackfillSiteBills(env.DB, congress);
  const notes: string[] = [];

  if (options.scope === "site") {
    const chosen = site.slice(0, options.limit ?? site.length);
    const matters = chosen.filter((b) => b.matters).length;
    const rest = chosen.length - matters;
    if (options.apply) await enqueueDigestJobs(env.DB, chosen, "new", (options.now ?? new Date()).toISOString(), "backfill");
    else notes.push("Dry run: nothing queued. Add apply=1 to queue these bills.");
    return {
      scope: "site",
      applied: options.apply,
      bills: chosen.length,
      matters,
      estimatedUsd: round(backfillCost(env, rest, matters)),
      estimatedDays: daysFor(env, rest, matters),
      notes,
    };
  }

  if (options.limit !== undefined) notes.push("limit applies to scope=site only; a Congress backfill walks every bill.");
  const apiKey = env.CONGRESS_API_KEY;
  if (!apiKey?.trim()) throw new Error("CONGRESS_API_KEY is required for a Congress backfill");
  const { total } = await fetchUpdatedBillsPage(apiKey, { congress, offset: 0, limit: 1 });
  // Bills already written by the current writer cost nothing.
  const bills = Math.max(0, (total ?? 0) - (await countCurrentSummaries(env.DB, congress)));
  // Bills that matter are the ones on the site with votes or actions; the rest of the Congress is mostly first summaries.
  const matters = site.filter((b) => b.matters).length;
  const rest = Math.max(0, bills - matters);
  notes.push(
    "Bills not yet on the site get a stub row and a first summary; bills that matter are written first.",
    `Backfill jobs go after new bills and use at most ${DIGEST_BACKFILL_BUDGET_SHARE * 100}% of the $${dailyBudget(env)}/day budget; raise DIGEST_DAILY_BUDGET_USD to go faster.`,
    "Every bill gets a title-only row on the site until its summary is written; the feed only lists recent activity."
  );
  if (options.apply) {
    const existing = await getPipelineState<BackfillCursor>(env.DB, BACKFILL_CURSOR_KEY);
    if (existing && !existing.done && existing.congress === congress) {
      notes.push(`Already running since ${existing.startedAt} (at offset ${existing.offset}).`);
    } else {
      await setPipelineState(env.DB, BACKFILL_CURSOR_KEY, {
        congress,
        fromDay: "2000-01-01",
        offset: 0,
        done: false,
        startedAt: (options.now ?? new Date()).toISOString(),
      } satisfies BackfillCursor);
    }
  } else {
    notes.push("Dry run: nothing started. Add apply=1 to start.");
  }
  return {
    scope: "congress",
    applied: options.apply,
    bills,
    matters,
    estimatedUsd: round(backfillCost(env, rest, matters)),
    estimatedDays: daysFor(env, rest, matters),
    notes,
  };
}
