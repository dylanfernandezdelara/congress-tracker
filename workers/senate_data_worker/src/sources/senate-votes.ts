import { activeSessions, currentSession, type CongressSession, type Env } from "../config";
import type {
  ConfirmationVote,
  NonPassageVoteStub,
  PassageVote,
  SenateIngestVotesResult,
} from "../types";
import { voteKey } from "../vote-key";
import { parseSenateIssue } from "./bill-ref";
import { isConfirmationVote } from "./confirmation";
import { parseSenateNominationIssue } from "./nomination-ref";
import { fetchSenateLegislativeText } from "./senate-fetch";
import { getTag } from "./senate-xml";
import { isPassageVote } from "./passage";
import { createVoteDateWatermarks, type VoteDateWatermarks } from "./vote-date-watermarks";
import { SENATE_VOTE_MENU_CACHE_MAX_AGE_MS } from "../constants";
import { ensureSchema } from "../d1/schema";
import { isOpeningWindow } from "../../../../shared/congress-session.mjs";
import type { SenateVoteMenuCacheMonitor } from "../../../../shared/ingest-api-types";
import {
  buildSenateVoteMenuCacheMonitor,
  NEW_SESSION_MENU_UNREADABLE,
} from "../../../../shared/ingest-monitor-status";
import { cleanVoteQuestion } from "../../../../shared/vote-question";
import {
  encodeSenateVoteMenuCacheValue,
  isSenateVoteMenuNotStarted,
  isSenateVoteMenuXml,
  SENATE_VOTE_MENU_CACHE_UPSERT_SQL,
  senateVoteMenuCacheKey,
  senateVoteMenuUrl,
} from "../../../../shared/senate-vote-menu";

export { isSenateVoteMenuXml, senateVoteMenuCacheKey, senateVoteMenuUrl };
export type SenateVoteMenuCacheMeta = SenateVoteMenuCacheMonitor;

/** Shared fields every Senate menu `<vote>` block carries for stored rolls. */
function parseMenuVoteFields(
  block: string,
  congressYear: string,
  now: Date
): {
  voteNumber: number;
  yeas: number;
  nays: number;
  voteDate: string;
  result: string;
  question: string;
  title: string;
} | null {
  const voteNumber = Number.parseInt(getTag(block, "vote_number"), 10);
  if (Number.isNaN(voteNumber)) return null;

  const question = cleanVoteQuestion(getTag(block, "question"));
  const title = cleanVoteQuestion(getTag(block, "title"));
  const yeas = Number.parseInt(getTag(block, "yeas"), 10) || 0;
  const nays = Number.parseInt(getTag(block, "nays"), 10) || 0;
  const tallyBlock = block.match(/<vote_tally>[\s\S]*?<\/vote_tally>/i)?.[0] ?? block;
  const yeasT = Number.parseInt(getTag(tallyBlock, "yeas"), 10) || yeas;
  const naysT = Number.parseInt(getTag(tallyBlock, "nays"), 10) || nays;
  const voteDate = parseSenateVoteDate(getTag(block, "vote_date"), congressYear, now);
  const result = getTag(block, "result");

  return {
    voteNumber,
    yeas: yeasT,
    nays: naysT,
    voteDate,
    result,
    question,
    title,
  };
}

/** Public monitor metadata for the D1 Senate vote-menu cache (no XML). */
export async function getSenateVoteMenuCacheMeta(
  db: D1Database,
  congress: number,
  session: number,
  now: Date = new Date()
): Promise<SenateVoteMenuCacheMeta | null> {
  await ensureSchema(db);
  const row = await db
    .prepare(`SELECT value_json FROM pipeline_state WHERE key = ?1`)
    .bind(senateVoteMenuCacheKey(congress, session))
    .first<{ value_json: string }>();
  if (!row?.value_json) return null;
  try {
    const parsed = JSON.parse(row.value_json) as { fetched_at?: string; xml?: string };
    return buildSenateVoteMenuCacheMonitor(parsed.fetched_at, now);
  } catch {
    return null;
  }
}

