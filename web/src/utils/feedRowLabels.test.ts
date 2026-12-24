import { describe, expect, it } from 'vitest'

import { makeFeedItem } from '../test/feedItemFixtures'
import {
  getFeedRowDisplayDate,
  getFeedRowView,
  getPrimaryPassageVote,
  isProceduralFeedItem,
} from './feedRowLabels'

describe('getFeedRowDisplayDate', () => {
  it('uses latest_activity_date for executive-linked bills with old passage votes', () => {
    const item = makeFeedItem({
      latest_passage_date: '2026-04-10',
      latest_activity_date: '2026-06-24',
      executive_signals: [
        {
          post_id: 'post-1',
          posted_at: '2026-06-24T14:26:00.000Z',
          summary: 'Executive post',
          quote: 'Quote text',
          source_url: 'https://example.com/post',
          informal: false,
        },
      ],
      passage_votes: [
        {
          chamber: 'House',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Passage of the Bill',
          result: 'Passed',
          yeas: 220,
          nays: 210,
          date: '2026-04-10',
        },
      ],
    })

    expect(getFeedRowDisplayDate(item)).toEqual({ iso: '2026-06-24', kind: 'signal' })
  })

  it('handles null latest_passage_date for executive-only bills', () => {
    const item = makeFeedItem({
      latest_passage_date: null,
      latest_activity_date: '2026-06-24T14:26:00.000Z',
      passage_votes: [],
      executive_signals: [
        {
          post_id: 'post-1',
          posted_at: '2026-06-24T14:26:00.000Z',
          summary: 'Executive post',
          quote: 'Quote text',
          source_url: 'https://example.com/post',
          informal: false,
        },
      ],
    })

    expect(getFeedRowDisplayDate(item)).toEqual({ iso: '2026-06-24', kind: 'signal' })
  })

  it('uses introduced_date as an intro activity date', () => {
    const item = makeFeedItem({
      latest_passage_date: null,
      latest_activity_date: '2026-09-03',
      passage_votes: [],
      lifecycle: {
        introduced_date: '2026-09-03',
        presented_date: null,
        signed_date: null,
        vetoed_date: null,
        became_law_date: null,
        law_kind: null,
        public_law: null,
        latest_action_date: '2026-09-03',
        latest_action_text: 'Introduced in Senate',
        derived: { status: null, day_of_ten: null, deadline_date: null, becomes_law_on: null },
      },
    })

    expect(getFeedRowDisplayDate(item)).toEqual({ iso: '2026-09-03', kind: 'intro' })
  })
})

