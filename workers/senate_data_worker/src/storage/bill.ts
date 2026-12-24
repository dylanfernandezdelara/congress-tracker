/**
 * One bill by id, whether or not it is in the feed, D1, or the current Congress.
 *
 * D1 alone answers only for bills the daily ingest keeps current. Everything else is read from Congress.gov on
 * demand and laid over what D1 has (summary, party splits): most stored bills outside the feed have no status row, or
 * one that stopped updating when they left it, and `votes` starts in April 2026, so D1 alone would say "no vote" about
 * bills that passed. Nothing here writes to D1 or queues a summary: a public GET must not be able to put bills in the
 * feed or spend the summary budget.
 */
import { formatBillQueryParam } from "../../../../shared/bill-id";
import type { BillResponse, FeedItem, FeedPassageVote, FeedUntalliedPassage } from "../../../../shared/feed-api-types";
import type { Env } from "../config";
import { EXECUTIVE_SIGNAL_LOOKBACK_DAYS } from "../constants";
import { getLifecycle } from "../d1/lifecycle";
import { billFactsFromActions } from "../digest/bill-facts";
import { parseLifecycleActions } from "../lifecycle/parse-actions";
import { lifecycleRowToApi } from "../lifecycle/to-api";
import { toProcessSummary } from "../process/derive-state";
import { parseCommitteeEvents } from "../process/parse-committee-source";
import { parseFloorActions } from "../process/parse-floor-actions";
import {
  fetchAllBillActions,
  fetchBillCommittees,
  fetchBillSummaryBundle,
  lookbackStartIso,
} from "../sources/congress-client";
import { HttpResponseError } from "../sources/http";
import type { BillRef } from "../types";
import { buildFeedItemsForBills } from "./feed";

export type BillLookup =
  | ({ status: "found" } & BillResponse)
  | { status: "not_found" }
  /** Congress.gov did not answer and D1 has nothing on the bill. */
  | { status: "unavailable" };

export interface BillLookupOptions {
  /** Origin for the edge-cache key; the zone purge after each ingest clears it. */
  origin: string;
  /** How long this caller waits for Congress.gov. A slower answer still fills the cache. */
  liveTimeoutMs: number;
  ctx?: Pick<ExecutionContext, "waitUntil">;
  cache?: Cache;
  now?: Date;
}

/** The daily ingest refreshes feed bills every 24 hours; one missed run still counts as current. */
const STATUS_CURRENT_MS = 48 * 3_600_000;
const STORED_CACHE_SECONDS = 60;
const LIVE_CACHE_SECONDS = 3600;
const NOT_FOUND_CACHE_SECONDS = 600;

/** The ingest shares this Congress.gov key (20,000 requests an hour): stop on-demand reads well before it runs out. */
const LIVE_MIN_RATELIMIT_REMAINING = 5000;
const LIVE_PAUSE_MS = 10 * 60_000;
let livePausedUntil = 0;

/** Workers' `caches.default`; undefined outside the Workers runtime (unit tests). */
export function edgeCache(): Cache | undefined {
  return (globalThis as { caches?: { default?: Cache } }).caches?.default;
}

function newestFirst<T extends { date: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.date.localeCompare(a.date));
}

function feedRow(ref: BillRef) {
  return {
    bill_congress: ref.congress,
    bill_type: ref.type,
    bill_number: ref.number,
    latest_passage_date: null,
    latest_activity_date: "",
  };
}

/** Same meaning as in the feed: passage, executive post, or introduction; never a committee step. */
function latestActivityDate(item: FeedItem): string {
  const dates = [
    ...item.passage_votes.map((vote) => vote.date),
    ...(item.untallied_passages ?? []).map((passage) => passage.date),
    ...(item.executive_signals ?? []).map((signal) => signal.posted_at),
    item.lifecycle?.introduced_date ?? "",
  ];
  return dates.reduce((latest, date) => (date > latest ? date : latest), "");
}

/** What D1 has. The item is assembled even for an unknown bill, so party splits and links are attached either way. */
async function loadStored(
  env: Env,
  ref: BillRef,
  now: Date
): Promise<{ item: FeedItem; known: boolean; current: boolean }> {
  const [[assembled], lifecycle] = await Promise.all([
    buildFeedItemsForBills(env, [feedRow(ref)], {
      now,
      executiveSince: lookbackStartIso(EXECUTIVE_SIGNAL_LOOKBACK_DAYS, now),
    }),
    getLifecycle(env.DB, ref.congress, ref.type, ref.number),
  ]);
  const item = { ...assembled!, latest_activity_date: latestActivityDate(assembled!) };
  return {
    item,
    known: Boolean(item.bill.title || item.digest || item.lifecycle || item.passage_votes.length),
    current: Boolean(
      item.bill.title &&
        lifecycle?.introduced_date &&
        now.getTime() - Date.parse(lifecycle.updated_at) < STATUS_CURRENT_MS
    ),
  };
}

async function fetchLiveSource(env: Env, ref: BillRef) {
  if (Date.now() < livePausedUntil) throw new Error("on-demand Congress.gov reads are paused");
  const [bundle, actions, { committees, rateLimitRemaining }] = await Promise.all([
    fetchBillSummaryBundle(env, ref),
    fetchAllBillActions(env, ref),
    fetchBillCommittees(env, ref),
  ]);
  if (rateLimitRemaining !== null && rateLimitRemaining < LIVE_MIN_RATELIMIT_REMAINING) {
    livePausedUntil = Date.now() + LIVE_PAUSE_MS;
    console.warn(JSON.stringify({ event: "bill_live_reads_paused", rateLimitRemaining }));
  }
  return { bundle, actions, committees };
}

