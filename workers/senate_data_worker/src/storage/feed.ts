import { EXECUTIVE_SIGNAL_LOOKBACK_DAYS, FEED_MAX_BILLS, VOTE_LOOKBACK_DAYS } from "../constants";
import { congressEnd } from "../../../../shared/congress-session.mjs";
import { congressOrdinal } from "../../../../shared/feed-content";
import { voteCohesion } from "../../../../shared/vote-cohesion";
import { loadPassagePartySplits, rollIdentityKey } from "./passage-party-splits";
import {
  getPrimarySponsorsForBills,
  type PrimarySponsorRow,
} from "../d1/sponsors";
import type { Env } from "../config";
import {
  executiveBillMapKey,
  getExecutivePostBillsForBills,
  getExecutivePostBillsForPosts,
  toExecutiveSignal,
  type ExecutivePostForBill,
} from "../d1/executive";
import {
  billTextChangesMapKey,
  getBillTextChangesForBills,
  rowToBillTextChanges,
} from "../d1/bill-text-changes";
import { digestMapKey, getDigestsForBills, parseStoredDigest, type DigestRow } from "../d1/digests";
import {
  getLifecyclesForBills,
  lifecycleMapKey,
  type LifecycleRow,
} from "../d1/lifecycle";
import {
  getProcessSummariesForBills,
  processMapKey,
} from "../d1/bill-process";
import type { BillProcessSummary } from "../../../../shared/bill-process-api-types";
import { ensureSchema } from "../d1/schema";
import {
  billLookupKey,
  countFeedBills,
  getCompanionVotesForBills,
  getPassageVotesForBills,
  selectFeedBills,
  type FeedBillRow,
  type VoteRow,
} from "../d1/votes";
import { lifecycleRowToApi } from "../lifecycle/to-api";
import { inclusiveLookbackStartIso } from "../../../../shared/lookback";
import { INTRO_LOOKBACK_DAYS } from "../constants";
import { lookbackStartIso } from "../sources/congress-client";
import type { RelatedExecutiveBill } from "../../../../shared/executive-api-types";
import type { ExecutiveBillRole } from "../../../../shared/executive-api-types";
import type { Chamber, FeedItem, FeedPageResponse } from "../types";

export interface FeedPageOptions {
  limit: number;
  offset: number;
  /** Passage-vote chamber, or originating chamber for intro-only bills. */
  chamber?: Chamber;
  /** Optional free-text search (title, policy area, headline, bill id). */
  q?: string;
  /** Two-letter state: bills with a primary sponsor from that state. */
  state?: string;
  /** Chamber of the primary sponsor (House/Senate via members join). */
  sponsorChamber?: Chamber;
  /** Exact primary-sponsor bioguide (or LOCAL seed id). */
  sponsor?: string;
  /** Substring match on primary sponsor / member name. */
  sponsorQ?: string;
  /** Primary-sponsor party (D/R/I). */
  party?: "D" | "R" | "I";
  /** Exact digest policy_area. */
  policy?: string;
  /** Injectable clock for ten-day derivation tests. */
  now?: Date | string;
  /**
   * When false, omit the intro UNION arm (vote + executive only). Tightness
   * and Senate-waiting reuse the 50-row feed and must not lose passage rows
   * to 7-day introductions.
   */
  includeIntros?: boolean;
  /** Skip the party-line/bipartisan label (callers that load party splits themselves). */
  skipCohesion?: boolean;
}

type ExecutivePostLinks = Awaited<ReturnType<typeof getExecutivePostBillsForPosts>>;

interface FeedItemAssemblyContext {
  lifecycles: Map<string, LifecycleRow>;
  digests: Map<string, DigestRow>;
  votesByBill: Map<string, VoteRow[]>;
  executiveByBill: Map<string, ExecutivePostForBill[]>;
  textChangesByBill: Awaited<ReturnType<typeof getBillTextChangesForBills>>;
  companionVotesByBill: Map<string, VoteRow[]>;
  processByBill: Map<string, BillProcessSummary>;
  sponsorsByBill: Map<string, PrimarySponsorRow>;
  linksByPost: ExecutivePostLinks;
}

