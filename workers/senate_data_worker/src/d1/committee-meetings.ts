import type { FeedChamber } from "../../../../shared/feed-api-types";
import type { MeetingStatus } from "../../../../shared/schedule-api-types";
import type { MeetingRecord } from "../sources/committee-meetings";
import { ensureSchema } from "./schema";

export interface MeetingRow {
  congress: number;
  event_id: string;
  chamber: FeedChamber | null;
  day: string;
  starts_at: string | null;
  type: string;
  status: MeetingStatus;
  title: string;
  committees_json: string;
  location: string | null;
  bills_json: string;
}

/** Event id → the update time it was stored at. */
export async function getStoredMeetingVersions(db: D1Database, congress: number): Promise<Map<string, string>> {
  await ensureSchema(db);
  const { results } = await db
    .prepare(`SELECT event_id, source_updated_at FROM committee_meetings WHERE congress = ?1`)
    .bind(congress)
    .all<{ event_id: string; source_updated_at: string }>();
  return new Map((results ?? []).map((row) => [row.event_id, row.source_updated_at]));
}

export async function upsertMeetings(db: D1Database, meetings: MeetingRecord[]): Promise<void> {
  if (meetings.length === 0) return;
  await ensureSchema(db);
  const statement = db.prepare(
    `INSERT INTO committee_meetings
       (congress, event_id, chamber, day, starts_at, type, status, title, committees_json, location, bills_json, source_updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
     ON CONFLICT(congress, event_id) DO UPDATE SET
       chamber = excluded.chamber, day = excluded.day, starts_at = excluded.starts_at, type = excluded.type,
       status = excluded.status, title = excluded.title, committees_json = excluded.committees_json,
       location = excluded.location, bills_json = excluded.bills_json, source_updated_at = excluded.source_updated_at`
  );
  await db.batch(
    meetings.map((m) =>
      statement.bind(
        m.congress, m.eventId, m.chamber, m.day, m.startsAt, m.type, m.status, m.title,
        JSON.stringify(m.committees), m.location, JSON.stringify(m.bills), m.sourceUpdatedAt
      )
    )
  );
}

const COLUMNS = "congress, event_id, chamber, day, starts_at, type, status, title, committees_json, location, bills_json";

/** Meetings on or after `today`, soonest first. A day without a time sorts before that day's timed meetings. */
export async function selectUpcomingMeetings(db: D1Database, today: string, limit: number): Promise<MeetingRow[]> {
  const { results } = await db
    .prepare(`SELECT ${COLUMNS} FROM committee_meetings WHERE day >= ?1 ORDER BY day, starts_at, event_id LIMIT ?2`)
    .bind(today, limit)
    .all<MeetingRow>();
  return results ?? [];
}

/** Meetings from `from` up to, not including, `today`, latest first. */
export async function selectPastMeetings(db: D1Database, from: string, today: string, limit: number, offset: number): Promise<MeetingRow[]> {
  const { results } = await db
    .prepare(
      `SELECT ${COLUMNS} FROM committee_meetings WHERE day >= ?1 AND day < ?2 ORDER BY day DESC, starts_at DESC, event_id DESC LIMIT ?3 OFFSET ?4`
    )
    .bind(from, today, limit, offset)
    .all<MeetingRow>();
  return results ?? [];
}
