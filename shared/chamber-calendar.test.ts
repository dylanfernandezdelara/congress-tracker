import { describe, expect, it } from 'vitest'

import {
  calendarSource,
  HOUSE_SESSION_RANGES,
  SENATE_NON_LEGISLATIVE,
  isIsoDayInRanges,
  isPublishedSessionDay,
  publishedRecess,
  publishedRecessLabel,
  publishedReturnDay,
} from './chamber-calendar'

describe('chamber calendars', () => {
  it('keeps House session ranges ordered and non-overlapping', () => {
    for (let i = 0; i < HOUSE_SESSION_RANGES.length; i += 1) {
      const range = HOUSE_SESSION_RANGES[i]!
      expect(range.start <= range.end).toBe(true)
      if (i === 0) continue
      expect(HOUSE_SESSION_RANGES[i - 1]!.end < range.start).toBe(true)
    }
  })

  it('keeps Senate out-of-session ranges ordered and non-overlapping', () => {
    for (let i = 0; i < SENATE_NON_LEGISLATIVE.length; i += 1) {
      const range = SENATE_NON_LEGISLATIVE[i]!
      expect(range.start <= range.end).toBe(true)
      if (i === 0) continue
      expect(SENATE_NON_LEGISLATIVE[i - 1]!.end < range.start).toBe(true)
    }
  })

  it('matches the published House gold blocks for January and March', () => {
    expect(isPublishedSessionDay('House', '2026-01-09')).toBe(true)
    expect(isPublishedSessionDay('House', '2026-01-10')).toBe(false)
    expect(isPublishedSessionDay('House', '2026-01-23')).toBe(true)
    expect(isPublishedSessionDay('House', '2026-01-24')).toBe(false)
    expect(isPublishedSessionDay('House', '2026-03-19')).toBe(true)
  })
})

describe('publishedRecess', () => {
  it('returns House Aug 31 and Senate Sep 14 during the August district work period', () => {
    expect(publishedReturnDay('House', '2026-08-27')).toBe('2026-08-31')
    expect(publishedReturnDay('Senate', '2026-08-27')).toBe('2026-09-14')
    expect(publishedRecessLabel('House', '2026-08-27')).toBe('District work period')
    expect(publishedRecessLabel('Senate', '2026-08-27')).toBe('State work period')
  })

  it('keeps the Senate out through the weekend after its state work period', () => {
    expect(publishedReturnDay('Senate', '2026-09-12')).toBe('2026-09-14')
    expect(publishedRecess('Senate', '2026-09-12')?.end).toBe('2026-09-13')
    expect(publishedReturnDay('Senate', '2026-09-14')).toBeNull()
  })

  it('does not invent a House return on a published session day', () => {
    expect(isPublishedSessionDay('House', '2026-08-31')).toBe(true)
    expect(publishedReturnDay('House', '2026-08-31')).toBeNull()
  })

  it('treats the House Labor Day gap as a district work period back Sep 14', () => {
    expect(isIsoDayInRanges('2026-09-04', HOUSE_SESSION_RANGES)).toBe(false)
    expect(publishedReturnDay('House', '2026-09-04')).toBe('2026-09-14')
  })

  it('does not call a short Senate holiday week a recess', () => {
    expect(publishedReturnDay('Senate', '2026-05-06')).toBeNull()
    expect(publishedRecessLabel('Senate', '2026-05-06')).toBeNull()
  })

  it('returns Senate first in the April stretch', () => {
    expect(publishedReturnDay('Senate', '2026-04-05')).toBe('2026-04-13')
    expect(publishedReturnDay('House', '2026-04-05')).toBe('2026-04-14')
  })

  it('crosses into 2027: both chambers return when the 120th Congress convenes', () => {
    expect(publishedReturnDay('Senate', '2026-12-28')).toBe('2027-01-03')
    expect(publishedReturnDay('House', '2026-12-28')).toBe('2027-01-03')
    expect(publishedReturnDay('House', '2027-01-02')).toBe('2027-01-03')
    expect(isPublishedSessionDay('House', '2027-01-03')).toBe(true)
    expect(isPublishedSessionDay('Senate', '2027-01-03')).toBe(true)
    expect(isPublishedSessionDay('Senate', '2027-01-04')).toBe(true)
    expect(isPublishedSessionDay('Senate', '2027-01-10')).toBe(false)
  })

  it('knows the 2027 August breaks', () => {
    expect(publishedReturnDay('House', '2027-08-15')).toBe('2027-09-07')
    expect(publishedReturnDay('Senate', '2027-08-15')).toBe('2027-09-13')
  })

  it('names the calendar of the year asked about, else the newest', () => {
    expect(calendarSource('House', '2026-12-28').year).toBe(2026)
    expect(calendarSource('House', '2027-01-04').year).toBe(2027)
    expect(calendarSource('Senate', '2028-01-04').year).toBe(2027)
  })

  it('returns null outside the published calendars', () => {
    expect(publishedReturnDay('House', '2028-08-27')).toBeNull()
    expect(publishedReturnDay('Senate', 'not-a-date')).toBeNull()
  })
})