function latestPassageDateFromVotes(votes: VoteRow[]): string | null {
  if (votes.length === 0) return null;
  return votes.reduce(
    (latest, vote) => (vote.vote_date > latest ? vote.vote_date : latest),
    votes[0]!.vote_date
  );
}

async function loadFeedItemAssemblyContext(
  env: Env,
  billKeys: Array<{ congress: number; billType: string; billNumber: number }>,
  executiveSince: string
): Promise<FeedItemAssemblyContext> {
  const [
    lifecycles,
    digests,
    votesByBill,
    executiveByBill,
    textChangesByBill,
    companionVotesByBill,
    processByBill,
    sponsorsByBill,
  ] = await Promise.all([
    getLifecyclesForBills(env.DB, billKeys),
    getDigestsForBills(
      env.DB,
      billKeys.map((bill) => ({
        congress: bill.congress,
        billType: bill.billType,
        number: bill.billNumber,
      }))
    ),
    getPassageVotesForBills(env.DB, billKeys),
    getExecutivePostBillsForBills(env.DB, billKeys, executiveSince),
    getBillTextChangesForBills(env.DB, billKeys),
    getCompanionVotesForBills(env.DB, billKeys),
    getProcessSummariesForBills(env.DB, billKeys),
    getPrimarySponsorsForBills(env.DB, billKeys),
  ]);

  const postIds = new Set<string>();
  for (const posts of executiveByBill.values()) {
    for (const post of posts) {
      if (post.summary) postIds.add(post.id);
    }
  }
  const linksByPost = await getExecutivePostBillsForPosts(env.DB, [...postIds]);

  const relatedBillKeys: Array<{ congress: number; billType: string; number: number }> = [];
  const relatedKeySet = new Set<string>();
  for (const [billKey, posts] of executiveByBill) {
    for (const post of posts) {
      if (!post.summary) continue;
      for (const link of linksByPost.get(post.id) ?? []) {
        const relatedKey = executiveBillMapKey(
          link.bill_congress,
          link.bill_type,
          link.bill_number
        );
        if (relatedKey === billKey || relatedKeySet.has(relatedKey)) continue;
        relatedKeySet.add(relatedKey);
        relatedBillKeys.push({
          congress: link.bill_congress,
          billType: link.bill_type,
          number: link.bill_number,
        });
      }
    }
  }

  const missingRelated = relatedBillKeys.filter(
    (bill) => !digests.has(digestMapKey(bill.congress, bill.billType, bill.number))
  );
  const relatedDigests =
    missingRelated.length > 0 ? await getDigestsForBills(env.DB, missingRelated) : new Map();
  for (const [key, row] of relatedDigests) {
    digests.set(key, row);
  }

  return {
    lifecycles,
    digests,
    votesByBill,
    executiveByBill,
    textChangesByBill,
    companionVotesByBill,
    processByBill,
    sponsorsByBill,
    linksByPost,
  };
}

/** "Waiting for the committee to act" stops being true when the bill's Congress ends. */
function closeEndedProcess(
  process: BillProcessSummary,
  congress: number,
  lifecycle: LifecycleRow | undefined,
  now: Date | string
): BillProcessSummary {
  if (new Date(now) < congressEnd(congress)) return process;
  // Sent to the President or enacted: the lifecycle tells the story.
  if (lifecycle?.presented_date || lifecycle?.became_law_date) return process;
  if (process.current_status === "unknown") return process;
  return {
    ...process,
    current_status: "unknown",
    current_label: `No further action: the ${congressOrdinal(congress)} Congress has ended`,
  };
}

