import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { SearchResult } from '../api/types'
import { ApiError } from '../api/fetchJson'
import { makeFeedItem } from '../test/feedItemFixtures'
import { renderHome, stubHomeRouteDefaults } from '../test/homeRouteHarness'

const homeApi = vi.hoisted(() => ({
  fetchBill: vi.fn(),
  fetchFeed: vi.fn(),
  fetchRecentLaws: vi.fn(),
  fetchRecentConfirmations: vi.fn(),
  fetchDefectors: vi.fn(),
  fetchMemberProfile: vi.fn(),
  fetchMembersSearch: vi.fn(),
  fetchPolicyAreas: vi.fn(),
  fetchSessionStats: vi.fn(),
  fetchTightnessStats: vi.fn(),
  fetchVoteDefectors: vi.fn(),
  fetchPortfolioStats: vi.fn(),
  fetchSchedule: vi.fn(),
  searchBills: vi.fn(),
}))
vi.mock('../api/client', () => homeApi)
const { fetchBill, fetchFeed, searchBills } = homeApi

const housing: SearchResult = {
  bill: { congress: 119, type: 'HR', number: 40, title: 'Housing Act' },
  policy_area: 'Housing and Community Development',
  digest: { headline: 'Renters would get longer notice', what_it_does: 'Sets a 60-day notice.', key_points: [], terms_explained: [] },
  raw_summary_text: null,
}
const unknown: SearchResult = {
  bill: { congress: 119, type: 'HR', number: 3000, title: null },
  policy_area: null,
  digest: null,
  raw_summary_text: null,
}
const response = (q: string, items: SearchResult[], extra = {}) => ({ q, is_bill_number: false, items, has_more: false, ...extra })
const input = () => screen.getByRole('searchbox', { name: 'Search bills' })
const params = () => screen.getByTestId('search-params').textContent

describe('Home search', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    stubHomeRouteDefaults(homeApi)
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => vi.useRealTimers())

  it('waits for a pause in typing, then shows results in place of the feed', async () => {
    searchBills.mockResolvedValue(response('housing', [housing]))
    renderHome()
    expect(await screen.findByText('Plain headline for readers')).toBeInTheDocument()

    vi.useFakeTimers()
    fireEvent.change(input(), { target: { value: 'housing' } })
    await act(async () => void vi.advanceTimersByTime(299))
    expect(searchBills).not.toHaveBeenCalled()
    await act(async () => void vi.advanceTimersByTime(1))
    vi.useRealTimers()

    expect(searchBills).toHaveBeenCalledExactlyOnceWith('housing')
    expect(await screen.findByText('Renters would get longer notice')).toBeInTheDocument()
    expect(screen.getByText('1 match')).toBeInTheDocument()
    expect(screen.queryByText('Plain headline for readers')).not.toBeInTheDocument()
    expect(fetchFeed).toHaveBeenCalledTimes(1)
    expect(params()).toBe('q=housing')
  })

  it('clears back to the feed from the button and from Escape', async () => {
    searchBills.mockResolvedValue(response('housing', [housing]))
    renderHome('/?q=housing')
    expect(await screen.findByText('Renters would get longer notice')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(await screen.findByText('Plain headline for readers')).toBeInTheDocument()
    expect(params()).toBe('')
    expect(input()).toHaveValue('')
  })

  it('opens a result in place with its full, current record, and closes back to the result', async () => {
    searchBills.mockResolvedValue(response('housing', [housing]))
    fetchBill.mockResolvedValue({ item: makeFeedItem({ ...housing }), status_checked: true })
    renderHome('/?q=housing')
    fireEvent.click(await screen.findByRole('button', { name: /Renters would get longer notice/ }))

    const open = await screen.findByRole('button', { name: /Renters would get longer notice/, expanded: true })
    expect(fetchBill).toHaveBeenCalledExactlyOnceWith('119-hr-40')
    expect(params()).toBe('q=housing&bill=119-hr-40')
    expect(screen.getByRole('link', { name: /Read on congress.gov/ })).toBeInTheDocument()

    fireEvent.click(open)
    await waitFor(() => expect(params()).toBe('q=housing'))
    expect(screen.getByRole('button', { name: /Renters would get longer notice/, expanded: false })).toBeInTheDocument()
  })

  it('opens a bill number on Enter, but not while it is still being typed', async () => {
    searchBills.mockImplementation(async (q: string) => response(q, [unknown], { is_bill_number: true }))
    fetchBill.mockResolvedValue({ item: makeFeedItem({ bill: { ...unknown.bill, title: 'Caring for Seniors Act' }, digest: null }), status_checked: true })
    renderHome('/?q=hr%203000')
    expect(await screen.findByRole('button', { name: /Open H\.R\. 3000/ })).toBeInTheDocument()
    expect(fetchBill).not.toHaveBeenCalled()

    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(await screen.findByRole('button', { name: /Caring for Seniors Act/, expanded: true })).toBeInTheDocument()
    expect(fetchBill).toHaveBeenCalledExactlyOnceWith('119-hr-3000')
  })

  it('opens a typed bill number when Enter comes before the pause', async () => {
    searchBills.mockImplementation(async (q: string) => response(q, [unknown], { is_bill_number: true }))
    fetchBill.mockRejectedValue(new ApiError('missing', 404, 'Not Found'))
    renderHome()
    await screen.findByText('Plain headline for readers')
    fireEvent.change(input(), { target: { value: 'hr 3000' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    const results = await screen.findByRole('region', { name: 'Search results' })
    expect(await within(results).findByText('Congress.gov has no H.R. 3000 in the 119th Congress.')).toBeInTheDocument()
  })

  it('says when nothing matches, and offers another try when search fails', async () => {
    searchBills.mockResolvedValueOnce(response('xyz', []))
    const { unmount } = renderHome('/?q=xyz')
    expect(await screen.findByText('No bill summaries match “xyz”.')).toBeInTheDocument()
    unmount()

    searchBills.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(response('housing', [housing]))
    renderHome('/?q=housing')
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Renters would get longer notice')).toBeInTheDocument()
  })

  it('never shows an earlier query’s late answer', async () => {
    const answers: Record<string, (value: unknown) => void> = {}
    searchBills.mockImplementation((q: string) => new Promise((resolve) => (answers[q] = resolve)))
    renderHome('/?q=first')
    await waitFor(() => expect(answers.first).toBeDefined())
    fireEvent.change(input(), { target: { value: 'second' } })
    fireEvent.keyDown(input(), { key: 'Enter' })
    await waitFor(() => expect(answers.second).toBeDefined())
    await act(async () => answers.second!(response('second', [housing])))
    await act(async () => answers.first!(response('first', [])))
    expect(screen.getByText('Renters would get longer notice')).toBeInTheDocument()
  })
})
