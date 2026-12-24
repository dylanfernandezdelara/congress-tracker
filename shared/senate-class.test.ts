import { describe, expect, it } from 'vitest'

import { stateHasSenateClass } from './senate-class'
import { US_STATE_OPTIONS } from './us-states'

const US_STATE_CODES = US_STATE_OPTIONS.map((option) => option.code)

describe('senate-class', () => {
  it('has 33, 33 and 34 seats, two per state', () => {
    const count = (c: 1 | 2 | 3) => US_STATE_CODES.filter((s) => stateHasSenateClass(s, c)).length
    expect([count(1), count(2), count(3)]).toEqual([33, 33, 34])
    for (const state of US_STATE_CODES) {
      const seats = ([1, 2, 3] as const).filter((c) => stateHasSenateClass(state, c)).length
      expect([0, 2]).toContain(seats) // 0: DC and territories
    }
  })

  it('uses Class II for 2026 and Class III for 2028', () => {
    expect(stateHasSenateClass('TX', 2)).toBe(true)
    expect(stateHasSenateClass('CA', 2)).toBe(false)
    expect(stateHasSenateClass('CA', 3)).toBe(true)
    expect(stateHasSenateClass('TX', 3)).toBe(false)
  })
})
