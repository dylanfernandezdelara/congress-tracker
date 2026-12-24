import { FLOOR_RECESS_AFTER_DAYS } from './floor-quiet'
import {
  addUtcIsoDays,
  parseIsoDay,
  utcCalendarDaysBetween,
  utcIsoWeekday,
} from './iso-day'

export type CalendarChamber = 'House' | 'Senate'

export type IsoDateRange = {
  start: string
  end: string
}

export type LabeledIsoDateRange = IsoDateRange & {
  label: string
}

export type ChamberCalendarSource = {
  year: number
  name: string
  url: string
}

export type PublishedRecess = {
  start: string
  end: string
  returnsOn: string | null
  label: string
}

/**
 * Published calendars, one entry per year. When a new year's are out (usually December), add its source URLs here
 * and its dates to HOUSE_SESSION_RANGES and SENATE_NON_LEGISLATIVE. Lookups return null outside these years.
 */
const CALENDAR_SOURCES: Record<number, Record<CalendarChamber, ChamberCalendarSource>> = {
  2026: {
    House: {
      year: 2026,
      name: '2026 House Calendar',
      url: 'https://pressgallery.house.gov/schedules/2026-house-calendar',
    },
    Senate: {
      year: 2026,
      name: 'Senate 2026 legislative schedule',
      url: 'https://www.senate.gov/legislative/2026_schedule.htm',
    },
  },
  2027: {
    House: {
      year: 2027,
      name: '2027 House Calendar',
      url: 'https://pressgallery.house.gov/2027-house-calendar',
    },
    Senate: {
      year: 2027,
      name: 'Senate 2027 legislative schedule',
      url: 'https://www.senate.gov/legislative/2027_schedule.htm',
    },
  },
}

const LATEST_CALENDAR_YEAR = Math.max(...Object.keys(CALENDAR_SOURCES).map(Number))

/**
 * Published House legislative days (gold session blocks on the Majority Leader
 * calendars). Inclusive ranges.
 */
export const HOUSE_SESSION_RANGES: readonly IsoDateRange[] = [
  { start: '2026-01-06', end: '2026-01-09' },
  { start: '2026-01-12', end: '2026-01-15' },
  { start: '2026-01-20', end: '2026-01-23' },
  { start: '2026-02-02', end: '2026-02-05' },
  { start: '2026-02-09', end: '2026-02-12' },
  { start: '2026-02-23', end: '2026-02-25' },
  { start: '2026-03-03', end: '2026-03-06' },
  { start: '2026-03-16', end: '2026-03-19' },
  { start: '2026-03-24', end: '2026-03-27' },
  { start: '2026-04-14', end: '2026-04-17' },
  { start: '2026-04-20', end: '2026-04-23' },
  { start: '2026-05-04', end: '2026-05-07' },
  { start: '2026-05-12', end: '2026-05-15' },
  { start: '2026-05-18', end: '2026-05-21' },
  { start: '2026-06-02', end: '2026-06-05' },
  { start: '2026-06-08', end: '2026-06-11' },
  { start: '2026-06-23', end: '2026-06-26' },
  { start: '2026-06-29', end: '2026-07-02' },
  { start: '2026-07-13', end: '2026-07-16' },
  { start: '2026-07-20', end: '2026-07-23' },
  { start: '2026-08-31', end: '2026-09-03' },
  { start: '2026-09-14', end: '2026-09-17' },
  { start: '2026-09-22', end: '2026-09-25' },
  { start: '2026-09-28', end: '2026-10-01' },
  { start: '2026-11-09', end: '2026-11-12' },
  { start: '2026-11-17', end: '2026-11-20' },
  { start: '2026-11-30', end: '2026-12-03' },
  { start: '2026-12-08', end: '2026-12-11' },
  { start: '2026-12-14', end: '2026-12-17' },
  { start: '2027-01-03', end: '2027-01-07' },
  { start: '2027-01-11', end: '2027-01-14' },
  { start: '2027-01-25', end: '2027-01-28' },
  { start: '2027-02-02', end: '2027-02-05' },
  { start: '2027-02-08', end: '2027-02-11' },
  { start: '2027-02-22', end: '2027-02-25' },
  { start: '2027-03-01', end: '2027-03-04' },
  { start: '2027-03-09', end: '2027-03-12' },
  { start: '2027-03-16', end: '2027-03-19' },
  { start: '2027-04-06', end: '2027-04-09' },
  { start: '2027-04-12', end: '2027-04-15' },
  { start: '2027-04-26', end: '2027-04-29' },
  { start: '2027-05-03', end: '2027-05-06' },
  { start: '2027-05-17', end: '2027-05-20' },
  { start: '2027-05-24', end: '2027-05-27' },
  { start: '2027-06-08', end: '2027-06-11' },
  { start: '2027-06-14', end: '2027-06-17' },
  { start: '2027-06-22', end: '2027-06-25' },
  { start: '2027-07-13', end: '2027-07-16' },
  { start: '2027-07-19', end: '2027-07-22' },
  { start: '2027-07-26', end: '2027-07-29' },
  { start: '2027-09-07', end: '2027-09-10' },
  { start: '2027-09-13', end: '2027-09-16' },
  { start: '2027-09-21', end: '2027-09-24' },
  { start: '2027-09-27', end: '2027-09-30' },
  { start: '2027-10-12', end: '2027-10-14' },
  { start: '2027-10-19', end: '2027-10-22' },
  { start: '2027-10-25', end: '2027-10-28' },
  { start: '2027-11-08', end: '2027-11-10' },
  { start: '2027-11-15', end: '2027-11-19' },
  { start: '2027-11-30', end: '2027-12-03' },
  { start: '2027-12-06', end: '2027-12-09' },
  { start: '2027-12-13', end: '2027-12-16' },
]

