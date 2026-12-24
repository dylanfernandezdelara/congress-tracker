import type { FeedItem, FeedPassageVote } from '../api/types'
import { decidingUntalliedPassage, untalliedMethod } from '@congress-tracker/shared/untallied-passage'
import { originChamberFromBillType } from '@congress-tracker/shared/bill-id'
import {
  extractUnderlyingBillIdFromTitle,
  formatShortBillId,
  isProceduralVote,
  proceduralHeadline,
  voteIndicatesFailure,
} from '@congress-tracker/shared/feed-content'
import { formatProcessChipLabel } from '@congress-tracker/shared/bill-process-labels'

import {
  deriveTerminalStatus,
  UNSIGNED_LAW_EVENT,
  type BillTerminalStatus,
} from './billLifecycleStages'
import { TERMINAL_STATUS_PRESENTATION } from './terminalStatusPresentation'

export type FeedStatusKind =
  | 'passed'
  | 'failed'
  | 'procedural'
  | 'none'
  | 'introduced'
  | 'law'
  | 'law_unsigned'
  | 'vetoed'

export interface FeedRowMeta {
  kind: FeedStatusKind
  outcomeLabel: string
  chamber: string | null
  margin: string | null
  billId: string
  /** Compact chip for bills awaiting signature, e.g. "President's desk · day 4/10". */
  presidentDeskChip: string | null
  /** Compact committee-process chip when useful, e.g. waiting in committee. */
  processChip: string | null
  /** Sponsor name on intro rows (no tally identity). */
  sponsorName?: string | null
}

export type FeedRowView = {
  meta: FeedRowMeta
  eventDisplay: string
  /** Extra tone class for the outcome badge (e.g. " text-pass"). */
  badgeToneClass: string
  showMarginChip: boolean
  showEventLine: boolean
  /** Extra tone class for the event line when visible. */
  eventToneClass: string
}

type FeedKindUi = {
  badgeToneClass: string
  eventToneClass: string
  /** When true, show margin chip only if margin text is present. */
  showMarginWhenPresent: boolean
  showEventLine: boolean
}

const FEED_KIND_UI: Record<FeedStatusKind, FeedKindUi> = {
  passed: {
    badgeToneClass: ' text-pass',
    eventToneClass: '',
    showMarginWhenPresent: true,
    showEventLine: false,
  },
  failed: {
    badgeToneClass: ' text-fail',
    eventToneClass: '',
    showMarginWhenPresent: true,
    showEventLine: false,
  },
  vetoed: {
    badgeToneClass: ' text-fail',
    eventToneClass: '',
    showMarginWhenPresent: true,
    showEventLine: false,
  },
  law: {
    badgeToneClass: ' text-law',
    eventToneClass: '',
    showMarginWhenPresent: true,
    showEventLine: false,
  },
  law_unsigned: {
    badgeToneClass: ' text-law',
    eventToneClass: ' feed-row-event--law',
    showMarginWhenPresent: true,
    showEventLine: false,
  },
  procedural: {
    badgeToneClass: '',
    eventToneClass: '',
    showMarginWhenPresent: false,
    showEventLine: true,
  },
  none: {
    badgeToneClass: '',
    eventToneClass: ' feed-row-event--muted',
    showMarginWhenPresent: false,
    showEventLine: false,
  },
  introduced: {
    badgeToneClass: '',
    eventToneClass: '',
    showMarginWhenPresent: false,
    showEventLine: false,
  },
}

function withPresentation(meta: FeedRowMeta, eventDisplay: string): FeedRowView {
  const ui = FEED_KIND_UI[meta.kind]
  return {
    meta,
    eventDisplay,
    badgeToneClass: ui.badgeToneClass,
    showMarginChip: ui.showMarginWhenPresent && Boolean(meta.margin),
    showEventLine: ui.showEventLine,
    eventToneClass: ui.eventToneClass,
  }
}

