import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { togglePerson, toggleTopic } from '../hooks/useFollows'
import { makeFeedItem } from '../test/feedItemFixtures'
import { pageResponse, renderHome, stubHomeRouteDefaults } from '../test/homeRouteHarness'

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
}))
vi.mock('../api/client', () => homeApi)
const { fetchFeed, fetchMembersSearch, fetchPolicyAreas } = homeApi

const takano = { id: 'T000472', name: 'Rep. Mark Takano', party: 'D', state: 'CA' }
const bill = (number: number, headline: string, policy_area: string, sponsorId = 'X000001') =>
  makeFeedItem({
    bill: { congress: 119, type: 'HR', number, title: headline },
    policy_area,
    digest: { headline, what_it_does: 'Text.', key_points: [], terms_explained: [] },
    primary_sponsor: { bioguide_id: sponsorId, name: 'Rep. Takano, Mark [D-CA-39]', party: 'D', state: 'CA' },
  })
const health = bill(1, 'Health bill', 'Health')
const energy = bill(2, 'Energy bill', 'Energy', takano.id)
const taxes = bill(3, 'Tax bill', 'Taxation')
const stored = () => JSON.parse(localStorage.getItem('follows') ?? '{}')
const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))

describe('Following', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // The storage event is how the page hears about changes made outside it, as from another tab.
    localStorage.clear()
    window.dispatchEvent(new Event('storage'))
    stubHomeRouteDefaults(homeApi)
    HTMLElement.prototype.scrollIntoView = vi.fn()
    fetchFeed.mockResolvedValue(pageResponse([health, energy, taxes]))
    fetchPolicyAreas.mockResolvedValue({ items: ['Energy', 'Health', 'Taxation'] })
  })

  it('shows only bills a followed person sponsors or in a followed topic, and remembers the choice', async () => {
    toggleTopic('Health')
    togglePerson(takano)
    const { unmount } = renderHome()
    expect(await screen.findByText('Tax bill')).toBeInTheDocument()
    pick('Following')
    expect(screen.queryByText('Tax bill')).not.toBeInTheDocument()
    expect(screen.getByText('Health bill')).toBeInTheDocument()
    expect(screen.getByText('Energy bill')).toBeInTheDocument()
    expect(screen.getByText(/2 bills you follow/)).toBeInTheDocument()
    unmount()

    renderHome()
    expect(await screen.findByText('Health bill')).toBeInTheDocument()
    expect(screen.queryByText('Tax bill')).not.toBeInTheDocument()
    pick('All')
    expect(screen.getByText('Tax bill')).toBeInTheDocument()
  })

  it('reads the rest of the feed, and never sends what is followed', async () => {
    toggleTopic('Taxation')
    fetchFeed
      .mockResolvedValueOnce(pageResponse([health], { total: 2, has_more: true }))
      .mockResolvedValueOnce(pageResponse([taxes], { total: 2, offset: 1 }))
    renderHome()
    expect(await screen.findByText('Health bill')).toBeInTheDocument()
    pick('Following')
    expect(await screen.findByText('Tax bill')).toBeInTheDocument()
    expect(JSON.stringify(fetchFeed.mock.calls)).not.toContain('Taxation')
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('asks what to follow when nothing is followed, then fills in', async () => {
    renderHome()
    await screen.findByText('Health bill')
    pick('Following')
    fireEvent.click(screen.getByRole('button', { name: 'Choose people and topics' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Follow Energy' }))
    expect(screen.getByRole('button', { name: 'Follow Energy' })).toHaveAttribute('aria-pressed', 'true')
    expect(stored().topics).toEqual(['Energy'])
    expect(screen.getByText('Energy bill')).toBeInTheDocument()
  })

  it('finds a member by name to follow, and unfollows', async () => {
    fetchMembersSearch.mockResolvedValue({
      items: [{ bioguide_id: takano.id, name: 'Mark Takano', chamber: 'House', party: 'D', state: 'CA', district: 39 }],
      q: 'takano',
      limit: 8,
    })
    renderHome()
    await screen.findByText('Health bill')
    fireEvent.click(screen.getByRole('button', { name: 'Choose what to follow' }))
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Find a member of Congress' }), { target: { value: 'takano' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Follow Rep. Mark Takano (D-CA)' }))
    expect(stored().people).toEqual([takano])
    fireEvent.click(within(screen.getByRole('group', { name: 'People you follow' })).getByRole('button'))
    expect(stored().people).toEqual([])
  })

  it('says when nothing followed is in the feed, and where to look instead', async () => {
    toggleTopic('Animals')
    togglePerson({ ...takano, id: 'S000001', name: 'Sen. Someone' })
    renderHome()
    await screen.findByText('Health bill')
    pick('Following')
    expect(screen.getByText(/Nothing in the last 45 days/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open profile for Sen. Someone' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Search Animals' })).toBeInTheDocument()
  })

  it('follows the sponsor or topic from an open bill', async () => {
    renderHome()
    fireEvent.click(await screen.findByRole('button', { name: /Energy bill/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Follow Rep. Mark Takano' }))
    fireEvent.click(screen.getByRole('button', { name: 'Follow Energy' }))
    expect(screen.getByText('Following Energy')).toBeInTheDocument()
    await waitFor(() => expect(stored()).toMatchObject({ people: [takano], topics: ['Energy'] }))
  })

  it('ignores a damaged list', async () => {
    localStorage.setItem('follows', '{"people":[null,{"id":3}],"topics":"x"}')
    window.dispatchEvent(new Event('storage'))
    renderHome()
    await screen.findByText('Health bill')
    pick('Following')
    expect(screen.getByRole('button', { name: 'Choose people and topics' })).toBeInTheDocument()
  })
})