/** Congress.gov's own record of the bill, laid over what D1 has. */
export function mergeLiveBill(
  stored: FeedItem,
  ref: BillRef,
  live: Awaited<ReturnType<typeof fetchLiveSource>>,
  now: Date
): FeedItem {
  const { bundle, actions, committees } = live;
  const key = { congress: ref.congress, billType: ref.type, billNumber: ref.number };

  const passageVotes: FeedPassageVote[] = [...stored.passage_votes];
  const untallied: FeedUntalliedPassage[] = [];
  for (const vote of billFactsFromActions(ref, actions, bundle.laws).votes) {
    if (!vote.vote_date) continue;
    if (!vote.roll || vote.yeas === null || vote.nays === null) {
      untallied.push({
        chamber: vote.chamber,
        date: vote.vote_date,
        result: vote.result === "Failed" ? "Failed" : "Passed",
        how: vote.how === "voice" || vote.how === "unanimous_consent" ? vote.how : "other",
      });
      continue;
    }
    const { session, roll_number } = vote.roll;
    const known = passageVotes.some(
      (v) => v.chamber === vote.chamber && v.congress === ref.congress && v.session === session && v.roll_number === roll_number
    );
    if (known) continue;
    passageVotes.push({
      chamber: vote.chamber,
      congress: ref.congress,
      session,
      roll_number,
      question: vote.question ?? "",
      result: vote.result,
      yeas: vote.yeas,
      nays: vote.nays,
      date: vote.vote_date,
    });
  }
  const passage_votes = newestFirst(passageVotes);
  const untallied_passages = newestFirst(untallied);

  const { unrecognized: _unrecognized, ...milestones } = parseLifecycleActions(actions, bundle.laws);
  const lifecycle = lifecycleRowToApi(
    { ...milestones, congress: ref.congress, bill_type: ref.type, bill_number: ref.number, introduced_date: bundle.introducedDate, updated_at: now.toISOString() },
    now
  );

  const committeeEvents = parseCommitteeEvents({ ...key, committees, actions });
  const committeeNames = new Map(committees.map((c) => [c.systemCode ?? "", c.name ?? ""]));
  const process = toProcessSummary(ref.type, committeeEvents, committeeNames, parseFloorActions({ ...key, actions }));
  const lastPassage = [passage_votes[0]?.date, untallied_passages[0]?.date].filter(Boolean).sort().at(-1);
  const lastCommitteeStep = committeeEvents.map((e) => e.activityAt.slice(0, 10)).sort().at(-1) ?? "";
  if (process && lastPassage && lastPassage >= lastCommitteeStep) {
    // "Cleared Finance · waiting for a chamber vote" is over once the chamber has voted.
    process.current_status = "unknown";
    process.current_label = null;
  }

  const sponsor = bundle.sponsors[0];
  const item: FeedItem = {
    ...stored,
    bill: { ...stored.bill, title: bundle.title ?? stored.bill.title },
    policy_area: bundle.policyArea ?? stored.policy_area,
    raw_summary_text: bundle.rawSummaryText ?? stored.raw_summary_text,
    ...(sponsor
      ? { primary_sponsor: { bioguide_id: sponsor.bioguideId, name: sponsor.fullName, party: sponsor.party, state: sponsor.state } }
      : {}),
    passage_votes,
    ...(untallied_passages.length > 0 ? { untallied_passages } : {}),
    latest_passage_date: passage_votes[0]?.date ?? null,
    lifecycle,
    process: process ?? stored.process ?? null,
  };
  return { ...item, latest_activity_date: latestActivityDate(item) };
}

/** Bill by id: edge cache, then D1 when its status is current, then Congress.gov, then whatever D1 has. */
export async function lookupBill(env: Env, ref: BillRef, options: BillLookupOptions): Promise<BillLookup> {
  const now = options.now ?? new Date();
  const cache = options.cache ?? edgeCache();
  // Built from the parsed id, so spellings and junk params share one entry. Not a route the site serves.
  const cacheKey = new Request(`${options.origin}/__cache/bill/${formatBillQueryParam(ref)}`);
  const cached = await cache?.match(cacheKey);
  if (cached) return (await cached.json()) as BillLookup;

  const background = (work: Promise<unknown>) => {
    const settled = work.catch(() => undefined);
    options.ctx?.waitUntil(settled);
  };
  const remember = (result: BillLookup, seconds: number): BillLookup => {
    if (cache) {
      background(
        cache.put(cacheKey, new Response(JSON.stringify(result), { headers: { "Cache-Control": `s-maxage=${seconds}` } }))
      );
    }
    return result;
  };

  const stored = await loadStored(env, ref, now);
  if (stored.current) {
    return remember({ status: "found", item: stored.item, status_checked: true }, STORED_CACHE_SECONDS);
  }

  const live = fetchLiveSource(env, ref).then(
    (source) =>
      remember({ status: "found", item: mergeLiveBill(stored.item, ref, source, now), status_checked: true }, LIVE_CACHE_SECONDS),
    (err: unknown) => {
      if (err instanceof HttpResponseError && err.status === 404 && !stored.known) {
        return remember({ status: "not_found" }, NOT_FOUND_CACHE_SECONDS);
      }
      console.warn("bill_live_read_failed", err instanceof Error ? err.message : String(err));
      return null;
    }
  );
  background(live);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), options.liveTimeoutMs);
  });
  const answer = await Promise.race([live, timeout]);
  clearTimeout(timer);
  if (answer) return answer;
  return stored.known ? { status: "found", item: stored.item, status_checked: false } : { status: "unavailable" };
}
