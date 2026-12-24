import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CommitteeMeeting, ScheduleResponse } from '../api/types'
import { CommitteeSchedule } from './CommitteeSchedule'

const { fetchSchedule } = vi.hoisted(() => ({ fetchSchedule: vi.fn() }))
vi.mock('../api/client', () => ({ fetchSchedule }))

let id = 0
const meeting = (extra: Partial<CommitteeMeeting>): CommitteeMeeting => ({
  id: String(++id), congress: 119, chamber: 'House', day: '2026-12-10', starts_at: '2026-12-10T15:00:00.000Z',
  type: 'Open Hearing', status: 'scheduled', title: 'Farm prices', committees: ['House Agriculture'],
  location: 'Longworth House Office Building, 1300', bills: [], bill_count: 0,
  url: 'https://www.congress.gov/event/119th-Congress/house-event/1', ...extra,
})
const schedule = (extra: Partial<ScheduleResponse>): ScheduleResponse => ({
  upcoming: [], past: [], has_more_past: false, checked_at: '2026-12-10T13:50:00.000Z', ...extra,
})
const bill = (number: number) => ({ congress: 119, type: 'HR', number, headline: `Headline ${number}` })
const show = async (data: ScheduleResponse) => {
  fetchSchedule.mockResolvedValue(data)
  const onOpenBill = vi.fn()
  render(<CommitteeSchedule enabled onOpenBill={onOpenBill} />)
  await screen.findByRole('heading', { name: /^Today/ })
  return onOpenBill
}

describe('CommitteeSchedule', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T01:00:00Z') }) // 8 PM on Dec 10 in Washington
    fetchSchedule.mockReset()
  })
  afterEach(() => vi.useRealTimers())

  it('splits today, upcoming and past by the day in Washington, in Eastern time', async () => {
    await show(schedule({
      upcoming: [meeting({}), meeting({ day: '2027-01-05', starts_at: null, title: 'New Congress', committees: [], location: null })],
      past: [meeting({ day: '2026-12-09', starts_at: '2026-12-09T19:30:00.000Z', title: 'Yesterday', committees: [], location: null })],
    }))
    expect(screen.getByRole('heading', { name: 'Today, Thursday, December 10' })).toBeInTheDocument()
    expect(screen.getByText('10:00 AM')).toBeInTheDocument()
    expect(screen.getByText('House Agriculture Committee')).toBeInTheDocument()
    expect(screen.getByText('Hearing · Longworth House Office Building, 1300')).toBeInTheDocument()
    expect(screen.getByText('Tuesday, January 5, 2027')).toBeInTheDocument()
    expect(screen.getByText('Time not given')).toBeInTheDocument()
    expect(screen.getByText('Wednesday, December 9')).toBeInTheDocument()
    expect(screen.getByText(/Last checked Dec 10, 8:50 AM/)).toBeInTheDocument()
  })

  it('says so when nothing is listed', async () => {
    await show(schedule({}))
    expect(screen.getByText('No committee meetings are listed for today.')).toBeInTheDocument()
    expect(screen.getByText('No later meetings are listed yet.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /^Past/ })).not.toBeInTheDocument()
  })

  it('opens a listed bill summary, and counts the ones without', async () => {
    const onOpenBill = await show(schedule({
      upcoming: [
        meeting({ bill_count: 9, bills: [1, 2, 3, 4, 5].map(bill) }),
        meeting({ title: 'No summaries', bill_count: 2 }),
      ],
    }))
    expect(screen.getByText('5 of 9 bills on the agenda have a summary')).toBeInTheDocument()
    expect(screen.getByText('2 bills on the agenda, with no summaries here yet')).toBeInTheDocument()
    expect(screen.queryByText('Headline 5')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5 summaries' }))
    fireEvent.click(screen.getByRole('button', { name: 'H.R. 5 Headline 5' }))
    expect(onOpenBill).toHaveBeenCalledExactlyOnceWith('119-hr-5')
  })

  it('marks canceled meetings and cuts very long titles', async () => {
    await show(schedule({ upcoming: [meeting({ status: 'canceled', title: `Business meeting ${'nominee '.repeat(60)}end` })] }))
    const row = screen.getByText('Canceled').closest('li')!
    expect(within(row).queryByText(/end$/)).not.toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: 'Show full title' }))
    expect(within(row).getByText(/end$/)).toBeInTheDocument()
  })

  it('adds earlier meetings below the ones shown', async () => {
    await show(schedule({ past: [meeting({ day: '2026-12-09', title: 'Yesterday' })], has_more_past: true }))
    fetchSchedule.mockResolvedValueOnce(schedule({ past: [meeting({ day: '2026-12-08', title: 'Before that' })] }))
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier meetings' }))
    expect(await screen.findByText('Before that')).toBeInTheDocument()
    expect(fetchSchedule).toHaveBeenLastCalledWith(1)
    expect(screen.getByText('Yesterday')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show earlier meetings' })).not.toBeInTheDocument()
  })

  it('offers a retry when the schedule fails to load', async () => {
    fetchSchedule.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(schedule({}))
    render(<CommitteeSchedule enabled onOpenBill={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load the schedule.")
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeInTheDocument()
  })
})