/**
 * The menu cache `/health` watches: the current session's once it has one, else the previous session's while that is
 * still ingested. Until the new session's first vote, the old menu is what shows whether senate.gov is reachable.
 */
export async function getActiveSenateVoteMenuCacheMeta(
  env: Env,
  now: Date = new Date()
): Promise<SenateVoteMenuCacheMeta | null> {
  for (const { congress, session } of activeSessions(env, now).reverse()) {
    const meta = await getSenateVoteMenuCacheMeta(env.DB, congress, session, now);
    if (meta) return meta;
  }
  return null;
}

async function readSenateVoteMenuCache(
  db: D1Database,
  congress: number,
  session: number
): Promise<string | null> {
  await ensureSchema(db);
  const row = await db
    .prepare(`SELECT value_json FROM pipeline_state WHERE key = ?1`)
    .bind(senateVoteMenuCacheKey(congress, session))
    .first<{ value_json: string }>();
  if (!row?.value_json) return null;
  try {
    const parsed = JSON.parse(row.value_json) as { fetched_at: string; xml: string };
    if (!parsed.xml || !parsed.fetched_at) return null;
    const ageMs = Date.now() - Date.parse(parsed.fetched_at);
    if (ageMs > SENATE_VOTE_MENU_CACHE_MAX_AGE_MS) return null;
    return parsed.xml;
  } catch {
    return null;
  }
}

/**
 * Persist a Senate LIS vote-menu XML blob for 403 fallback (and admin refresh).
 * Returns the `fetched_at` timestamp written to D1.
 */
export async function writeSenateVoteMenuCache(
  db: D1Database,
  congress: number,
  session: number,
  xml: string,
  fetchedAt: string = new Date().toISOString()
): Promise<string> {
  await ensureSchema(db);
  const encoded = encodeSenateVoteMenuCacheValue(xml, fetchedAt);
  await db
    .prepare(SENATE_VOTE_MENU_CACHE_UPSERT_SQL)
    .bind(
      senateVoteMenuCacheKey(congress, session),
      encoded.valueJson,
      encoded.fetchedAt
    )
    .run();
  return encoded.fetchedAt;
}

async function serveSenateVoteMenuFromCache(
  env: Env,
  congress: number,
  session: number,
  error: unknown
): Promise<SenateVoteMenu> {
  const cached = await readSenateVoteMenuCache(env.DB, congress, session);
  if (!cached) {
    // A session that has never had a menu, in its first weeks: probably no vote yet, so not a hard failure. The
    // previous session's menu is fetched in the same run and still reports a senate.gov outage.
    if (
      isOpeningWindow({ congress, session }) &&
      !(await getSenateVoteMenuCacheMeta(env.DB, congress, session))
    ) {
      const message = error instanceof Error ? error.message : String(error);
      return { xml: null, warnings: [`${NEW_SESSION_MENU_UNREADABLE}: ${message}`] };
    }
    throw error instanceof Error ? error : new Error(String(error));
  }
  const message = error instanceof Error ? error.message : String(error);
  const warning = `Senate vote menu served from D1 cache after live fetch failed: ${message}`;
  console.warn(
    JSON.stringify({
      event: "senate_vote_menu_cache_fallback",
      congress,
      session,
      error: message,
    })
  );
  return { xml: cached, warnings: [warning] };
}

/** `xml` is null when the session has no menu yet (before its first roll call). */
type SenateVoteMenu = { xml: string | null; warnings: string[] };

async function fetchSenateVoteMenuXml(
  env: Env,
  congress: number,
  session: number
): Promise<SenateVoteMenu> {
  const url = senateVoteMenuUrl(congress, session);
  try {
    const xml = await fetchSenateLegislativeText(url, { browser: env.BROWSER });
    if (!isSenateVoteMenuXml(xml, { congress, session })) {
      if (
        isOpeningWindow({ congress, session }) &&
        isSenateVoteMenuNotStarted(xml, { congress, session }) &&
        !(await getSenateVoteMenuCacheMeta(env.DB, congress, session))
      ) {
        console.log(JSON.stringify({ event: "senate_vote_menu_not_started", congress, session }));
        return { xml: null, warnings: [] };
      }
      return serveSenateVoteMenuFromCache(
        env,
        congress,
        session,
        new Error(`Live Senate vote menu failed structural validation for ${url}`)
      );
    }
    try {
      await writeSenateVoteMenuCache(env.DB, congress, session, xml);
    } catch (writeErr: unknown) {
      const message = writeErr instanceof Error ? writeErr.message : String(writeErr);
      console.warn(
        JSON.stringify({
          event: "senate_vote_menu_cache_write_failed",
          congress,
          session,
          error: message,
        })
      );
    }
    return { xml, warnings: [] };
  } catch (err: unknown) {
    return serveSenateVoteMenuFromCache(env, congress, session, err);
  }
}

