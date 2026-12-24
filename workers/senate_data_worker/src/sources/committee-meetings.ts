import type { FeedChamber } from "../../../../shared/feed-api-types";
import { easternIsoDay } from "../../../../shared/iso-day";
import type { MeetingStatus } from "../../../../shared/schedule-api-types";
import type { BillRef } from "../types";
import { normalizeBillType } from "./bill-type";
import { fetchJson, nextPageUrl } from "./http";

const BASE = "https://api.congress.gov/v3/committee-meeting";
const PAGE_SIZE = 250;

export interface MeetingListEntry {
  eventId: string;
  /** Congress.gov path segment: "house", "senate" or "nochamber". */
  chamber: string;
  updatedAt: string;
}

export interface MeetingRecord {
  congress: number;
  eventId: string;
  chamber: FeedChamber | null;
  day: string;
  startsAt: string | null;
  type: string;
  status: MeetingStatus;
  title: string;
  committees: string[];
  location: string | null;
  bills: BillRef[];
  /** The list entry's update time, so an unchanged meeting is not read again. */
  sourceUpdatedAt: string;
}

/** `/committee-meeting/{congress}/{chamber}/{eventId}`, the fields read here. */
export interface MeetingDetail {
  date?: string;
  type?: string;
  meetingStatus?: string;
  title?: string;
  committees?: Array<{ name?: string }>;
  location?: { building?: string; room?: string; address?: string };
  relatedItems?: { bills?: Array<{ congress?: number; type?: string; number?: string | number }> };
}

/** Meetings Congress.gov changed since `fromIso`, latest change first (it offers no other order, and no meeting date). */
export async function fetchChangedMeetings(apiKey: string, congress: number, fromIso: string): Promise<MeetingListEntry[]> {
  const entries: MeetingListEntry[] = [];
  let url: string | null =
    `${BASE}/${congress}?format=json&limit=${PAGE_SIZE}&fromDateTime=${fromIso.slice(0, 19)}Z&api_key=${apiKey}`;
  while (url) {
    const page: {
      committeeMeetings?: Array<{ eventId?: string; chamber?: string; updateDate?: string }>;
      pagination?: { next?: string };
    } = await fetchJson(url);
    for (const row of page.committeeMeetings ?? []) {
      if (!row.eventId || !row.chamber || !row.updateDate) continue;
      entries.push({ eventId: row.eventId, chamber: row.chamber.toLowerCase(), updatedAt: row.updateDate });
    }
    url = nextPageUrl(page.pagination?.next, apiKey);
  }
  return entries;
}

export async function fetchMeeting(apiKey: string, congress: number, entry: MeetingListEntry): Promise<MeetingRecord | null> {
  const body = await fetchJson<{ committeeMeeting?: MeetingDetail }>(
    `${BASE}/${congress}/${entry.chamber}/${entry.eventId}?format=json&api_key=${apiKey}`
  );
  return body.committeeMeeting ? parseMeeting(congress, entry, body.committeeMeeting) : null;
}

const STATUSES: Record<string, MeetingStatus> = {
  scheduled: "scheduled",
  rescheduled: "rescheduled",
  postponed: "postponed",
  canceled: "canceled",
  cancelled: "canceled",
};

function parseLocation(location: MeetingDetail["location"]): string | null {
  if (!location) return null;
  if (location.address) {
    // Field hearings: a JSON object inside a string.
    try {
      const a = JSON.parse(location.address) as Record<string, string | undefined>;
      return [a.building_name, a.city, a.state].filter(Boolean).join(", ") || null;
    } catch {
      return location.address;
    }
  }
  // Congress.gov cuts one building name short: "Capitol Visitor Center (Senate side".
  const building = location.building?.replace(/\([^)]*$/, "$&)");
  return [building, location.room].filter((part) => part?.trim()).join(", ") || null;
}

/** Null when there is no date or title to show. */
export function parseMeeting(congress: number, entry: MeetingListEntry, detail: MeetingDetail): MeetingRecord | null {
  const start = new Date(detail.date ?? "");
  const title = detail.title?.replace(/\s+/g, " ").trim();
  if (Number.isNaN(start.getTime()) || !title) return null;
  // Congress.gov writes midnight in Washington when only the day is known.
  const hour = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" }).format(start);
  const bills = new Map<string, BillRef>();
  for (const bill of detail.relatedItems?.bills ?? []) {
    const number = Number(bill.number);
    if (!bill.type || !bill.congress || !Number.isInteger(number) || number <= 0) continue;
    const ref = { congress: bill.congress, type: normalizeBillType(bill.type), number };
    bills.set(`${ref.congress}:${ref.type}:${ref.number}`, ref);
  }
  return {
    congress,
    eventId: entry.eventId,
    chamber: entry.chamber === "house" ? "House" : entry.chamber === "senate" ? "Senate" : null,
    day: easternIsoDay(start),
    startsAt: hour === "00:00" ? null : start.toISOString(),
    type: detail.type?.trim() || "Meeting",
    status: STATUSES[detail.meetingStatus?.trim().toLowerCase() ?? ""] ?? "scheduled",
    title,
    committees: (detail.committees ?? []).flatMap((c) => (c.name?.trim() ? [c.name.trim()] : [])),
    location: parseLocation(detail.location),
    bills: [...bills.values()],
    sourceUpdatedAt: entry.updatedAt,
  };
}
