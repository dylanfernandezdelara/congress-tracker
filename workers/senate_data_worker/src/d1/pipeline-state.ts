import { DIGEST_SOURCE_TITLE_FALLBACK } from "./digests";
import { ensureSchema } from "./schema";
import { congressNumber, type Env } from "../config";
import { FEED_MAX_BILLS } from "../constants";
import { feedMembershipCteSql, feedMembershipWindowBinds } from "./feed-membership";
import type {
  ExecutivePipelineRunRecord,
  FeedPipelineFailureRecord,
  FeedPipelineRunRecord,
  FeedPipelineSkipRecord,
  FeedPipelineTrigger,
} from "../../../../shared/ingest-api-types";

const FEED_PIPELINE_LAST_SUCCESS_KEY = "feed_pipeline_last_success";
const FEED_PIPELINE_LAST_SCHEDULED_SUCCESS_KEY = "feed_pipeline_last_scheduled_success";
const FEED_PIPELINE_LAST_FAILURE_KEY = "feed_pipeline_last_failure";
const FEED_PIPELINE_LAST_SKIPPED_KEY = "feed_pipeline_last_skipped";
const EXECUTIVE_POSTS_LAST_SUCCESS_KEY = "executive_posts_pipeline_last_success";
const EXECUTIVE_POSTS_LAST_SCHEDULED_SUCCESS_KEY =
  "executive_posts_pipeline_last_scheduled_success";
const EXECUTIVE_POSTS_LAST_FAILURE_KEY = "executive_posts_pipeline_last_failure";

type FeedPipelineRunInput = Omit<FeedPipelineRunRecord, "completed_at" | "trigger">;

const PIPELINE_STATE_UPSERT_SQL = `INSERT INTO pipeline_state (key, value_json, updated_at)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`;

function preparePipelineStateUpsert(
  db: D1Database,
  key: string,
  value: unknown,
  updatedAt: string
): D1PreparedStatement {
  return db
    .prepare(PIPELINE_STATE_UPSERT_SQL)
    .bind(key, JSON.stringify(value), updatedAt);
}

async function upsertPipelineState(
  db: D1Database,
  key: string,
  value: unknown,
  updatedAt: string
): Promise<void> {
  await ensureSchema(db);
  await preparePipelineStateUpsert(db, key, value, updatedAt).run();
}

async function readPipelineState<T>(db: D1Database, key: string): Promise<T | null> {
  await ensureSchema(db);
  const row = await db
    .prepare(`SELECT value_json FROM pipeline_state WHERE key = ?1`)
    .bind(key)
    .first<{ value_json: string }>();
  if (!row?.value_json) return null;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return null;
  }
}

/** Generic pipeline_state read for resumable backfill watermarks. */
export async function getPipelineState<T>(db: D1Database, key: string): Promise<T | null> {
  return readPipelineState<T>(db, key);
}

/** Who holds a seat now, from the last complete Congress.gov roster. `members` also keeps everyone who has left. */
export const CURRENT_ROSTER_KEY = "current_member_roster";
export interface CurrentRoster {
  congress: number;
  ids: string[];
}

/**
 * Whether a stored member has left Congress. Only the current Congress's own roster can say so: before it is
 * published, someone it does not list may be a member who was just sworn in.
 */
export async function formerMemberCheck(db: D1Database, congress: number): Promise<(bioguideId: string) => boolean> {
  const roster = await readPipelineState<CurrentRoster>(db, CURRENT_ROSTER_KEY);
  if (roster?.congress !== congress) return () => false;
  const seated = new Set(roster.ids);
  return (id) => !id.startsWith("LOCAL:") && !seated.has(id);
}

/** Generic pipeline_state write for resumable backfill watermarks. */
export async function setPipelineState(
  db: D1Database,
  key: string,
  value: unknown
): Promise<void> {
  await upsertPipelineState(db, key, value, new Date().toISOString());
}

/**
 * Add `delta` to a `{ usd }` row in one statement (never below zero, rounded to 6 places). Atomic in D1, so records
 * from parallel calls or other isolates never overwrite each other.
 */
export async function addPipelineStateUsd(db: D1Database, key: string, delta: number): Promise<void> {
  await ensureSchema(db);
  await db
    .prepare(
      `INSERT INTO pipeline_state (key, value_json, updated_at)
         VALUES (?1, json_object('usd', max(0, round(?2, 6))), ?3)
         ON CONFLICT(key) DO UPDATE SET
           value_json = json_object('usd', max(0, round(coalesce(
             CASE WHEN json_valid(pipeline_state.value_json) THEN json_extract(pipeline_state.value_json, '$.usd') END, 0
           ) + ?2, 6))),
           updated_at = excluded.updated_at`
    )
    .bind(key, delta, new Date().toISOString())
    .run();
}

const SENATE_BIOGUIDE_LOOKUP_KEY = "senate_bioguide_lookup";

export async function storeSenateBioguideLookup(
  db: D1Database,
  lookup: Record<string, string>
): Promise<void> {
  await upsertPipelineState(db, SENATE_BIOGUIDE_LOOKUP_KEY, lookup, new Date().toISOString());
}

