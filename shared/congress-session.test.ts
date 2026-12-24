import { describe, expect, it } from 'vitest'

import {
  activeSessionsAt,
  congressEnd,
  congressSessionAt,
  previousSession,
  SESSION_OVERLAP_DAYS,
} from './congress-session.mjs'
import { VOTE_LOOKBACK_DAYS } from './feed-constants'

const at = (iso: string) => congressSessionAt(new Date(iso))
const active = (iso: string) => activeSessionsAt(new Date(iso)).map((s) => `${s.congress}-${s.session}`)

describe('congress-session', () => {
  it('changes at noon Eastern on January 3', () => {
    expect(at('2026-12-24T12:00:00Z')).toEqual({ congress: 119, session: 2 })
    expect(at('2027-01-02T23:59:59Z')).toEqual({ congress: 119, session: 2 })
    expect(at('2027-01-03T16:59:59Z')).toEqual({ congress: 119, session: 2 })
    expect(at('2027-01-03T17:00:00Z')).toEqual({ congress: 120, session: 1 })
    expect(at('2027-01-10T10:00:00Z')).toEqual({ congress: 120, session: 1 })
  })

  it('knows the second session and earlier Congresses', () => {
    expect(at('2025-01-03T17:00:00Z')).toEqual({ congress: 119, session: 1 })
    expect(at('2028-01-01T00:00:00Z')).toEqual({ congress: 120, session: 1 })
    expect(at('2028-01-04T00:00:00Z')).toEqual({ congress: 120, session: 2 })
    expect(previousSession({ congress: 120, session: 1 })).toEqual({ congress: 119, session: 2 })
    expect(previousSession({ congress: 120, session: 2 })).toEqual({ congress: 120, session: 1 })
    expect(congressEnd(119).toISOString()).toBe('2027-01-03T17:00:00.000Z')
  })

  it('keeps the previous session active for as long as its votes can be in the feed', () => {
    expect(SESSION_OVERLAP_DAYS).toBe(VOTE_LOOKBACK_DAYS)
    expect(active('2027-01-02T10:00:00Z')).toEqual(['119-2'])
    expect(active('2027-01-04T10:00:00Z')).toEqual(['119-2', '120-1'])
    expect(active('2027-02-16T10:00:00Z')).toEqual(['119-2', '120-1'])
    expect(active('2027-02-18T10:00:00Z')).toEqual(['120-1'])
  })
})
