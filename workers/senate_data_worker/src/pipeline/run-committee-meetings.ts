/**
 * Committee schedule ingest, hourly. The list of meetings has no meeting dates, only change times, so each run lists
 * what changed in the last MEETINGS_CHANGED_WITHIN_DAYS (two requests) and reads only the meetings that are new or
 * changed since they were stored. No cursor: a run that fails or stops early is made up by the next one.
 */
import { congressNumber, type Env } from "../config";
import { MEETINGS_CHANGED_WITHIN_DAYS, MEETINGS_MAX_READS_PER_RUN } from "../constants";
import { getStoredMeetingVersions, upsertMeetings } from "../d1/committee-meetings";
import { getPipelineState, setPipelineState } from "../d1/pipeline-state";
import { fetchChangedMeetings, fetchMeeting, type MeetingRecord } from "../sources/committee-meetings";
import { HttpResponseError } from "../sources/http";

const CHECKED_AT_KEY = "committee_meetings_checked_at";
const READ_CONCURRENCY = 6;

export interface CommitteeMeetingsResult {
  listed: number;
  stored: number;
  failed: number;
  /** Changed meetings left for the next run. */
  remaining: number;
}

export async function getMeetingsCheckedAt(db: D1Database): Promise<string | null> {
  return (await getPipelineState<{ at: string }>(db, CHECKED_AT_KEY))?.at ?? null;
}

export async function runCommitteeMeetings(env: Env, now: Date = new Date()): Promise<CommitteeMeetingsResult> {
  const apiKey = env.CONGRESS_API_KEY?.trim();
  if (!apiKey) throw new Error("CONGRESS_API_KEY is required for the committee schedule");
  const congress = congressNumber(env);
  const from = new Date(now.getTime() - MEETINGS_CHANGED_WITHIN_DAYS * 86_400_000).toISOString();

  const [listed, stored] = await Promise.all([
    fetchChangedMeetings(apiKey, congress, from),
    getStoredMeetingVersions(env.DB, congress),
  ]);
  const changed = listed.filter((entry) => stored.get(entry.eventId) !== entry.updatedAt);
  const batch = changed.slice(0, MEETINGS_MAX_READS_PER_RUN);

  let failed = 0;
  let storedCount = 0;
  for (let i = 0; i < batch.length; i += READ_CONCURRENCY) {
    const read = await Promise.all(
      batch.slice(i, i + READ_CONCURRENCY).map((entry) =>
        fetchMeeting(apiKey, congress, entry).catch((err: unknown) => {
          // Out of requests: the feed and summaries share this key, so stop at once.
          if (err instanceof HttpResponseError && err.status === 429) throw err;
          failed += 1;
          console.warn(JSON.stringify({ event: "committee_meeting_read_failed", eventId: entry.eventId, error: err instanceof Error ? err.message : String(err) }));
          return null;
        })
      )
    );
    const meetings = read.filter((meeting): meeting is MeetingRecord => meeting !== null);
    await upsertMeetings(env.DB, meetings);
    storedCount += meetings.length;
  }
  if (batch.length > 0 && failed === batch.length) throw new Error(`none of ${batch.length} changed meetings could be read`);
  await setPipelineState(env.DB, CHECKED_AT_KEY, { at: now.toISOString() });
  return { listed: listed.length, stored: storedCount, failed, remaining: changed.length - batch.length };
}
