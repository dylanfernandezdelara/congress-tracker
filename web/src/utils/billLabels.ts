import { formatShortBillId, trimDisplayTitle } from '@congress-tracker/shared/feed-content'

export {
  congressGovBillUrl,
  congressOrdinal,
  formatBillDocket,
  formatBillIdParts,
  formatShortBillId,
} from '@congress-tracker/shared/feed-content'

export type BillDisplayRef = {
  congress: number
  type: string
  number: number
  title?: string | null
  headline?: string | null
}

/** Plain-language bill label (headline → short title → bill id). */
export function getBillColloquialName(bill: BillDisplayRef): string {
  if (bill.headline?.trim()) return trimDisplayTitle(bill.headline)
  if (bill.title?.trim()) return trimDisplayTitle(bill.title)
  return formatShortBillId(bill.type, bill.number)
}

export function formatVoteDate(iso: string): string {
  const d = new Date(iso + 'T12:00:00')
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** Older than this, "Apr 24" could be read as the wrong year. */
const DATE_NEEDS_YEAR_DAYS = 330

/** A date on a bill, which a link can open years later: `Dec 21`, or `Apr 24, 2025` once the day alone is ambiguous. */
export function formatBillDate(iso: string, now = new Date()): string {
  const days = calendarDaysSince(iso, now)
  const day = formatVoteDate(iso)
  return days !== null && days > DATE_NEEDS_YEAR_DAYS ? `${day}, ${iso.slice(0, 4)}` : day
}

/** Whole calendar days from an ISO date (`YYYY-MM-DD`) to `now`. */
export function calendarDaysSince(iso: string, now = new Date()): number | null {
  const day = iso.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const then = new Date(`${day}T12:00:00`)
  if (Number.isNaN(then.getTime())) return null
  const start = Date.UTC(then.getFullYear(), then.getMonth(), then.getDate())
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((today - start) / 86_400_000)
}

export function formatDaysSinceHousePassage(iso: string, now = new Date()): string | null {
  const days = calendarDaysSince(iso, now)
  if (days == null || days < 0) return null
  if (days === 0) return 'House passed today'
  if (days === 1) return '1 day since House passage'
  return `${days} days since House passage`
}

export function formatSenateWaitingSince(iso: string, now = new Date()): string {
  return formatDaysSinceHousePassage(iso, now) ?? `House ${formatVoteDate(iso)}`
}

/** `Aug 19`, `Aug 19–24`, `Aug 19 – Sep 2`, or `Jan 10, 2025 – Jan 15, 2026`. */
export function formatDateRange(start: string | null, end: string | null): string | null {
  if (!start && !end) return null
  if (!start) return end ? formatVoteDate(end) : null
  if (!end || end === start) return formatVoteDate(start)
  const startYear = start.slice(0, 4)
  const endYear = end.slice(0, 4)
  if (startYear !== endYear) {
    return `${formatCoverageDate(start)} – ${formatCoverageDate(end)}`
  }
  const first = formatVoteDate(start)
  const last = formatVoteDate(end)
  if (start.slice(0, 7) === end.slice(0, 7)) {
    const lastDay = last.slice(last.lastIndexOf(' ') + 1)
    return `${first}–${lastDay}`
  }
  return `${first} – ${last}`
}

/** UTC weekday + short date for published calendar days (`Monday, Aug 31`). */
export function formatWeekdayVoteDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00.000Z`)
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
}

export function formatCoverageDate(iso: string): string {
  const d = new Date(iso + 'T12:00:00')
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