export async function readSenateBioguideLookup(db: D1Database): Promise<Map<string, string>> {
  const stored = await readPipelineState<Record<string, string>>(db, SENATE_BIOGUIDE_LOOKUP_KEY);
  return new Map(Object.entries(stored ?? {}));
}

/**
 * Write last-success always; also write scheduled-success when trigger is cron.
 * Scheduled runs use a single D1 batch so both keys succeed or neither does —
 * a partial write would leave the dedicated scheduled key lagging behind
 * last_success and falsely report failed/stale.
 */
async function recordTriggeredSuccess<T extends { trigger: FeedPipelineTrigger; completed_at: string }>(
  db: D1Database,
  keys: { lastKey: string; scheduledKey: string },
  trigger: FeedPipelineTrigger,
  record: T
): Promise<void> {
  const updatedAt = record.completed_at;
  await ensureSchema(db);
  const lastStmt = preparePipelineStateUpsert(db, keys.lastKey, record, updatedAt);
  if (trigger === "scheduled") {
    const scheduledStmt = preparePipelineStateUpsert(db, keys.scheduledKey, record, updatedAt);
    await db.batch([lastStmt, scheduledStmt]);
    return;
  }
  await lastStmt.run();
}

export async function recordFeedPipelineSuccess(
  db: D1Database,
  trigger: FeedPipelineTrigger,
  result: FeedPipelineRunInput
): Promise<void> {
  const completedAt = new Date().toISOString();
  const record: FeedPipelineRunRecord = {
    completed_at: completedAt,
    trigger,
    ...result,
  };
  await recordTriggeredSuccess(
    db,
    {
      lastKey: FEED_PIPELINE_LAST_SUCCESS_KEY,
      scheduledKey: FEED_PIPELINE_LAST_SCHEDULED_SUCCESS_KEY,
    },
    trigger,
    record
  );
}

export async function recordFeedPipelineFailure(
  db: D1Database,
  trigger: FeedPipelineTrigger,
  error: string
): Promise<void> {
  const failedAt = new Date().toISOString();
  const record: FeedPipelineFailureRecord = {
    failed_at: failedAt,
    trigger,
    error,
  };
  await upsertPipelineState(db, FEED_PIPELINE_LAST_FAILURE_KEY, record, failedAt);
}

export async function recordFeedPipelineSkipped(
  db: D1Database,
  trigger: FeedPipelineTrigger,
  reason: FeedPipelineSkipRecord["reason"]
): Promise<void> {
  const skippedAt = new Date().toISOString();
  const record: FeedPipelineSkipRecord = {
    skipped_at: skippedAt,
    trigger,
    reason,
  };
  await upsertPipelineState(db, FEED_PIPELINE_LAST_SKIPPED_KEY, record, skippedAt);
}

export async function getFeedPipelineSuccess(
  db: D1Database
): Promise<FeedPipelineRunRecord | null> {
  return readPipelineState<FeedPipelineRunRecord>(db, FEED_PIPELINE_LAST_SUCCESS_KEY);
}

export async function getFeedPipelineScheduledSuccess(
  db: D1Database
): Promise<FeedPipelineRunRecord | null> {
  return readPipelineState<FeedPipelineRunRecord>(db, FEED_PIPELINE_LAST_SCHEDULED_SUCCESS_KEY);
}

export async function getFeedPipelineFailure(
  db: D1Database
): Promise<FeedPipelineFailureRecord | null> {
  return readPipelineState<FeedPipelineFailureRecord>(db, FEED_PIPELINE_LAST_FAILURE_KEY);
}

export async function getFeedPipelineSkipped(
  db: D1Database
): Promise<FeedPipelineSkipRecord | null> {
  return readPipelineState<FeedPipelineSkipRecord>(db, FEED_PIPELINE_LAST_SKIPPED_KEY);
}

type ExecutivePipelineRunInput = Omit<ExecutivePipelineRunRecord, "completed_at" | "trigger">;

export async function recordExecutivePostsPipelineSuccess(
  db: D1Database,
  trigger: FeedPipelineTrigger,
  result: ExecutivePipelineRunInput
): Promise<void> {
  const completedAt = new Date().toISOString();
  const record: ExecutivePipelineRunRecord = {
    completed_at: completedAt,
    trigger,
    ...result,
  };
  await recordTriggeredSuccess(
    db,
    {
      lastKey: EXECUTIVE_POSTS_LAST_SUCCESS_KEY,
      scheduledKey: EXECUTIVE_POSTS_LAST_SCHEDULED_SUCCESS_KEY,
    },
    trigger,
    record
  );
}

export async function recordExecutivePostsPipelineFailure(
  db: D1Database,
  trigger: FeedPipelineTrigger,
  error: string
): Promise<void> {
  const failedAt = new Date().toISOString();
  const record: FeedPipelineFailureRecord = {
    failed_at: failedAt,
    trigger,
    error,
  };
  await upsertPipelineState(db, EXECUTIVE_POSTS_LAST_FAILURE_KEY, record, failedAt);
}

