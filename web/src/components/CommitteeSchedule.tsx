import { useState } from 'react'

import { VOTE_LOOKBACK_DAYS } from '@congress-tracker/shared/feed-constants'
import { formatBillQueryParam, formatShortBillId } from '@congress-tracker/shared/bill-id'
import { easternIsoDay } from '@congress-tracker/shared/iso-day'

import { fetchSchedule } from '../api/client'
import type { CommitteeMeeting, ScheduleResponse } from '../api/types'
import { useAsyncData } from '../hooks/useAsyncData'

const FIRST_MEETINGS = 8
const FIRST_BILLS = 4
/** Titles run to 5,000 characters; past this one is cut at a word, with a button for the rest. */
const TITLE_CHARS = 180

const TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })
const CHECKED = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})

function dayLabel(day: string, today: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).format(new Date(`${day}T12:00:00Z`))
}

/** Congress.gov's labels in plain words. */
function typeLabel(type: string): string {
  const closed = /closed/i.test(type) ? ', closed to the public' : ''
  if (/markup/i.test(type)) return `Markup: members edit and vote on bills${closed}`
  if (/hearing/i.test(type)) return `Hearing${closed}`
  if (/business/i.test(type)) return `Business meeting${closed}`
  return `${type}${closed}`
}

/** "House Agriculture" → "House Agriculture Committee". */
function committeeLabel(name: string): string {
  return /committee|commission|\)$/i.test(name) ? name : `${name} Committee`
}

const STATUS_LABEL: Record<CommitteeMeeting['status'], string | null> = {
  scheduled: null,
  rescheduled: 'Rescheduled',
  postponed: 'Postponed',
  canceled: 'Canceled',
}

function MeetingTitle({ title }: { title: string }) {
  const [open, setOpen] = useState(false)
  const long = title.length > TITLE_CHARS + 40
  return (
    <>
      <h4 className="meeting-title">{long && !open ? `${title.slice(0, TITLE_CHARS).replace(/\s+\S*$/, '')}…` : title}</h4>
      {long ? (
        <button type="button" className="meeting-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show full title'}
        </button>
      ) : null}
    </>
  )
}

function MeetingBills({ meeting, onOpenBill }: { meeting: CommitteeMeeting; onOpenBill: (bill: string) => void }) {
  const [open, setOpen] = useState(false)
  const { bills, bill_count: listed } = meeting
  if (listed === 0) return null
  if (bills.length === 0) {
    return (
      <p className="meeting-meta">
        {listed === 1 ? '1 bill on the agenda, with no summary here yet' : `${listed} bills on the agenda, with no summaries here yet`}
      </p>
    )
  }
  const shown = open ? bills : bills.slice(0, FIRST_BILLS)
  return (
    <div className="meeting-bills">
      <p className="meeting-meta">
        {bills.length < listed ? `${bills.length} of ${listed} bills on the agenda have a summary` : 'On the agenda'}
      </p>
      <ul>
        {shown.map((bill) => (
          <li key={formatBillQueryParam(bill)}>
            <button type="button" className="meeting-bill" onClick={() => onOpenBill(formatBillQueryParam(bill))}>
              <span className="meeting-bill-id">{formatShortBillId(bill.type, bill.number)}</span> {bill.headline}
            </button>
          </li>
        ))}
      </ul>
      {bills.length > FIRST_BILLS && !open ? (
        <button type="button" className="meeting-more" onClick={() => setOpen(true)}>
          Show all {bills.length} summaries
        </button>
      ) : null}
    </div>
  )
}

function Meeting({ meeting, onOpenBill }: { meeting: CommitteeMeeting; onOpenBill: (bill: string) => void }) {
  const status = STATUS_LABEL[meeting.status]
  const off = meeting.status === 'canceled' || meeting.status === 'postponed'
  return (
    <li className={`meeting${off ? ' is-off' : ''}`}>
      <p className="meeting-time">{meeting.starts_at ? TIME.format(new Date(meeting.starts_at)) : 'Time not given'}</p>
      <div className="meeting-main">
        {status ? <p className="meeting-status">{status}</p> : null}
        <MeetingTitle title={meeting.title} />
        {meeting.committees.length > 0 ? (
          <p className="meeting-meta">{meeting.committees.map(committeeLabel).join('; ')}</p>
        ) : null}
        <p className="meeting-meta">{[typeLabel(meeting.type), meeting.location].filter(Boolean).join(' · ')}</p>
        <MeetingBills meeting={meeting} onOpenBill={onOpenBill} />
        <a className="meeting-source" href={meeting.url} target="_blank" rel="noopener noreferrer">
          Details on Congress.gov ↗
        </a>
      </div>
    </li>
  )
}

