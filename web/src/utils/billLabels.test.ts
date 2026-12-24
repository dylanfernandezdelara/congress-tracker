import { describe, expect, it } from 'vitest'

import {
  calendarDaysSince,
  formatBillDocket,
  formatCoverageDate,
  formatDateRange,
  formatDaysSinceHousePassage,
  formatSenateWaitingSince,
  formatBillDate,
  formatVoteDate,
  formatWeekdayVoteDate,
  getBillColloquialName,
} from './billLabels'

describe('formatBillDocket', () => {
  it('re-exports shared bill docket formatting', () => {
    expect(formatBillDocket('hconres', 84, 119)).toBe('H.Con.Res. 84 · 119th Congress')
    expect(formatBillDocket('HJRES', 12, 119)).toBe('H.J.Res. 12 · 119th Congress')
  })
})

describe('getBillColloquialName', () => {
  it('prefers headline, then title, then the short bill id', () => {
    expect(
      getBillColloquialName({
        congress: 119,
        type: 'HR',
        number: 1,
        title: 'Lower Energy Costs Act',
        headline: 'House passes a broad energy package',
      }),
    ).toBe('House passes a broad energy package')
    expect(
      getBillColloquialName({
        congress: 119,
        type: 'S',
        number: 2,
        title: 'Public Lands Act',
      }),
    ).toBe('Public Lands Act')
    expect(getBillColloquialName({ congress: 119, type: 'HR', number: 99 })).toBe('H.R. 99')
  })
})

describe('formatVoteDate', () => {
  it('formats ISO dates as short month and day', () => {
    expect(formatVoteDate('2026-06-30')).toBe('Jun 30')
  })
})

describe('formatBillDate', () => {
  it('adds the year once the day alone could mean another year', () => {
    const now = new Date('2027-01-05T12:00:00')
    expect(formatBillDate('2026-12-21', now)).toBe('Dec 21')
    expect(formatBillDate('2025-04-24', now)).toBe('Apr 24, 2025')
  })
})

describe('calendarDaysSince', () => {
  it('counts whole days from an ISO date', () => {
    const now = new Date('2026-09-03T15:00:00')
    expect(calendarDaysSince('2026-09-03', now)).toBe(0)
    expect(calendarDaysSince('2026-09-02', now)).toBe(1)
    expect(calendarDaysSince('2026-07-21', now)).toBe(44)
    expect(formatDaysSinceHousePassage('2026-09-03', now)).toBe('House passed today')
    expect(formatDaysSinceHousePassage('2026-09-02', now)).toBe('1 day since House passage')
    expect(formatDaysSinceHousePassage('2026-07-21', now)).toBe('44 days since House passage')
    expect(formatSenateWaitingSince('2026-07-21', now)).toBe('44 days since House passage')
    expect(formatSenateWaitingSince('2026-09-10', now)).toBe('House Sep 10')
  })
})

describe('formatDateRange', () => {
  it('collapses a same-month span and keeps mixed months readable', () => {
    expect(formatDateRange('2026-08-19', '2026-08-19')).toBe('Aug 19')
    expect(formatDateRange('2026-08-19', '2026-08-24')).toBe('Aug 19–24')
    expect(formatDateRange('2026-08-19', '2026-09-02')).toBe('Aug 19 – Sep 2')
    expect(formatDateRange(null, null)).toBeNull()
  })

  it('keeps the year when a span crosses a calendar year', () => {
    expect(formatDateRange('2025-08-19', '2026-08-24')).toBe('Aug 19, 2025 – Aug 24, 2026')
    expect(formatDateRange('2025-01-10', '2026-01-15')).toBe('Jan 10, 2025 – Jan 15, 2026')
  })
})

describe('formatCoverageDate', () => {
  it('formats ISO dates with the year included', () => {
    expect(formatCoverageDate('2026-06-30')).toBe('Jun 30, 2026')
  })
})

describe('formatWeekdayVoteDate', () => {
  it('formats UTC calendar days with the weekday', () => {
    expect(formatWeekdayVoteDate('2026-08-31')).toBe('Monday, Aug 31')
    expect(formatWeekdayVoteDate('2026-09-14')).toBe('Monday, Sep 14')
  })
})
