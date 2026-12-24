import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../api/fetchJson'
import { clearMemberProfileCache } from '../api/memberProfileCache'
import { AppLayout } from '../layouts/AppLayout'
import Home from './Home'
import { makeFeedItem } from '../test/feedItemFixtures'
import {
  pageResponse,
  renderHome,
  stubHomeRouteDefaults,
} from '../test/homeRouteHarness'

const homeApi = vi.hoisted(() => ({
  fetchBill: vi.fn(),
  fetchFeed: vi.fn(),
  fetchMemberProfile: vi.fn(),
  fetchMembersSearch: vi.fn(),
  fetchPolicyAreas: vi.fn(),
  fetchVoteDefectors: vi.fn(),
  fetchSchedule: vi.fn(),
}))

const { fetchBill, fetchFeed, fetchSchedule } = homeApi

vi.mock('../api/client', () => homeApi)

describe('Home', () => {
  beforeEach(() => {
    fetchBill.mockReset()
    // jsdom has none; opening a linked bill scrolls to it.
    HTMLElement.prototype.scrollIntoView = vi.fn()
    stubHomeRouteDefaults(homeApi)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
    clearMemberProfileCache()
    document.body.style.overflow = ''
  })

  it('is one page: search, then votes and summaries, then the committee schedule', async () => {
    const { container } = renderHome()
    expect(await screen.findByRole('heading', { level: 3, name: 'Plain headline for readers' })).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeInTheDocument()
    const order = [
      screen.getByRole('searchbox', { name: 'Search bills' }),
      screen.getByRole('region', { name: 'Votes and summaries' }),
      screen.getByRole('region', { name: 'Committee schedule' }),
    ]
    for (const [index, el] of order.slice(1).entries()) {
      expect(order[index]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(container.querySelectorAll('aside')).toHaveLength(0)
    const nav = screen.getByRole('navigation', { name: 'On this page' })
    for (const link of within(nav).getAllByRole('link')) {
      expect(document.querySelector(link.getAttribute('href')!)).not.toBeNull()
    }
  })

  it('dates the feed by its newest vote, not by a newer introduction', async () => {
    fetchFeed.mockResolvedValue(
      pageResponse([
        makeFeedItem({ bill: { congress: 119, type: 'HR', number: 1, title: 'New' }, passage_votes: [], latest_passage_date: null, latest_activity_date: '2026-08-24' }),
        makeFeedItem({
          passage_votes: [
            { chamber: 'House', congress: 119, session: 2, roll_number: 1, question: 'On Passage', result: 'Passed', yeas: 220, nays: 210, date: '2026-08-20' },
          ],
        }),
      ]),
    )
    renderHome()
    expect(await screen.findByText(/2 bills · Latest vote Aug 20/)).toBeInTheDocument()
  })

  it('still shows the schedule when the feed fails, and retries the feed', async () => {
    fetchFeed.mockRejectedValueOnce(new Error('network down'))
    renderHome()
    expect(await screen.findByText("Couldn't load the feed.")).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Plain headline for readers')).toBeInTheDocument()
  })

  it('opens a bill from the schedule above the feed', async () => {
    const item = makeFeedItem({ bill: { congress: 119, type: 'HR', number: 33, title: 'Contracting bill' }, digest: null })
    fetchBill.mockResolvedValue({ item, status_checked: true })
    fetchSchedule.mockResolvedValue({
      upcoming: [],
      past: [
        {
          id: '1', congress: 119, chamber: 'House', day: '2026-07-01', starts_at: null, type: 'Markup', status: 'scheduled',
          title: 'Markup', committees: [], location: null, bill_count: 1, url: 'https://www.congress.gov/',
          bills: [{ congress: 119, type: 'HR', number: 33, headline: 'More public contracts' }],
        },
      ],
      has_more_past: false,
      checked_at: '2026-07-20T12:00:00.000Z',
    })
    renderHome()
    fireEvent.click(await screen.findByRole('button', { name: /More public contracts/ }))
    expect(await screen.findByRole('list', { name: 'Linked bill' })).toBeInTheDocument()
    expect(fetchBill).toHaveBeenCalledExactlyOnceWith('119-hr-33')
    expect(screen.getByTestId('search-params')).toHaveTextContent('bill=119-hr-33')
  })

  it('opens a linked bill that is not in the first page, above the feed, without paging through it', async () => {
    const target = makeFeedItem({
      bill: { congress: 119, type: 'HR', number: 1, title: 'Target' },
      digest: {
        headline: 'Deep linked bill',
        what_it_does: 'Target',
        key_points: ['Two'],
        terms_explained: [],
      },
    })
    fetchFeed
      .mockResolvedValueOnce(pageResponse([makeFeedItem()], { total: 2, has_more: true, offset: 0 }))
      .mockResolvedValueOnce(pageResponse([target], { total: 2, has_more: false, offset: 1 }))
    fetchBill.mockResolvedValue({ item: target, status_checked: true })
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView

    renderHome('/?bill=119-HR-1')

    const toggle = await screen.findByRole('button', { name: /Deep linked bill/i })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(screen.getByRole('list', { name: 'Linked bill' })).getByRole('button', { name: /Deep linked bill/i })).toBe(toggle)
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled())
    expect(fetchBill).toHaveBeenCalledExactlyOnceWith('119-hr-1')
    expect(fetchFeed).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/^Loading H\.R\. 1/)).not.toBeInTheDocument()

    // The page that also has it does not list it twice.
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(fetchFeed).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument())
    expect(screen.getAllByRole('button', { name: /Deep linked bill/i })).toHaveLength(1)
  })

  it('opens a linked bill when the feed is empty, as it is between Congresses', async () => {
    fetchFeed.mockResolvedValue(pageResponse([], { total: 0 }))
    fetchBill.mockResolvedValue({
      item: makeFeedItem({
        bill: { congress: 119, type: 'HR', number: 3000, title: 'Caring for Seniors Act' },
        digest: null,
        raw_summary_text: null,
      }),
      status_checked: true,
    })
    renderHome('/?bill=119-hr-3000')
    expect(await screen.findByRole('button', { name: /Caring for Seniors Act/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('We haven’t written a plain-English summary of this bill yet.')).toBeInTheDocument()
  })

  it('expands a bill when ?bill= is set after the feed already loaded', async () => {
    function JumpToBill() {
      const navigate = useNavigate()
      return (
        <button type="button" onClick={() => navigate('/?bill=119-s-2')}>
          Open deep link
        </button>
      )
    }
    render(
      <MemoryRouter
        initialEntries={['/']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route element={<AppLayout />}>
            <Route
              path="/"
              element={
                <>
                  <JumpToBill />
                  <Home />
                </>
              }
            />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    const toggle = await screen.findByRole('button', { name: /Plain headline for readers/i })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByRole('button', { name: 'Open deep link' }))
    await waitFor(() => {
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
    })
  })

  it('says so when Congress.gov has no such bill, and dismisses', async () => {
    fetchBill.mockRejectedValue(new ApiError('missing', 404, 'Not Found'))
    renderHome('/?bill=119-hr-99999')

    expect(await screen.findByText(/Congress\.gov has no H\.R\. 99999 in the 119th Congress/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(/Congress\.gov has no/)).not.toBeInTheDocument()
    expect(screen.getByTestId('search-params').textContent).not.toContain('bill=')
  })

  it('explains a malformed link without asking the API', async () => {
    renderHome('/?bill=junk')
    expect(await screen.findByText(/doesn’t name a bill we can read/)).toBeInTheDocument()
    expect(fetchBill).not.toHaveBeenCalled()
  })

  it('offers another try and Congress.gov when the linked bill could not be loaded', async () => {
    fetchBill.mockRejectedValueOnce(new ApiError('busy', 503, 'Service Unavailable'))
    renderHome('/?bill=119-hr-3000')
    expect(await screen.findByText(/Couldn’t load H\.R\. 3000 right now/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Read it on congress\.gov/ })).toHaveAttribute(
      'href',
      'https://www.congress.gov/bill/119th-congress/house-bill/3000',
    )

    fetchBill.mockResolvedValueOnce({
      item: makeFeedItem({ bill: { congress: 119, type: 'HR', number: 3000, title: 'Seniors' }, digest: null }),
      status_checked: false,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /Seniors/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/Couldn’t check the latest status of H\.R\. 3000/)).toBeInTheDocument()
  })

  it('writes the expanded bill into the URL and removes it on collapse', async () => {
    renderHome('/?chamber=Senate')
    const toggle = await screen.findByRole('button', { name: /Plain headline for readers/i })
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    await waitFor(() => {
      const search = screen.getByTestId('search-params').textContent ?? ''
      expect(search).toContain('chamber=Senate')
      expect(search).toContain('bill=119-s-2')
    })

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => {
      expect(screen.getByTestId('search-params')).toHaveTextContent('chamber=Senate')
      expect(screen.getByTestId('search-params').textContent).not.toContain('bill=')
    })
  })

  it('exposes a skip link targeting the main content landmark', async () => {
    renderHome()
    const skip = screen.getByRole('link', { name: 'Skip to content' })
    expect(skip).toHaveAttribute('href', '#content')
    expect(document.getElementById('content')?.tagName).toBe('MAIN')
    expect(await screen.findByText('Plain headline for readers')).toBeInTheDocument()
  })
})