type DaysProps = { meetings: CommitteeMeeting[]; today: string; onOpenBill: (bill: string) => void }

function Days({ meetings, today, onOpenBill }: DaysProps) {
  const days = [...new Set(meetings.map((meeting) => meeting.day))]
  return days.map((day) => (
    <div key={day}>
      {day === today ? null : <p className="meeting-day">{dayLabel(day, today)}</p>}
      <ul className="meeting-list">
        {meetings
          .filter((meeting) => meeting.day === day)
          .map((meeting) => (
            <Meeting key={`${meeting.congress}-${meeting.id}`} meeting={meeting} onOpenBill={onOpenBill} />
          ))}
      </ul>
    </div>
  ))
}

/** Today's or the coming meetings: the first few, then all. */
function Ahead({ meetings, ...rest }: DaysProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Days meetings={open ? meetings : meetings.slice(0, FIRST_MEETINGS)} {...rest} />
      {meetings.length > FIRST_MEETINGS && !open ? (
        <button type="button" className="ghost-button" onClick={() => setOpen(true)}>
          Show all {meetings.length}
        </button>
      ) : null}
    </>
  )
}

/** Committee hearings and meetings: today, coming up, and past. */
export function CommitteeSchedule({ enabled, onOpenBill }: { enabled: boolean; onOpenBill: (bill: string) => void }) {
  const [retry, setRetry] = useState(0)
  const { data, error, isLoading } = useAsyncData<ScheduleResponse>({
    deps: [retry],
    enabled,
    load: () => fetchSchedule(),
    mapError: () => "Couldn't load the schedule.",
  })
  const [older, setOlder] = useState<{ past: CommitteeMeeting[]; more: boolean } | null>(null)
  const [olderState, setOlderState] = useState<'idle' | 'loading' | 'failed'>('idle')

  const today = easternIsoDay()
  const past = [...(data?.past ?? []), ...(older?.past ?? [])]
  const todays = data?.upcoming.filter((meeting) => meeting.day === today) ?? []
  const later = data?.upcoming.filter((meeting) => meeting.day > today) ?? []

  const loadOlder = async () => {
    setOlderState('loading')
    try {
      const page = await fetchSchedule(past.length)
      setOlder({ past: [...(older?.past ?? []), ...page.past], more: page.has_more_past })
      setOlderState('idle')
    } catch {
      setOlderState('failed')
    }
  }

  return (
    <section id="schedule" className="schedule" aria-labelledby="schedule-heading" aria-busy={isLoading || undefined}>
      <h2 id="schedule-heading" className="schedule-heading">
        Committee schedule
      </h2>
      <p className="schedule-note">
        Hearings and meetings listed on Congress.gov. Times are Eastern.
        {data?.checked_at ? ` Last checked ${CHECKED.format(new Date(data.checked_at))}.` : ''}
      </p>
      {error ? (
        <p className="schedule-empty" role="alert">
          {error}{' '}
          <button type="button" className="ghost-button" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </p>
      ) : !data ? (
        <p className="schedule-empty">Loading…</p>
      ) : !data.checked_at ? (
        <p className="schedule-empty">The schedule is not available yet.</p>
      ) : (
        <>
          <h3 className="schedule-part">Today, {dayLabel(today, today)}</h3>
          {todays.length > 0 ? (
            <Ahead meetings={todays} today={today} onOpenBill={onOpenBill} />
          ) : (
            <p className="schedule-empty">No committee meetings are listed for today.</p>
          )}
          <h3 className="schedule-part">Upcoming</h3>
          {later.length > 0 ? (
            <Ahead meetings={later} today={today} onOpenBill={onOpenBill} />
          ) : (
            <p className="schedule-empty">No later meetings are listed yet.</p>
          )}
          {past.length > 0 ? (
            <>
              <h3 className="schedule-part">Past {VOTE_LOOKBACK_DAYS} days</h3>
              <Days meetings={past} today={today} onOpenBill={onOpenBill} />
            </>
          ) : null}
          {(older?.more ?? data.has_more_past) ? (
            <button type="button" className="ghost-button" disabled={olderState === 'loading'} onClick={() => void loadOlder()}>
              {olderState === 'loading' ? 'Loading…' : olderState === 'failed' ? "Couldn't load. Try again" : 'Show earlier meetings'}
            </button>
          ) : null}
        </>
      )}
    </section>
  )
}