describe('getFeedRowView', () => {
  it('labels intro-only rows as Introduced instead of No vote recorded', () => {
    const item = makeFeedItem({
      bill: {
        congress: 119,
        type: 'S',
        number: 9901,
        title: 'Ban Artificial Superintelligence Act',
      },
      digest: {
        headline: 'Sanders introduces a ban on artificial superintelligence',
        what_it_does: 'Would prohibit developing artificial superintelligence.',
        key_points: [],
        terms_explained: [],
      },
      latest_passage_date: null,
      latest_activity_date: '2026-09-03',
      passage_votes: [],
      lifecycle: {
        introduced_date: '2026-09-03',
        presented_date: null,
        signed_date: null,
        vetoed_date: null,
        became_law_date: null,
        law_kind: null,
        public_law: null,
        latest_action_date: '2026-09-03',
        latest_action_text: 'Introduced in Senate',
        derived: { status: null, day_of_ten: null, deadline_date: null, becomes_law_on: null },
      },
    })

    expect(getFeedRowView(item)).toEqual({
      meta: {
        kind: 'introduced',
        outcomeLabel: 'Introduced',
        chamber: 'Senate',
        margin: null,
        billId: 'S. 9901',
        presidentDeskChip: null,
        processChip: null,
        sponsorName: null,
      },
      eventDisplay: 'Introduced in the Senate',
      badgeToneClass: '',
      showMarginChip: false,
      showEventLine: false,
      eventToneClass: '',
    })
  })

  it('does not label executive-only rows as Introduced just because lifecycle has a date', () => {
    const item = makeFeedItem({
      latest_passage_date: null,
      latest_activity_date: '2026-06-24T14:26:00.000Z',
      passage_votes: [],
      lifecycle: {
        introduced_date: '2026-06-20',
        presented_date: null,
        signed_date: null,
        vetoed_date: null,
        became_law_date: null,
        law_kind: null,
        public_law: null,
        latest_action_date: '2026-06-20',
        latest_action_text: 'Introduced in House',
        derived: { status: null, day_of_ten: null, deadline_date: null, becomes_law_on: null },
      },
      executive_signals: [
        {
          post_id: 'post-1',
          posted_at: '2026-06-24T14:26:00.000Z',
          summary: 'Executive post',
          quote: 'Quote text',
          source_url: 'https://example.com/post',
          informal: false,
        },
      ],
    })

    expect(getFeedRowView(item).meta.kind).toBe('none')
    expect(getFeedRowView(item).eventDisplay).toBe('No vote recorded')
  })

  it('returns meta and de-duplicated event copy for a substantive pass', () => {
    const item = makeFeedItem({
      bill: { congress: 119, type: 'HR', number: 2913, title: 'Authorize support for Ukraine' },
      digest: null,
      raw_summary_text: null,
      passage_votes: [
        {
          chamber: 'Senate',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Passage of the Bill',
          result: 'Passed',
          yeas: 52,
          nays: 47,
          date: '2026-06-05',
        },
      ],
    })

    expect(getFeedRowView(item)).toEqual({
      meta: {
        kind: 'passed',
        outcomeLabel: 'Passed',
        chamber: 'Senate',
        margin: '52–47',
        billId: 'H.R. 2913',
        presidentDeskChip: null,
        processChip: null,
      },
      eventDisplay: '52–47 in the Senate',
      badgeToneClass: ' text-pass',
      showMarginChip: true,
      showEventLine: false,
      eventToneClass: '',
    })
  })

  it('uses structured process status for the committee chip, not current_label prose', () => {
    const item = makeFeedItem({
      process: {
        current_status: 'in_committee',
        current_label: 'In House Administration Committee · waiting for the committee to act',
        stages: [
          {
            date: '2026-03-10',
            label: 'Sent to House Administration Committee',
            activity_key: 'sent',
            chamber: 'House',
            committee_name: 'House Administration Committee',
            system_code: 'hsha00',
            parent_system_code: null,
            is_subcommittee: false,
            tally_text: null,
          },
        ],
      },
    })

    expect(getFeedRowView(item).meta.processChip).toBe('In House Administration')
  })

  it('returns meta and de-duplicated event copy for a substantive fail', () => {
    const item = makeFeedItem({
      bill: { congress: 119, type: 'HR', number: 8428, title: 'Rural hospital funding' },
      digest: null,
      raw_summary_text: null,
      passage_votes: [
        {
          chamber: 'House',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Passage of the Bill',
          result: 'Failed',
          yeas: 198,
          nays: 230,
          date: '2026-06-04',
        },
      ],
    })

    expect(getFeedRowView(item)).toEqual({
      meta: {
        kind: 'failed',
        outcomeLabel: 'Failed',
        chamber: 'House',
        margin: '198–230',
        billId: 'H.R. 8428',
        presidentDeskChip: null,
        processChip: null,
      },
      eventDisplay: '198–230 in the House',
      badgeToneClass: ' text-fail',
      showMarginChip: true,
      showEventLine: false,
      eventToneClass: '',
    })
  })

  it('supersedes Passed with LAW — UNSIGNED for unsigned enactment', () => {
    const item = makeFeedItem({
      bill: { congress: 119, type: 'HR', number: 6644, title: 'Housing Act' },
      passage_votes: [
        {
          chamber: 'Senate',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Passage of the Bill',
          result: 'Passed',
          yeas: 85,
          nays: 5,
          date: '2026-06-24',
        },
      ],
      lifecycle: {
        introduced_date: '2025-12-11',
        presented_date: '2026-06-29',
        signed_date: null,
        vetoed_date: null,
        became_law_date: '2026-07-11',
        law_kind: 'law_unsigned',
        public_law: 'Public Law 119-42',
        latest_action_date: '2026-07-11',
        latest_action_text: 'Became Public Law without signature.',
        derived: { status: null, day_of_ten: null, deadline_date: null, becomes_law_on: null },
      },
    })

    expect(getFeedRowView(item)).toEqual({
      meta: {
        kind: 'law_unsigned',
        outcomeLabel: 'Law — unsigned',
        chamber: 'Senate',
        margin: '85–5',
        billId: 'H.R. 6644',
        presidentDeskChip: null,
        processChip: null,
      },
      eventDisplay: "Became law without the President's signature",
      badgeToneClass: ' text-law',
      showMarginChip: true,
      showEventLine: false,
      eventToneClass: ' feed-row-event--law',
    })
  })

  it('keeps Passed and adds a President desk chip while pending signature', () => {
    const item = makeFeedItem({
      passage_votes: [
        {
          chamber: 'Senate',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Passage of the Bill',
          result: 'Passed',
          yeas: 85,
          nays: 5,
          date: '2026-06-24',
        },
      ],
      lifecycle: {
        introduced_date: '2025-12-11',
        presented_date: '2026-06-29',
        signed_date: null,
        vetoed_date: null,
        became_law_date: null,
        law_kind: null,
        public_law: null,
        latest_action_date: '2026-06-29',
        latest_action_text: 'Presented to President.',
        derived: {
          status: 'pending_signature',
          day_of_ten: 4,
          deadline_date: '2026-07-10',
          becomes_law_on: '2026-07-11',
        },
      },
    })

    expect(getFeedRowView(item).meta).toEqual({
      kind: 'passed',
      outcomeLabel: 'Passed',
      chamber: 'Senate',
      margin: '85–5',
      billId: 'S. 2',
      presidentDeskChip: "President's desk · day 4/10",
      processChip: null,
    })
  })

  it('hides the margin chip on procedural rows (tally is in the event line)', () => {
    const item = makeFeedItem({
      bill: {
        congress: 119,
        type: 'HR',
        number: 1,
        title:
          'Providing for consideration of the bill (H.R. 2913) to authorize support for Ukraine, and for other purposes.',
      },
      passage_votes: [
        {
          chamber: 'House',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Agreeing to the Resolution',
          result: 'Agreed to',
          yeas: 218,
          nays: 210,
          date: '2026-06-04',
        },
      ],
    })

    const view = getFeedRowView(item)
    expect(view.meta.kind).toBe('procedural')
    expect(view.showMarginChip).toBe(false)
    expect(view.showEventLine).toBe(true)
  })

  it('formats procedural agreed event copy with framing B', () => {
    const item = makeFeedItem({
      bill: {
        congress: 119,
        type: 'HRES',
        number: 512,
        title:
          'Providing for consideration of the bill (H.R. 2913) to authorize support for Ukraine, and for other purposes.',
      },
      passage_votes: [
        {
          chamber: 'House',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Agreeing to the Resolution',
          result: 'Agreed to',
          yeas: 218,
          nays: 210,
          date: '2026-06-04',
        },
      ],
    })

    const view = getFeedRowView(item)
    expect(view.meta.kind).toBe('procedural')
    expect(view.meta.outcomeLabel).toBe('Procedural')
    expect(view.eventDisplay).toBe('House agreed 218–210')
  })

  it('formats procedural rejected event copy with framing B', () => {
    const item = makeFeedItem({
      bill: {
        congress: 119,
        type: 'HR',
        number: 456,
        title:
          'Waiving a requirement of clause 6(a) of rule XIII with respect to consideration of certain resolutions reported from the Committee on Rules.',
      },
      passage_votes: [
        {
          chamber: 'House',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Agreeing to the Resolution',
          result: 'Rejected',
          yeas: 198,
          nays: 230,
          date: '2026-06-04',
        },
      ],
    })

    const view = getFeedRowView(item)
    expect(view.meta.kind).toBe('procedural')
    expect(view.eventDisplay).toBe('House rejected 198–230 · rule for H.R. 456')
  })

  it('classifies cloture votes as procedural via question pattern', () => {
    const item = makeFeedItem({
      bill: {
        congress: 119,
        type: 'S',
        number: 2282,
        title: 'A regular bill about infrastructure funding',
      },
      digest: null,
      raw_summary_text: null,
      passage_votes: [
        {
          chamber: 'Senate',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On the Cloture Motion',
          result: 'Passed',
          yeas: 60,
          nays: 40,
          date: '2026-06-05',
        },
      ],
    })

    expect(isProceduralFeedItem(item)).toBe(true)
    const view = getFeedRowView(item)
    expect(view.meta.kind).toBe('procedural')
    expect(view.eventDisplay).toBe('Senate agreed 60–40 · procedural vote on S. 2282')
  })
})