const MONTHS: Record<string, string> = {
  Jan: "01",
  Feb: "02",
  Mar: "03",
  Apr: "04",
  May: "05",
  Jun: "06",
  Jul: "07",
  Aug: "08",
  Sep: "09",
  Oct: "10",
  Nov: "11",
  Dec: "12",
};

/** Allow a few days of clock/source skew before treating a date as "future". */
const FUTURE_DATE_SLACK_DAYS = 5;
/** Nov/Dec only — year-boundary menus mis-stamp late-session votes, not mid-year ones. */
const YEAR_BOUNDARY_ROLLBACK_MIN_MONTH = 11;

/**
 * Parse Senate menu `DD-Mon` stamps against the menu's `congress_year`.
 *
 * Year-boundary heuristic: a session menu can carry the new calendar year's
 * `congress_year` while still listing late-year votes as `DD-Nov`/`DD-Dec`. If
 * the assembled Nov/Dec date is more than {@link FUTURE_DATE_SLACK_DAYS} after
 * `now`, roll the year back by one.
 */
export function parseSenateVoteDate(
  voteDate: string,
  congressYear: string,
  now: Date = new Date()
): string {
  const m = voteDate.trim().match(/^(\d{1,2})-([A-Za-z]{3})$/);
  if (!m) return voteDate;
  const day = m[1].padStart(2, "0");
  const mon = MONTHS[m[2]] ?? "01";
  let year = Number.parseInt(congressYear, 10);
  if (!Number.isFinite(year)) {
    return `${congressYear}-${mon}-${day}`;
  }

  const monthNum = Number.parseInt(mon, 10);
  const candidateUtc = Date.UTC(year, monthNum - 1, Number.parseInt(day, 10));
  const nowUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const slackMs = FUTURE_DATE_SLACK_DAYS * 24 * 60 * 60 * 1000;
  if (
    monthNum >= YEAR_BOUNDARY_ROLLBACK_MIN_MONTH &&
    candidateUtc - nowUtc > slackMs
  ) {
    year -= 1;
  }

  return `${year}-${mon}-${day}`;
}

export interface ParsedSenateVoteMenu {
  votes: PassageVote[];
  nonPassageStubs: NonPassageVoteStub[];
  confirmationVotes: ConfirmationVote[];
}

/**
 * Parse the session vote menu into passage votes, non-passage companion rolls
 * (cloture, amendments, motions), and nomination confirmation rolls. The menu
 * already carries question, result, and tally for every roll, so companion and
 * confirmation votes cost no extra request.
 */