function lifecycleBadge(
  status: Exclude<BillTerminalStatus, null | 'pending_signature'>,
): Pick<FeedRowMeta, 'kind' | 'outcomeLabel'> {
  const presentation = TERMINAL_STATUS_PRESENTATION[status]
  return { kind: presentation.feedKind, outcomeLabel: presentation.chipLabel }
}

function presidentDeskChipLabel(item: FeedItem): string | null {
  const day = item.lifecycle?.derived.day_of_ten
  // day 0 = presented today; the ten-day count starts the following day.
  if (day === null || day === undefined || day === 0) {
    return "President's desk"
  }
  return `President's desk · day ${day}/10`
}

/** Compact chip from structured process status; omit when law/desk already dominate. */
function processChipLabel(item: FeedItem): string | null {
  const process = item.process
  if (!process) return null
  const committeeName =
    [...process.stages].reverse().find((stage) => stage.committee_name)?.committee_name ?? null
  return formatProcessChipLabel(process.current_status, committeeName)
}

export function getPrimaryPassageVote(item: FeedItem): FeedPassageVote | null {
  if (item.passage_votes.length === 0) return null

  return item.passage_votes.reduce((latest, vote) =>
    vote.date > latest.date ? vote : latest,
  )
}

export function getFeedRowDisplayDate(
  item: FeedItem,
): { iso: string; kind: 'vote' | 'signal' | 'intro' } {
  const signal = item.executive_signals?.[0]
  const signalDate = signal?.posted_at.slice(0, 10)
  const vote = getPrimaryPassageVote(item)
  const untallied = decidingUntalliedPassage(item)
  const introducedDate = item.lifecycle?.introduced_date?.slice(0, 10) ?? null
  // Chronology uses activity (votes + executive + intro). Fall back for older
  // payloads that only sent latest_passage_date; never read null passage as a date.
  const activityRaw = item.latest_activity_date ?? item.latest_passage_date
  const activityDate =
    activityRaw?.slice(0, 10) ?? signalDate ?? vote?.date ?? introducedDate ?? ''

  if (!activityDate) {
    return { iso: '', kind: vote ? 'vote' : signalDate ? 'signal' : introducedDate ? 'intro' : 'vote' }
  }

  if (signalDate && activityDate === signalDate) {
    return { iso: signalDate, kind: 'signal' }
  }

  if (vote && activityDate === vote.date) {
    return { iso: vote.date, kind: 'vote' }
  }

  if (untallied && activityDate === untallied.date) {
    return { iso: untallied.date, kind: 'vote' }
  }

  if (introducedDate && activityDate === introducedDate) {
    return { iso: introducedDate, kind: 'intro' }
  }

  return {
    iso: activityDate,
    kind: vote ? 'vote' : signalDate ? 'signal' : introducedDate ? 'intro' : 'vote',
  }
}

export function isProceduralFeedItem(item: FeedItem): boolean {
  const vote = getPrimaryPassageVote(item)
  if (!vote) return false
  return isProceduralVote(item.bill.title, vote.question)
}

/**
 * Suffix after "<Chamber> agreed/rejected Y–N".
 * Returns null when proceduralHeadline already names the underlying bill
 * ("Sets up House debate on H.R. …"), so the event line stays tally-only.
 */
function getProceduralEventSuffix(item: FeedItem): string | null {
  const title = item.bill.title ?? ''
  const shortBillId = formatShortBillId(item.bill.type, item.bill.number)

  if (extractUnderlyingBillIdFromTitle(title)) {
    return null
  }

  if (proceduralHeadline(title) !== null) {
    return `rule for ${shortBillId}`
  }

  return `procedural vote on ${shortBillId}`
}