describe('isProceduralFeedItem', () => {
  it('classifies procedural items with a digest as procedural', () => {
    const item = makeFeedItem({
      bill: {
        congress: 119,
        type: 'HRES',
        number: 512,
        title:
          'Providing for consideration of the bill (H.R. 2913) to authorize support for Ukraine, and for other purposes.',
      },
      digest: {
        headline: 'Ukraine security assistance',
        what_it_does: 'Sets floor debate terms for the underlying bill.',
        key_points: [],
        terms_explained: [],
      },
    })

    expect(isProceduralFeedItem(item)).toBe(true)
  })
})

describe('getPrimaryPassageVote', () => {
  it('returns the vote with the latest date when multiple votes exist', () => {
    const older = {
      chamber: 'House' as const,
      congress: 119,
      session: 2,
      roll_number: 1,
      question: 'On Passage of the Bill',
      result: 'Passed',
      yeas: 220,
      nays: 210,
      date: '2026-01-15',
    }
    const newer = {
      chamber: 'Senate' as const,
      congress: 119,
      session: 2,
      roll_number: 2,
      question: 'On Passage of the Bill',
      result: 'Passed',
      yeas: 52,
      nays: 47,
      date: '2026-06-05',
    }

    expect(
      getPrimaryPassageVote(makeFeedItem({ digest: null, passage_votes: [older, newer] })),
    ).toBe(newer)
    expect(
      getPrimaryPassageVote(makeFeedItem({ digest: null, passage_votes: [newer, older] })),
    ).toBe(newer)
  })
})

