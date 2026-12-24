import { currentSession, type CongressSession, type Env } from "../config";
import type { Chamber, IngestVotesResult, SenateIngestVotesResult } from "../types";
import { ingestHousePassageVotes } from "../sources/house-votes";
import { ingestSenatePassageVotes } from "../sources/senate-votes";
import { isSourceAheadOfCovered } from "../sources/vote-date-watermarks";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function emptyHouseResult(): IngestVotesResult {
  return { votes: [], skipped: 0 };
}

function emptySenateResult(): SenateIngestVotesResult {
  return { votes: [], skipped: 0, confirmationVotes: [] };
}

/** Truncation and source-ahead watermarks — not fetch errors from the chamber client. */
function ingestIntegrityWarnings(chamber: Chamber, result: IngestVotesResult): string[] {
  const warnings: string[] = [];
  if (result.truncated) {
    warnings.push(
      `${chamber} ingest truncated: per-run fetch cap reached; remaining unknown rolls retry next run (newest first).`
    );
  }
  const source = result.sourceLatestDate;
  const covered = result.coveredLatestDate;
  if (isSourceAheadOfCovered(source, covered)) {
    warnings.push(
      `${chamber} source listed latest ${source} is newer than stored ${covered ?? "none"}`
    );
  }
  return warnings;
}

/** Combine one chamber's sessions (previous, then current) into one result. */
function mergeResults<T extends IngestVotesResult>(a: T, b: T): T {
  const stubs = [...(a.nonPassageStubs ?? []), ...(b.nonPassageStubs ?? [])];
  return {
    ...a,
    ...b,
    votes: [...a.votes, ...b.votes],
    skipped: a.skipped + b.skipped,
    truncated: a.truncated || b.truncated || undefined,
    nonPassageStubs: stubs.length > 0 ? stubs : undefined,
    // The current session's date is the later one whenever it has votes at all.
    sourceLatestDate: b.sourceLatestDate ?? a.sourceLatestDate,
    coveredLatestDate: b.coveredLatestDate ?? a.coveredLatestDate,
  };
}

/**
 * Ingest one chamber across the given sessions, one after the other. A session that fails becomes a warning; the
 * chamber counts as failed (`error` set) only when every session did.
 */
async function ingestChamber<T extends IngestVotesResult>(
  chamber: Chamber,
  sessions: readonly CongressSession[],
  empty: T,
  merge: (a: T, b: T) => T,
  ingest: (target: CongressSession) => Promise<T>
): Promise<{ result: T; warnings: string[]; error: string | null }> {
  let result = empty;
  const warnings: string[] = [];
  const errors: string[] = [];
  for (const target of sessions) {
    try {
      const next = await ingest(target);
      warnings.push(...(next.warnings ?? []), ...ingestIntegrityWarnings(chamber, next));
      result = merge(result, next);
    } catch (err: unknown) {
      const message = errorMessage(err);
      errors.push(message);
      warnings.push(`${chamber} ingest skipped: ${message}`);
      console.warn(JSON.stringify({ event: `${chamber.toLowerCase()}_ingest_failed`, ...target, error: message }));
    }
  }
  return { result, warnings, error: errors.length === sessions.length ? errors.join("; ") : null };
}

export interface ChamberIngestResult {
  house: IngestVotesResult;
  senate: SenateIngestVotesResult;
  chamberWarnings: string[];
}

/**
 * Ingest House and Senate passage votes independently so a single-chamber
 * outage does not block the other chamber's vote upserts. Soft-fails per
 * chamber (warning + empty votes); throws only when both chambers fail.
 * `sessions` defaults to the current one; the daily feed passes both during a changeover.
 */
export async function ingestPassageVotesByChamber(
  env: Env,
  lookbackStart: string | null,
  knownKeys: ReadonlySet<string>,
  options: { houseMaxNewVotes?: number; sessions?: readonly CongressSession[] } = {}
): Promise<ChamberIngestResult> {
  const sessions = options.sessions ?? [currentSession(env)];
  const [house, senate] = await Promise.all([
    ingestChamber("House", sessions, emptyHouseResult(), mergeResults, (target) =>
      ingestHousePassageVotes(env, lookbackStart, knownKeys, options.houseMaxNewVotes, target)
    ),
    ingestChamber(
      "Senate",
      sessions,
      emptySenateResult(),
      (a, b) => ({
        ...mergeResults(a, b),
        confirmationVotes: [...(a.confirmationVotes ?? []), ...(b.confirmationVotes ?? [])],
      }),
      (target) => ingestSenatePassageVotes(env, lookbackStart, knownKeys, target)
    ),
  ]);

  if (house.error !== null && senate.error !== null) {
    throw new Error(`House ingest failed: ${house.error}; Senate ingest failed: ${senate.error}`);
  }

  return {
    house: house.result,
    senate: senate.result,
    chamberWarnings: [...house.warnings, ...senate.warnings],
  };
}