/**
 * Senate non-legislative periods from the Tentative Legislative Schedules
 * (days the Senate is not in session). Inclusive ranges.
 */
export const SENATE_NON_LEGISLATIVE: readonly LabeledIsoDateRange[] = [
  { start: '2026-01-01', end: '2026-01-02', label: 'New Year’s Day' },
  { start: '2026-01-19', end: '2026-01-23', label: 'State work period' },
  { start: '2026-02-16', end: '2026-02-20', label: 'Presidents’ Day' },
  { start: '2026-03-30', end: '2026-04-10', label: 'State work period' },
  { start: '2026-05-04', end: '2026-05-08', label: 'State work period' },
  { start: '2026-05-25', end: '2026-05-29', label: 'State work period' },
  { start: '2026-06-19', end: '2026-06-19', label: 'Juneteenth' },
  { start: '2026-06-29', end: '2026-07-10', label: 'State work period' },
  { start: '2026-08-10', end: '2026-09-11', label: 'State work period' },
  { start: '2026-09-21', end: '2026-09-21', label: 'Non-legislative day' },
  { start: '2026-10-05', end: '2026-11-06', label: 'State work period' },
  { start: '2026-11-11', end: '2026-11-13', label: 'Veterans Day' },
  { start: '2026-11-23', end: '2026-11-27', label: 'State work period' },
  { start: '2026-12-21', end: '2026-12-31', label: 'State work period' },
  { start: '2027-01-01', end: '2027-01-01', label: 'New Year’s Day' },
  { start: '2027-01-18', end: '2027-01-22', label: 'State work period' },
  { start: '2027-02-15', end: '2027-02-19', label: 'Presidents’ Day' },
  { start: '2027-03-22', end: '2027-04-02', label: 'State work period' },
  { start: '2027-04-19', end: '2027-04-23', label: 'State work period' },
  { start: '2027-05-10', end: '2027-05-14', label: 'State work period' },
  { start: '2027-05-31', end: '2027-06-04', label: 'State work period' },
  { start: '2027-06-18', end: '2027-06-18', label: 'Juneteenth' },
  { start: '2027-06-28', end: '2027-07-09', label: 'State work period' },
  { start: '2027-08-02', end: '2027-09-10', label: 'State work period' },
  { start: '2027-10-01', end: '2027-10-01', label: 'Non-legislative day' },
  { start: '2027-10-11', end: '2027-10-15', label: 'State work period' },
  { start: '2027-11-11', end: '2027-11-12', label: 'Veterans Day' },
  { start: '2027-11-22', end: '2027-11-26', label: 'State work period' },
  { start: '2027-12-20', end: '2027-12-31', label: 'State work period' },
]

/** Weekend days the Senate meets anyway: January 3, when a session convenes. */
const SENATE_WEEKEND_SESSIONS: ReadonlySet<string> = new Set(['2027-01-03'])