describe('getFeedRowMeta via getFeedRowView', () => {
  it('extracts structured meta for a substantive pass', () => {
    const item = makeFeedItem({
      bill: { congress: 119, type: 'S', number: 2, title: 'Sample Act' },
    })

    expect(getFeedRowView(item).meta).toEqual({
      kind: 'passed',
      outcomeLabel: 'Passed',
      chamber: 'Senate',
      margin: '52–47',
      billId: 'S. 2',
      presidentDeskChip: null,
      processChip: null,
    })
  })

  it('extracts structured meta for procedural rows', () => {
    const item = makeFeedItem({
      bill: {
        congress: 119,
        type: 'HRES',
        number: 512,
        title:
          'Providing for consideration of the bill (H.R. 2913) to authorize support for Ukraine, and for other purposes.',
      },
      passage_votes: [
        {
          chamber: 'House',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Agreeing to the Resolution',
          result: 'Agreed to',
          yeas: 218,
          nays: 210,
          date: '2026-06-04',
        },
      ],
    })

    expect(getFeedRowView(item).meta).toEqual({
      kind: 'procedural',
      outcomeLabel: 'Procedural',
      chamber: 'House',
      margin: '218–210',
      billId: 'H.Res. 512',
      presidentDeskChip: null,
      processChip: null,
    })
  })
})

describe('getFeedEventDisplay via getFeedRowView', () => {
  it('shows de-duplicated vote copy for substantive rows', () => {
    const item = makeFeedItem()
    expect(getFeedRowView(item).eventDisplay).toBe('52–47 in the Senate')
  })

  it('omits debate-rule suffix when the procedural headline already names the bill', () => {
    const item = makeFeedItem({
      bill: {
        congress: 119,
        type: 'HRES',
        number: 512,
        title:
          'Providing for consideration of the bill (H.R. 2913) to authorize support for Ukraine, and for other purposes.',
      },
      passage_votes: [
        {
          chamber: 'House',
          congress: 119,
          session: 2,
          roll_number: 1,
          question: 'On Agreeing to the Resolution',
          result: 'Agreed to',
          yeas: 218,
          nays: 210,
          date: '2026-06-04',
        },
      ],
    })

    expect(getFeedRowView(item).eventDisplay).toBe('House agreed 218–210')
  })
})