export async function getExecutivePostsPipelineSuccess(
  db: D1Database
): Promise<ExecutivePipelineRunRecord | null> {
  return readPipelineState<ExecutivePipelineRunRecord>(db, EXECUTIVE_POSTS_LAST_SUCCESS_KEY);
}

export async function getExecutivePostsPipelineScheduledSuccess(
  db: D1Database
): Promise<ExecutivePipelineRunRecord | null> {
  return readPipelineState<ExecutivePipelineRunRecord>(
    db,
    EXECUTIVE_POSTS_LAST_SCHEDULED_SUCCESS_KEY
  );
}

export async function getExecutivePostsPipelineFailure(
  db: D1Database
): Promise<FeedPipelineFailureRecord | null> {
  return readPipelineState<FeedPipelineFailureRecord>(db, EXECUTIVE_POSTS_LAST_FAILURE_KEY);
}

export async function getLatestPassageVoteDate(env: Env): Promise<string | null> {
  await ensureSchema(env.DB);
  const row = await env.DB
    .prepare(
      `SELECT MAX(vote_date) AS latest_passage_vote_date
       FROM votes
       WHERE is_passage = 1`
    )
    .first<{ latest_passage_vote_date: string | null }>();
  return row?.latest_passage_vote_date ?? null;
}

/**
 * Count incomplete digests in the same first `FEED_MAX_BILLS` window as
 * `/feed/latest` (passage ∪ executive-linked ∪ intros, ordered by latest
 * activity). Uncapped membership would stay degraded after a busy stretch
 * because daily rewrite only visits that window. Session-backfill rows
 * outside the window are expected to lack rewrites.
 *
 * Mirrors `parseStoredDigest`: missing digest row, null JSON, invalid JSON,
 * or JSON lacking a non-empty headline/what_it_does.
 *
 * D1/`json_extract` throws on malformed JSON, so invalid rows are gated with
 * `json_valid` and extracts only run over a CASE-nullified payload.
 */
export async function getMissingDigestCount(
  env: Env,
  asOf: Date = new Date()
): Promise<number> {
  await ensureSchema(env.DB);
  const row = await env.DB
    .prepare(
      `${feedMembershipCteSql(true)}
       SELECT COUNT(*) AS missing_count
       FROM (
         SELECT bill_congress, bill_type, bill_number
         FROM (
           SELECT bill_congress, bill_type, bill_number,
                  MAX(sort_date) AS latest_activity_date
           FROM combined
           GROUP BY bill_congress, bill_type, bill_number
           ORDER BY latest_activity_date DESC
           LIMIT ?
         ) windowed
       ) f
       LEFT JOIN bill_digests d
         ON d.congress = f.bill_congress
        AND UPPER(d.bill_type) = UPPER(f.bill_type)
        AND d.number = f.bill_number
       WHERE d.digest_json IS NULL
          OR json_valid(d.digest_json) = 0
          OR COALESCE(
               json_extract(
                 CASE WHEN json_valid(d.digest_json) = 1 THEN d.digest_json END,
                 '$.headline'
               ),
               ''
             ) = ''
          OR COALESCE(
               json_extract(
                 CASE WHEN json_valid(d.digest_json) = 1 THEN d.digest_json END,
                 '$.what_it_does'
               ),
               ''
             ) = ''`
    )
    .bind(...feedMembershipWindowBinds(asOf, true), FEED_MAX_BILLS)
    .first<{ missing_count: number }>();
  return row?.missing_count ?? 0;
}

/**
 * Feed bills that have a CRS summary to work from but still carry the
 * deterministic title-fallback digest: the plain-language rewrite never landed,
 * so the feed shows CRS text verbatim. Intro-only bills with no CRS yet are
 * expected to sit on the fallback and are not counted.
 */
export async function getPlaceholderSummaryCount(
  env: Env,
  asOf: Date = new Date()
): Promise<number> {
  await ensureSchema(env.DB);
  const row = await env.DB
    .prepare(
      `${feedMembershipCteSql(true)}
       SELECT COUNT(*) AS placeholder_count
       FROM (
         SELECT bill_congress, bill_type, bill_number,
                MAX(sort_date) AS latest_activity_date
         FROM combined
         GROUP BY bill_congress, bill_type, bill_number
         ORDER BY latest_activity_date DESC
         LIMIT ?
       ) f
       JOIN bill_digests d
         ON d.congress = f.bill_congress
        AND UPPER(d.bill_type) = UPPER(f.bill_type)
        AND d.number = f.bill_number
       WHERE TRIM(COALESCE(d.raw_summary_text, '')) <> ''
         AND json_valid(d.digest_json) = 1
         AND json_extract(d.digest_json, '$.source') = ?`
    )
    .bind(...feedMembershipWindowBinds(asOf, true), FEED_MAX_BILLS, DIGEST_SOURCE_TITLE_FALLBACK)
    .first<{ placeholder_count: number }>();
  return row?.placeholder_count ?? 0;
}
