import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useSearchParams } from 'react-router-dom'
import type { Mock } from 'vitest'

import { AppLayout } from '../layouts/AppLayout'
import Home from '../routes/Home'
/* Home mounts MemberProfileProvider so isolated rail/feed tests share one sheet. */
import { makeFeedItem } from './feedItemFixtures'

function SearchParamsProbe() {
  const [params] = useSearchParams()
  return <div data-testid="search-params">{params.toString()}</div>
}

export type HomeApiMocks = {
  /** Absent in suites that never open a `?bill=` link outside the feed. */
  fetchBill?: Mock
  fetchFeed: Mock
  fetchMemberProfile: Mock
  fetchMembersSearch: Mock
  fetchPolicyAreas: Mock
  fetchVoteDefectors: Mock
  fetchSchedule: Mock
}

function mockMatchMedia() {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

const routerFuture = {
  v7_startTransition: true,
  v7_relativeSplatPath: true,
} as const

export function renderHome(initialEntry = '/') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]} future={routerFuture}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route
            path="/"
            element={
              <>
                <SearchParamsProbe />
                <Home />
              </>
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

export function pageResponse(
  items: ReturnType<typeof makeFeedItem>[],
  overrides: Partial<{ total: number; has_more: boolean; offset: number }> = {},
) {
  return {
    items,
    total: overrides.total ?? items.length,
    limit: 15,
    offset: overrides.offset ?? 0,
    has_more: overrides.has_more ?? false,
  }
}

export function stubHomeRouteDefaults(api: HomeApiMocks) {
  api.fetchPolicyAreas.mockResolvedValue({
    items: ['Energy', 'Public Lands and Natural Resources'],
  })
  api.fetchMembersSearch.mockResolvedValue({ items: [], q: '', limit: 8 })
  api.fetchFeed.mockResolvedValue(
    pageResponse([
      makeFeedItem({
        bill: { congress: 119, type: 'S', number: 2, title: 'Sample Act' },
      }),
    ]),
  )
  api.fetchVoteDefectors?.mockResolvedValue({
    chamber: 'House',
    congress: 119,
    session: 2,
    roll_number: 9010,
    defectors: [
      {
        bioguide_id: 'LOCAL:H001',
        name: 'Rep. Sample Crossover (local)',
        party: 'D',
        state: 'CA',
        position: 'yea',
        party_line: 'nay',
        congress_gov_url: null,
      },
    ],
    party_splits: [
      { party: 'R', yeas: 207, nays: 5, party_line: 'yea' },
      { party: 'D', yeas: 2, nays: 203, party_line: 'nay' },
    ],
    member_votes_available: true,
    as_of: '2026-07-23T00:00:00.000Z',
  })
  api.fetchSchedule.mockResolvedValue({ upcoming: [], past: [], has_more_past: false, checked_at: '2026-07-20T12:00:00.000Z' })
  api.fetchMemberProfile.mockResolvedValue({
    bioguide_id: 'F000466',
    name: 'Brian Fitzpatrick',
    chamber: 'House',
    party: 'R',
    state: 'PA',
    district: 1,
    photo_url: 'https://example.com/fitz.jpg',
    congress_gov_url: 'https://www.congress.gov/member/brian-fitzpatrick/F000466',
    congress: 119,
    session: 2,
    votes_cast: 20,
    yea_count: 12,
    nay_count: 8,
    cross_vote_count: 5,
    cross_vote_label: 'occasional',
    recent_cross_votes: [],
    sponsored_bills: [],
    sponsored_bills_total: 0,
    member_votes_available: true,
    as_of: '2026-07-20T00:00:00.000Z',
  })
  mockMatchMedia()
}
