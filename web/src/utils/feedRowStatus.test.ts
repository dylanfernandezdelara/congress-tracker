import { describe, expect, it } from 'vitest'

import { makeFeedItem } from '../test/feedItemFixtures'
import { getBillLifecycleStages } from './billLifecycleStages'
import { getFeedRowDisplayDate } from './feedRowLabels'
import { getFeedRowStatus } from './feedRowStatus'
import { readableMemberName } from './sponsorLabels'

describe('getFeedRowStatus', () => {
  it('says what happened in one phrase with the party split', () => {
    const base = makeFeedItem()
    const vote = base.passage_votes[0]!
    const status = getFeedRowStatus({
      ...base,
      passage_votes: [
        {
          ...vote,
          party_splits: [
            { party: 'R', yeas: 47, nays: 2, party_line: 'yea' },
            { party: 'D', yeas: 14, nays: 30, party_line: 'nay' },
          ],
        },
      ],
    })
    expect(status.text).toBe('Passed the Senate 52–47')
    expect(status.partySplit).toBe('R 47–2 · D 14–30')
  })

  it('says how a bill passed when no roll call was taken', () => {
    const voice = { chamber: 'House' as const, date: '2026-07-01', result: 'Passed' as const, how: 'voice' as const }
    const item = makeFeedItem({ untallied_passages: [voice], latest_activity_date: '2026-07-01' })
    const status = getFeedRowStatus(item)
    expect(status.text).toBe('Passed the House by voice vote')
    // The Senate roll call's party split does not belong to the House voice vote.
    expect(status.partySplit).toBeNull()
    expect(getFeedRowDisplayDate(item)).toEqual({ iso: '2026-07-01', kind: 'vote' })
    expect(getBillLifecycleStages(item).stages.map((s) => [s.key, s.state])).toEqual([
      ['introduced', 'done'],
      ['senate', 'done'],
      ['house', 'done'],
      ['to_president', 'current'],
      ['outcome', 'pending'],
    ])

    const earlier = makeFeedItem({ untallied_passages: [{ ...voice, date: '2026-05-01' }] })
    expect(getFeedRowStatus(earlier).text).toBe('Passed the Senate 52–47')
  })

  it('flags a summary written before most of the text changed', () => {
    const status = getFeedRowStatus(
      makeFeedItem({
        text_changes: {
          summary_version: 'Reported in House',
          summary_version_date: '2026-04-09',
          latest_version: 'Engrossed Amendment Senate',
          latest_version_date: '2026-11-19',
          added_provisions: [{ label: '1101.', heading: 'Purposes' }],
          more_added_count: 78,
        },
      }),
    )
    expect(status.note).toBe('Text changed after summary')
  })
})

describe('readableMemberName', () => {
  it('puts the given name first and splits off the Congress.gov bracket', () => {
    expect(readableMemberName('Rep. Smucker, Lloyd [R-PA-11]')).toEqual({
      name: 'Rep. Lloyd Smucker',
      bracket: 'R-PA-11',
    })
  })

  it('passes other shapes through', () => {
    expect(readableMemberName('Sen. Bernard Sanders (local)')).toEqual({
      name: 'Sen. Bernard Sanders (local)',
      bracket: null,
    })
  })
})
