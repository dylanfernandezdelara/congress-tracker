import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import App from './App'

vi.mock('./api/client', () => ({
  fetchFeed: vi.fn().mockResolvedValue({
    items: [
      {
        bill: { congress: 119, type: 'S', number: 2, title: 'Sample Act' },
        policy_area: 'Defense',
        digest: {
          headline: 'Plain headline for readers',
          what_it_does: 'It does something important in plain language.',
          key_points: ['Point one'],
          terms_explained: [],
        },
        raw_summary_text: 'Official CRS summary text.',
        passage_votes: [],
        // No passage votes loaded — passage date is null; activity still drives chronology.
        latest_passage_date: null,
        latest_activity_date: '2026-06-05',
      },
    ],
    total: 1,
    limit: 50,
    offset: 0,
    has_more: false,
  }),
  fetchVoteDefectors: vi.fn().mockResolvedValue({
    chamber: 'House',
    congress: 119,
    session: 2,
    roll_number: 1,
    defectors: [],
    party_splits: [],
    member_votes_available: false,
    as_of: '2026-06-14T00:00:00.000Z',
  }),
  fetchPolicyAreas: vi.fn().mockResolvedValue({ items: [] }),
  fetchMembersSearch: vi.fn().mockResolvedValue({ items: [], q: '', limit: 8 }),
  fetchSchedule: vi.fn().mockResolvedValue({ upcoming: [], past: [], has_more_past: false, checked_at: null }),
}))

describe('App routing', () => {
  it('redirects unknown paths to the feed', async () => {
    window.history.pushState({}, '', '/unknown-path')
    render(<App />)

    expect(screen.getByRole('heading', { name: 'Track Congress' })).toBeInTheDocument()
    expect(await screen.findByText('Plain headline for readers')).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Committee schedule' })).toBeInTheDocument()
  })
})