function assembleFeedItem(
  row: FeedBillRow,
  ctx: FeedItemAssemblyContext,
  now: Date | string
): FeedItem {
  const key = billLookupKey(row.bill_congress, row.bill_type, row.bill_number);
  const digestRow = ctx.digests.get(key) ?? null;
  const votes = ctx.votesByBill.get(key) ?? [];
  const executivePosts = ctx.executiveByBill.get(key) ?? [];
  const executive_signals = executivePosts
    .filter((post) => post.summary)
    .map((post) => ({
      ...toExecutiveSignal(post),
      role: post.role as ExecutiveBillRole,
      rationale: post.rationale ?? undefined,
    }));

  const related_executive_bills: RelatedExecutiveBill[] = [];
  const relatedKeys = new Set<string>();
  for (const signal of executive_signals) {
    const links = ctx.linksByPost.get(signal.post_id) ?? [];
    for (const link of links) {
      if (
        link.bill_congress === row.bill_congress &&
        link.bill_type.toUpperCase() === row.bill_type.toUpperCase() &&
        link.bill_number === row.bill_number
      ) {
        continue;
      }
      const relatedKey = `${link.bill_congress}:${link.bill_type.toUpperCase()}:${link.bill_number}`;
      if (relatedKeys.has(relatedKey)) continue;
      relatedKeys.add(relatedKey);
      const otherDigest =
        ctx.digests.get(
          digestMapKey(link.bill_congress, link.bill_type, link.bill_number)
        ) ?? null;
      const otherParsed = parseStoredDigest(otherDigest?.digest_json ?? null);
      related_executive_bills.push({
        congress: link.bill_congress,
        type: link.bill_type,
        number: link.bill_number,
        title: otherDigest?.title ?? null,
        headline: otherParsed?.headline ?? null,
        role: link.role as RelatedExecutiveBill["role"],
        reason: link.rationale ?? "mentioned_in_same_post",
      });
    }
  }

  const lifecycleRow = ctx.lifecycles.get(
    lifecycleMapKey(row.bill_congress, row.bill_type, row.bill_number)
  );
  const process =
    ctx.processByBill.get(
      processMapKey(row.bill_congress, row.bill_type, row.bill_number)
    ) ?? null;

  const textChangesRow = ctx.textChangesByBill.get(
    billTextChangesMapKey(row.bill_congress, row.bill_type, row.bill_number)
  );
  const text_changes = textChangesRow ? rowToBillTextChanges(textChangesRow) : null;

  const sponsorRow = ctx.sponsorsByBill.get(
    billLookupKey(row.bill_congress, row.bill_type, row.bill_number)
  );
  const primary_sponsor = sponsorRow
    ? {
        bioguide_id: sponsorRow.bioguide_id,
        name: sponsorRow.full_name,
        party: sponsorRow.party,
        state: sponsorRow.state,
      }
    : null;

  const companion_votes = (ctx.companionVotesByBill.get(key) ?? []).map((v) => ({
    chamber: v.chamber as Chamber,
    congress: v.congress,
    session: v.session,
    roll_number: v.roll_number,
    question: v.question,
    result: v.result,
    yeas: v.yeas,
    nays: v.nays,
    date: v.vote_date,
  }));

  return {
    bill: {
      congress: row.bill_congress,
      type: row.bill_type,
      number: row.bill_number,
      title: digestRow?.title ?? null,
    },
    policy_area: digestRow?.policy_area ?? null,
    digest: parseStoredDigest(digestRow?.digest_json ?? null),
    raw_summary_text: digestRow?.raw_summary_text ?? null,
    ...(primary_sponsor ? { primary_sponsor } : {}),
    passage_votes: votes.map((v) => ({
      chamber: v.chamber as Chamber,
      congress: v.congress,
      session: v.session,
      roll_number: v.roll_number,
      question: v.question,
      result: v.result,
      yeas: v.yeas,
      nays: v.nays,
      date: v.vote_date,
    })),
    // Prefer SQL vote-only max; fall back to loaded votes (e.g. outside lookback
    // but attached because an executive signal kept the bill feed-visible).
    // Treat empty string like null — D1/SQLite MAX of all-NULL CASE arms is NULL.
    latest_passage_date: row.latest_passage_date || latestPassageDateFromVotes(votes),
    latest_activity_date: row.latest_activity_date,
    lifecycle: lifecycleRow ? lifecycleRowToApi(lifecycleRow, now) : null,
    ...(process ? { process: closeEndedProcess(process, row.bill_congress, lifecycleRow, now) } : {}),
    executive_signals,
    related_executive_bills,
    ...(text_changes ? { text_changes } : {}),
    ...(companion_votes.length > 0 ? { companion_votes } : {}),
  };
}