/** The calendar covering `onDay`, else the newest one published. */
export function calendarSource(chamber: CalendarChamber, onDay: string): ChamberCalendarSource {
  const forYear = CALENDAR_SOURCES[Number(onDay.slice(0, 4))]
  return (forYear ?? CALENDAR_SOURCES[LATEST_CALENDAR_YEAR]!)[chamber]
}

export function isIsoDayInRanges(
  day: string,
  ranges: readonly IsoDateRange[],
): boolean {
  return ranges.some((range) => range.start <= day && day <= range.end)
}

function isUtcWeekend(day: string): boolean {
  const weekday = utcIsoWeekday(day)
  return weekday === 0 || weekday === 6
}

function inCalendarYear(day: string): boolean {
  return Number(day.slice(0, 4)) in CALENDAR_SOURCES
}

function isSenateLegislativeDay(day: string): boolean {
  if (SENATE_WEEKEND_SESSIONS.has(day)) return true
  return !isUtcWeekend(day) && !isIsoDayInRanges(day, SENATE_NON_LEGISLATIVE)
}

function nextSenateLegislativeDayAfter(endInclusive: string): string | null {
  let day = addUtcIsoDays(endInclusive, 1)
  for (let i = 0; i < 21; i += 1) {
    if (!day || !inCalendarYear(day)) return null
    if (isSenateLegislativeDay(day)) return day
    day = addUtcIsoDays(day, 1)
  }
  return null
}

function recessFromSessionGaps(
  ranges: readonly IsoDateRange[],
  label: string,
): PublishedRecess[] {
  const periods: PublishedRecess[] = []
  for (let i = 0; i < ranges.length - 1; i += 1) {
    const lastSession = ranges[i]!.end
    const nextSession = ranges[i + 1]!.start
    const gap = utcCalendarDaysBetween(lastSession, nextSession)
    if (gap === null || gap < FLOOR_RECESS_AFTER_DAYS) continue
    const start = addUtcIsoDays(lastSession, 1)
    const end = addUtcIsoDays(nextSession, -1)
    if (!start || !end) continue
    periods.push({ start, end, returnsOn: nextSession, label })
  }
  return periods
}

function recessFromNonLegislative(
  ranges: readonly LabeledIsoDateRange[],
): PublishedRecess[] {
  const periods: PublishedRecess[] = []
  for (const range of ranges) {
    const span = utcCalendarDaysBetween(range.start, range.end)
    if (span === null || span + 1 < FLOOR_RECESS_AFTER_DAYS) continue
    const returnsOn = nextSenateLegislativeDayAfter(range.end)
    const end = returnsOn ? addUtcIsoDays(returnsOn, -1) : range.end
    if (!end) continue
    periods.push({ start: range.start, end, returnsOn, label: range.label })
  }
  return periods
}

const HOUSE_RECESS = recessFromSessionGaps(
  HOUSE_SESSION_RANGES,
  'District work period',
)
const SENATE_RECESS = recessFromNonLegislative(SENATE_NON_LEGISLATIVE)

function recessTable(chamber: CalendarChamber): readonly PublishedRecess[] {
  return chamber === 'House' ? HOUSE_RECESS : SENATE_RECESS
}

export function publishedRecess(
  chamber: CalendarChamber,
  onDay: string | null | undefined,
): PublishedRecess | null {
  const day = parseIsoDay(onDay)
  if (!day || !inCalendarYear(day)) return null
  return recessTable(chamber).find((period) => period.start <= day && day <= period.end) ?? null
}

export function publishedReturnDay(
  chamber: CalendarChamber,
  onDay: string | null | undefined,
): string | null {
  return publishedRecess(chamber, onDay)?.returnsOn ?? null
}

export function publishedRecessLabel(
  chamber: CalendarChamber,
  onDay: string | null | undefined,
): string | null {
  return publishedRecess(chamber, onDay)?.label ?? null
}

export function isPublishedSessionDay(
  chamber: CalendarChamber,
  onDay: string | null | undefined,
): boolean {
  const day = parseIsoDay(onDay)
  if (!day || !inCalendarYear(day)) return false
  if (chamber === 'House') return isIsoDayInRanges(day, HOUSE_SESSION_RANGES)
  return isSenateLegislativeDay(day)
}