export function parseSenateVoteMenuXml(
  xml: string,
  congress: number,
  session: number,
  now: Date = new Date()
): ParsedSenateVoteMenu {
  const congressYear = getTag(xml, "congress_year") || String(now.getUTCFullYear());
  const votes: PassageVote[] = [];
  const nonPassageStubs: NonPassageVoteStub[] = [];
  const confirmationVotes: ConfirmationVote[] = [];
  const blocks = xml.match(/<vote>[\s\S]*?<\/vote>/gi) ?? [];

  for (const block of blocks) {
    // En-bloc nomination rolls nest many <matter> issues under one roll call.
    // Current confirmation_votes PK is one row per roll, so ingesting the first
    // <issue> would mis-attribute the shared tally. Skip until multi-nominee
    // storage exists.
    if (/<en_bloc[\s>]/i.test(block)) continue;

    const fields = parseMenuVoteFields(block, congressYear, now);
    if (!fields) continue;

    const { voteNumber, yeas, nays, voteDate, result, question, title } = fields;
    const issue = getTag(block, "issue");
    const nomination = parseSenateNominationIssue(issue, congress);
    if (nomination) {
      const confirmationQuestion = (question.trim() || title).replace(/\s+/g, " ").trim();
      if (!confirmationQuestion || !isConfirmationVote(confirmationQuestion)) {
        continue;
      }

      confirmationVotes.push({
        chamber: "Senate",
        congress,
        session,
        rollNumber: voteNumber,
        nomination,
        question: confirmationQuestion,
        result,
        yeas,
        nays,
        voteDate,
      });
      continue;
    }

    const bill = parseSenateIssue(issue, congress);
    if (!bill) continue;

    if (!isPassageVote(question) && !isPassageVote(title)) {
      // Some rolls carry only a title. Storing an empty question would make the
      // row look unfilled forever: it is re-fetched by every run and never
      // shown as a companion vote.
      const stubQuestion = (question.trim() || title).replace(/\s+/g, " ").trim();
      if (stubQuestion) {
        nonPassageStubs.push({
          chamber: "Senate",
          congress,
          session,
          rollNumber: voteNumber,
          bill,
          question: stubQuestion,
          result,
          yeas,
          nays,
          voteDate,
        });
      }
      continue;
    }

    const displayQuestion = isPassageVote(title) ? title.split(";")[0]!.trim() : question;

    votes.push({
      chamber: "Senate",
      congress,
      session,
      rollNumber: voteNumber,
      bill,
      question: displayQuestion.replace(/\s+/g, " ").trim(),
      result,
      yeas,
      nays,
      voteDate,
    });
  }

  return { votes, nonPassageStubs, confirmationVotes };
}

function takeLookbackItems<T extends { voteDate: string }>(
  items: readonly T[],
  lookbackStart: string | null,
  watermarks?: VoteDateWatermarks,
  isKnown?: (item: T) => boolean
): { kept: T[]; skipped: number } {
  const kept: T[] = [];
  let skipped = 0;
  for (const item of items) {
    if (lookbackStart && item.voteDate < lookbackStart) continue;
    watermarks?.noteListedAndCovered(item.voteDate);
    if (isKnown?.(item)) {
      skipped += 1;
      continue;
    }
    kept.push(item);
  }
  return { kept, skipped };
}

export async function ingestSenatePassageVotes(
  env: Env,
  lookbackStart: string | null,
  knownKeys: ReadonlySet<string> = new Set(),
  { congress, session }: CongressSession = currentSession(env)
): Promise<SenateIngestVotesResult> {
  const { xml, warnings } = await fetchSenateVoteMenuXml(env, congress, session);
  if (xml === null) {
    return { votes: [], skipped: 0, warnings: warnings.length > 0 ? warnings : undefined, confirmationVotes: [] };
  }
  const parsed = parseSenateVoteMenuXml(xml, congress, session);
  const watermarks = createVoteDateWatermarks();
  const alreadyStored = (
    item: Pick<PassageVote, "chamber" | "congress" | "session" | "rollNumber">
  ) => knownKeys.has(voteKey(item));

  const { kept: votes, skipped } = takeLookbackItems(
    parsed.votes,
    lookbackStart,
    watermarks,
    alreadyStored
  );
  const { kept: nonPassageStubs } = takeLookbackItems(
    parsed.nonPassageStubs,
    lookbackStart,
    watermarks,
    alreadyStored
  );
  // Confirmations are upserted idempotently; do not share knownKeys with
  // passage/companion roll skip state, and do not stamp passage watermarks
  // (sourceLatestDate / coveredLatestDate) from nomination rolls.
  const { kept: confirmationVotes } = takeLookbackItems(
    parsed.confirmationVotes,
    lookbackStart
  );

  return {
    votes,
    skipped,
    warnings: warnings.length > 0 ? warnings : undefined,
    nonPassageStubs: nonPassageStubs.length > 0 ? nonPassageStubs : undefined,
    confirmationVotes,
    ...watermarks.toFields(),
  };
}
