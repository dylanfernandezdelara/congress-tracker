/** `GET /schedule/meetings.json` — consumed by worker and web. */

import type { FeedChamber } from './feed-api-types'

export type MeetingStatus = 'scheduled' | 'rescheduled' | 'postponed' | 'canceled'

/** A bill Congress.gov lists on the meeting, which the site has a summary of. */
export interface MeetingBill {
  congress: number
  type: string
  number: number
  headline: string
}

export interface CommitteeMeeting {
  /** Congress.gov event id. */
  id: string
  congress: number
  /** Null for joint and other committees outside one chamber. */
  chamber: FeedChamber | null
  /** Eastern calendar day (YYYY-MM-DD). */
  day: string
  /** Start (UTC ISO). Null when Congress.gov has a day but no time. */
  starts_at: string | null
  /** Congress.gov's own label: "Hearing", "Open Business Meeting", "Markup"… */
  type: string
  status: MeetingStatus
  title: string
  committees: string[]
  location: string | null
  /** Bills with a summary to open. */
  bills: MeetingBill[]
  /** Every bill Congress.gov lists on the meeting, with a summary here or not. */
  bill_count: number
  url: string
}

export interface ScheduleResponse {
  /** Today and later, soonest first. */
  upcoming: CommitteeMeeting[]
  /** Before today, latest first. */
  past: CommitteeMeeting[]
  /** Older meetings are left: ask again with `past_offset`. */
  has_more_past: boolean
  /** When Congress.gov was last read successfully; null before the first read. */
  checked_at: string | null
}