/**
 * Assemble FeedItems for pre-selected bill rows (shared by feed page + recent-laws batch assembly).
 * `latest_passage_date` / `latest_activity_date` come from each row.
 */
export async function buildFeedItemsForBills(
  env: Env,
  rows: FeedBillRow[],
  options: { now: Date | string; executiveSince: string; skipCohesion?: boolean }
): Promise<FeedItem[]> {
  if (rows.length === 0) return [];

  const billKeys = rows.map((row) => ({
    congress: row.bill_congress,
    billType: row.bill_type,
    billNumber: row.bill_number,
  }));
  const ctx = await loadFeedItemAssemblyContext(env, billKeys, options.executiveSince);
  const items = rows.map((row) => assembleFeedItem(row, ctx, options.now));
  if (!options.skipCohesion) await annotatePassageCohesion(env.DB, items);
  return items;
}

/**
 * Mark each passage vote party-line or bipartisan from member votes, so a row can say how
 * lopsided the vote was without a per-roll fetch. Left unset while member votes are missing.
 */
async function annotatePassageCohesion(db: D1Database, items: FeedItem[]): Promise<void> {
  const rolls = items.flatMap((item) => item.passage_votes);
  if (rolls.length === 0) return;
  let splits: Awaited<ReturnType<typeof loadPassagePartySplits>>;
  try {
    splits = await loadPassagePartySplits(db, rolls);
  } catch (err) {
    // The label is optional context; a member-votes read failure must not take down the feed.
    console.warn("feed_cohesion_unavailable", err);
    return;
  }
  for (const vote of rolls) {
    const entry = splits.get(rollIdentityKey(vote.chamber, vote.congress, vote.session, vote.roll_number));
    if (!entry?.available) continue;
    const cohesion = voteCohesion(entry.splits);
    if (cohesion !== "unknown") vote.cohesion = cohesion;
    if (entry.splits.length > 0) vote.party_splits = entry.splits;
  }
}

export async function buildFeedPage(
  env: Env,
  options: FeedPageOptions
): Promise<FeedPageResponse> {
  await ensureSchema(env.DB);
  const lookback = lookbackStartIso(VOTE_LOOKBACK_DAYS);
  const executiveSince = lookbackStartIso(EXECUTIVE_SIGNAL_LOOKBACK_DAYS);
  const includeIntros = options.includeIntros !== false;
  const introLookback = inclusiveLookbackStartIso(
    INTRO_LOOKBACK_DAYS,
    options.now instanceof Date ? options.now : options.now ? new Date(options.now) : undefined
  );
  const cappedLimit = Math.min(options.limit, FEED_MAX_BILLS);
  const offset = Math.max(0, options.offset);
  const filters = {
    chamber: options.chamber,
    q: options.q,
    state: options.state,
    sponsorChamber: options.sponsorChamber,
    sponsor: options.sponsor,
    sponsorQ: options.sponsorQ,
    party: options.party,
    policy: options.policy,
  };
  const now = options.now ?? new Date();
  const [total, bills] = await Promise.all([
    countFeedBills(env.DB, lookback, executiveSince, introLookback, filters, includeIntros),
    selectFeedBills(
      env.DB,
      lookback,
      executiveSince,
      introLookback,
      cappedLimit,
      offset,
      filters,
      includeIntros
    ),
  ]);
  const cappedTotal = Math.min(total, FEED_MAX_BILLS);

  const items = await buildFeedItemsForBills(env, bills, {
    now,
    executiveSince,
    skipCohesion: options.skipCohesion,
  });

  return {
    items,
    total: cappedTotal,
    limit: cappedLimit,
    offset,
    has_more: offset + items.length < cappedTotal,
  };
}
