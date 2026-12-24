/** Shared JSON contracts for /feed/* — consumed by worker and web. */

import type { BillProcessSummary } from './bill-process-api-types'
import type { BillTextChanges } from './bill-text-api-types'
import type { BillDigestContent } from './digest-api-types'
import type { ExecutiveSignal, RelatedExecutiveBill } from './executive-api-types'
import type { BillLifecycle } from './lifecycle-api-types'
import type { RollPartySplit, VoteCohesion } from './stats-api-types'

export type FeedChamber = 'House' | 'Senate'

export interface FeedBill {
  congress: number
  type: string
  number: number
  title: string | null
}

export interface FeedPassageVote {
  chamber: FeedChamber
  /** Always set by the worker feed builder. */
  congress: number
  session: number
  roll_number: number
  question: string
  result: string
  yeas: number
  nays: number
  date: string
  /** Whether the R and D majorities voted together; omitted until member votes are ingested. */
  cohesion?: Exclude<VoteCohesion, 'unknown'>
  /** Yea/nay by party (R, D, I), so a row can state the split instead of a label; omitted until member votes are ingested. */
  party_splits?: RollPartySplit[]
}

/**
 * A recorded roll on the bill that is not final passage — the rule, a motion to
 * recommit, an amendment vote. These show what the chamber contested before
 * passage, which final-passage tallies alone cannot convey.
 */
export interface FeedCompanionVote {
  chamber: FeedChamber
  congress: number
  session: number
  roll_number: number
  question: string
  result: string
  yeas: number
  nays: number
  date: string
}

/**
 * A chamber passage (or defeat) with no yes/no count to show: a voice vote, unanimous consent, or a
 * roll call Congress.gov reports without a readable tally. Only `/feed/bill.json` fills these in.
 */
export interface FeedUntalliedPassage {
  chamber: FeedChamber
  date: string
  result: 'Passed' | 'Failed'
  how: 'voice' | 'unanimous_consent' | 'other'
}

/** Primary sponsor when ingest/seed has written `bill_sponsors`. */
export interface FeedPrimarySponsor {
  bioguide_id: string
  name: string | null
  party: string | null
  state: string
}

export interface FeedItem {
  bill: FeedBill
  policy_area: string | null
  digest: BillDigestContent | null
  raw_summary_text: string | null
  /** Present when a primary sponsor row exists for the bill. */
  primary_sponsor?: FeedPrimarySponsor | null
  passage_votes: FeedPassageVote[]
  /** Passages without a count, newest first. Omitted when empty. */
  untallied_passages?: FeedUntalliedPassage[]
  /** Non-passage rolls on the same bill, newest first. Omitted when empty. */
  companion_votes?: FeedCompanionVote[]
  /**
   * Latest passage-vote date for the bill (vote dates only).
   * Null when the bill is feed-visible via executive signals but has no
   * passage votes loaded.
   */
  latest_passage_date: string | null
  /**
   * Latest feed-sort activity date — max of passage votes, executive
   * signal timestamps, and introduction dates. Used for chronology / row
   * ordering, not as a vote date.
   */
  latest_activity_date: string
  lifecycle: BillLifecycle | null
  /**
   * Committee-process timeline + current waiting label when hydrated.
   * Omitted when no committee events are stored for the bill.
   */
  process?: BillProcessSummary | null
  executive_signals?: ExecutiveSignal[]
  related_executive_bills?: RelatedExecutiveBill[]
  /**
   * Set only when the newest bill text adds sections the plain-English summary
   * does not describe, so readers are told when `digest` is incomplete.
   */
  text_changes?: BillTextChanges
}

/** `GET /feed/bill.json?bill=119-hr-1`: one bill, whether or not it is in the feed. */
export interface BillResponse {
  /** `digest` is null when no plain-English summary has been written. */
  item: FeedItem
  /**
   * False when Congress.gov could not be reached for a bill whose stored status is not current:
   * its votes and status may be out of date or incomplete.
   */
  status_checked: boolean
}

export interface FeedPageResponse {
  items: FeedItem[]
  total: number
  limit: number
  offset: number
  has_more: boolean
}

/** One search hit: enough to recognise the bill. Its votes and status load when it is opened (`/feed/bill.json`). */
export type SearchResult = Pick<FeedItem, 'bill' | 'policy_area' | 'digest' | 'raw_summary_text'>

/** `GET /search/bills.json?q=` */
export interface SearchResponse {
  q: string
  /** The query was a bill number ("hr 3000"): the first item is that bill, whether or not the site has a summary. */
  is_bill_number: boolean
  items: SearchResult[]
  has_more: boolean
}