/** Single derivation for collapsed-card meta + event copy + render flags. */
export function getFeedRowView(item: FeedItem): FeedRowView {
  const vote = getPrimaryPassageVote(item)
  const billId = formatShortBillId(item.bill.type, item.bill.number)
  const terminalStatus = deriveTerminalStatus(item.lifecycle)
  const processChip = processChipLabel(item)

  const untallied = decidingUntalliedPassage(item)
  if (untallied && (!terminalStatus || terminalStatus === 'pending_signature')) {
    const passed = untallied.result === 'Passed'
    const method = untalliedMethod(untallied)
    return withPresentation(
      {
        kind: passed ? 'passed' : 'failed',
        outcomeLabel: untallied.result,
        chamber: untallied.chamber,
        margin: method,
        billId,
        presidentDeskChip: passed && terminalStatus === 'pending_signature' ? presidentDeskChipLabel(item) : null,
        processChip: null,
      },
      `${untallied.result} ${passed ? 'the' : 'in the'} ${untallied.chamber}${method ? ` ${method}` : ''}`,
    )
  }

  if (!vote) {
    if (terminalStatus && terminalStatus !== 'pending_signature') {
      const badge = lifecycleBadge(terminalStatus)
      return withPresentation(
        {
          ...badge,
          chamber: null,
          margin: null,
          billId,
          presidentDeskChip: null,
          processChip: null,
        },
        terminalStatus === 'became_law_unsigned' ? UNSIGNED_LAW_EVENT : 'No vote recorded',
      )
    }

    if (getFeedRowDisplayDate(item).kind === 'intro') {
      const chamber = originChamberFromBillType(item.bill.type)
      return withPresentation(
        {
          kind: 'introduced',
          outcomeLabel: 'Introduced',
          chamber,
          margin: null,
          billId,
          presidentDeskChip: null,
          processChip,
          sponsorName: item.primary_sponsor?.name ?? null,
        },
        chamber ? `Introduced in the ${chamber}` : 'Introduced',
      )
    }

    return withPresentation(
      {
        kind: 'none',
        outcomeLabel: 'No vote',
        chamber: null,
        margin: null,
        billId,
        presidentDeskChip: null,
        processChip,
      },
      'No vote recorded',
    )
  }

  const margin = `${vote.yeas}–${vote.nays}`
  const procedural = isProceduralFeedItem(item)

  if (procedural) {
    const verb = voteIndicatesFailure(vote.result) ? 'rejected' : 'agreed'
    const tally = `${vote.chamber} ${verb} ${vote.yeas}–${vote.nays}`
    const suffix = getProceduralEventSuffix(item)
    return withPresentation(
      {
        kind: 'procedural',
        outcomeLabel: 'Procedural',
        chamber: vote.chamber,
        margin,
        billId,
        presidentDeskChip: null,
        processChip: null,
      },
      suffix ? `${tally} · ${suffix}` : tally,
    )
  }

  if (terminalStatus && terminalStatus !== 'pending_signature') {
    const badge = lifecycleBadge(terminalStatus)
    return withPresentation(
      {
        ...badge,
        chamber: vote.chamber,
        margin,
        billId,
        presidentDeskChip: null,
        processChip: null,
      },
      terminalStatus === 'became_law_unsigned'
        ? UNSIGNED_LAW_EVENT
        : `${margin} in the ${vote.chamber}`,
    )
  }

  const failed = voteIndicatesFailure(vote.result)
  const outcomeLabel = failed ? 'Failed' : 'Passed'
  const kind: FeedStatusKind = failed ? 'failed' : 'passed'
  const deskChip =
    terminalStatus === 'pending_signature' && !failed ? presidentDeskChipLabel(item) : null

  return withPresentation(
    {
      kind,
      outcomeLabel,
      chamber: vote.chamber,
      margin,
      billId,
      presidentDeskChip: deskChip,
      processChip: deskChip ? null : processChip,
    },
    // Badge/chips already carry outcome + bill; keep the chamber margin line.
    `${margin} in the ${vote.chamber}`,
  )
}
