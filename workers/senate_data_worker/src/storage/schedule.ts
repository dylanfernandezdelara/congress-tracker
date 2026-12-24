import { congressOrdinal, formatShortBillId } from "../../../../shared/bill-id";
import { VOTE_LOOKBACK_DAYS } from "../../../../shared/feed-constants";
import { addUtcIsoDays, easternIsoDay } from "../../../../shared/iso-day";
import type { CommitteeMeeting, MeetingBill, ScheduleResponse } from "../../../../shared/schedule-api-types";
import type { Env } from "../config";
import { SCHEDULE_MAX_UPCOMING, SCHEDULE_PAST_PAGE_SIZE } from "../constants";
import { selectPastMeetings, selectUpcomingMeetings, type MeetingRow } from "../d1/committee-meetings";
import { digestMapKey, isTitleFallbackDigest, parseStoredDigest, type DigestRow } from "../d1/digests";
import { ensureSchema } from "../d1/schema";
import { getMeetingsCheckedAt } from "../pipeline/run-committee-meetings";
import type { BillRef } from "../types";

type SummaryRow = Pick<DigestRow, "congress" | "bill_type" | "number" | "title" | "digest_json"> & { has_crs: number };

/** The bill's headline when the site has something to read about it, as in search: our summary, or CRS text. */
function summaryHeadline(row: SummaryRow): string | null {
  const digest = parseStoredDigest(row.digest_json);
  if (digest && !isTitleFallbackDigest(row.digest_json)) return digest.headline;
  return row.has_crs ? (digest?.headline ?? row.title ?? formatShortBillId(row.bill_type, row.number)) : null;
}

/** Headlines by bill, in one query: a busy week lists hundreds of bills. */
async function loadHeadlines(db: D1Database, bills: BillRef[]): Promise<Map<string, string>> {
  if (bills.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT DISTINCT d.congress, d.bill_type, d.number, d.title, d.digest_json,
              COALESCE(TRIM(d.raw_summary_text), '') <> '' AS has_crs
       FROM json_each(?1) b
       CROSS JOIN bill_digests d
         ON d.congress = json_extract(b.value, '$.congress')
        AND d.bill_type = json_extract(b.value, '$.type')
        AND d.number = json_extract(b.value, '$.number')`
    )
    .bind(JSON.stringify(bills))
    .all<SummaryRow>();
  const headlines = new Map<string, string>();
  for (const row of results ?? []) {
    const headline = summaryHeadline(row);
    if (headline) headlines.set(digestMapKey(row.congress, row.bill_type, row.number), headline);
  }
  return headlines;
}

function congressGovEventUrl(row: MeetingRow): string {
  return `https://www.congress.gov/event/${congressOrdinal(row.congress)}-Congress/${row.chamber?.toLowerCase() ?? "joint"}-event/${row.event_id}`;
}

function toMeeting(row: MeetingRow, headlines: Map<string, string>): CommitteeMeeting {
  const listed = JSON.parse(row.bills_json) as BillRef[];
  const bills = listed.flatMap((bill): MeetingBill[] => {
    const headline = headlines.get(digestMapKey(bill.congress, bill.type, bill.number));
    return headline ? [{ ...bill, headline }] : [];
  });
  return {
    id: row.event_id,
    congress: row.congress,
    chamber: row.chamber,
    day: row.day,
    starts_at: row.starts_at,
    type: row.type,
    status: row.status,
    title: row.title,
    committees: JSON.parse(row.committees_json) as string[],
    location: row.location,
    bills,
    bill_count: listed.length,
    url: congressGovEventUrl(row),
  };
}

/** Committee meetings from D1. `pastOffset` > 0 asks only for older past meetings. */
export async function buildSchedule(env: Env, options: { pastOffset: number; now?: Date }): Promise<ScheduleResponse> {
  await ensureSchema(env.DB);
  const today = easternIsoDay(options.now);
  // As far back as the votes above it, and no further than the ingest has every meeting.
  const from = addUtcIsoDays(today, -VOTE_LOOKBACK_DAYS) ?? today;
  const [upcoming, pastRows, checkedAt] = await Promise.all([
    options.pastOffset > 0 ? [] : selectUpcomingMeetings(env.DB, today, SCHEDULE_MAX_UPCOMING),
    selectPastMeetings(env.DB, from, today, SCHEDULE_PAST_PAGE_SIZE + 1, options.pastOffset),
    getMeetingsCheckedAt(env.DB),
  ]);
  const past = pastRows.slice(0, SCHEDULE_PAST_PAGE_SIZE);
  const bills = [...upcoming, ...past].flatMap((row) => JSON.parse(row.bills_json) as BillRef[]);
  const headlines = await loadHeadlines(env.DB, bills);
  return {
    upcoming: upcoming.map((row) => toMeeting(row, headlines)),
    past: past.map((row) => toMeeting(row, headlines)),
    has_more_past: pastRows.length > SCHEDULE_PAST_PAGE_SIZE,
    checked_at: checkedAt,
  };
}
