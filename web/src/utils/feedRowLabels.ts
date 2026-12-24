import type { FeedItem, FeedPassageVote } from '../api/types'
import { decidingUntalliedPassage, untalliedMethod } from '@congress-tracker/shared/untallied-passage'
import { originChamberFromBillType } from '@congress-tracker/shared/bill-id'
import type { BillDigestContent, BillDigestInsideRow } from '@congress-tracker/shared/digest-api-types'
import {
  extractUnderlyingBillIdFromTitle,
  formatBillDocket,
  formatCollapsedDigestLead,
  formatExpandedCrsLead,
  formatShortBillId,
  isProceduralVote,
  normalizeDigestBullets,
  proceduralHeadline,
  trimDisplayTitle,
  voteIndicatesFailure,
} from '@congress-tracker/shared/feed-content'
import { formatProcessChipLabel } from '@congress-tracker/shared/bill-process-labels'

import {
  deriveTerminalStatus,
  UNSIGNED_LAW_EVENT,
  type BillTerminalStatus,
} from './billLifecycleStages'
import { TERMINAL_STATUS_PRESENTATION } from './terminalStatusPresentation'

export const FEED_SUMMARY_PENDING = 'We haven’t written a plain-English summary of this bill yet.'

/** Canonical bill summary for collapsed teasers and expanded detail. */
export interface FeedSummaryContent {
  whatItDoes: string | null
  keyPoints: string[]
  crsSummary: string | null
  pending: boolean
  /** Where each key point comes from in the bill ("Sec. 2"), parallel to keyPoints; empty for older summaries. */
  keyPointSections: Array<string | null>
  /** Groups of people the bill affects (1–3). */
  whoItAffects: string[]
  /** Long bills: what each major part does, with its share of the bill's text. */
  inside: BillDigestInsideRow[]
  /** Written from the title alone; replaced once the bill text is published. */
  provisional: boolean
}

export type FeedSummaryPrimary =
  | { kind: 'pending' }
  | { kind: 'what_it_does'; text: string }
  | { kind: 'crs'; text: string }
  | { kind: 'none' }

/** Presentation slots for the expanded detail summary block. */
export interface FeedSummarySectionsModel {
  primary: FeedSummaryPrimary
  keyPoints: Array<{ text: string; section: string | null }>
  whoItAffects: string[]
  inside: BillDigestInsideRow[]
  provisional: boolean
  crsDisclosure: string | null
}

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

export function getFeedTopic(item: FeedItem): string {
  // Full title/headline — never ellipsis-truncate. CSS must not line-clamp.
  if (item.digest?.headline) {
    return trimDisplayTitle(item.digest.headline)
  }

  const title = item.bill.title ?? ''
  const procedural = proceduralHeadline(title)
  if (procedural) return procedural

  if (title) {
    return trimDisplayTitle(title)
  }

  return formatBillDocket(item.bill.type, item.bill.number, item.bill.congress)
}

/** Single source of truth for digest / CRS / pending summary content. */
function toFeedSummaryContent(fields: {
  what_it_does?: string | null
  key_points?: string[] | null
  raw_summary_text?: string | null
  key_point_sections?: Array<string | null> | null
  who_it_affects?: string[] | null
  inside?: BillDigestInsideRow[] | null
  basis?: BillDigestContent['basis'] | null
}): FeedSummaryContent {
  const whatItDoes = fields.what_it_does?.trim() || null
  const keyPoints = normalizeDigestBullets(fields.key_points ?? [])
  const crsSummary = fields.raw_summary_text?.trim() || null
  const sections = fields.key_point_sections ?? []

  return {
    whatItDoes,
    keyPoints,
    crsSummary,
    pending: !whatItDoes && keyPoints.length === 0 && !crsSummary,
    // The worker stores key points already normalized (non-empty, trimmed), so indexes line up with the sections.
    keyPointSections: keyPoints.map((_, i) => sections[i]?.trim() || null),
    whoItAffects: [...new Set((fields.who_it_affects ?? []).map((w) => w.trim()).filter(Boolean))].slice(0, 3),
    inside: (fields.inside ?? [])
      .filter((row) => row.part?.trim() && row.summary?.trim())
      .map((row) => ({ ...row, section: row.section ?? null, share: typeof row.share === 'number' ? row.share : null })),
    provisional: fields.basis === 'title_only',
  }
}

/**
 * Older placeholder summaries were built from CRS text whose title heading got
 * glued onto the first sentence ("Earth MRI Act of 2026 This bill..."). Drop a
 * leading copy of the title or headline when a sentence follows it.
 */
export function stripGluedTitle(text: string | null | undefined, ...titles: Array<string | null | undefined>): string | null | undefined {
  if (!text) return text
  for (const raw of titles) {
    const title = raw?.trim().replace(/[.;,:]+$/, '')
    if (!title || title.length >= text.length) continue
    if (text.startsWith(title)) {
      const rest = text.slice(title.length)
      if (/^\s+(This|The|These|It|Under)\b/.test(rest)) return rest.trim()
    }
  }
  return text
}

export function getFeedSummaryContent(item: FeedItem): FeedSummaryContent {
  return toFeedSummaryContent({
    what_it_does: stripGluedTitle(item.digest?.what_it_does, item.digest?.headline, item.bill.title),
    key_points: item.digest?.key_points,
    raw_summary_text: item.raw_summary_text,
    key_point_sections: item.digest?.key_point_sections,
    who_it_affects: item.digest?.who_it_affects,
    inside: item.digest?.inside,
    basis: item.digest?.basis,
  })
}

/** Short teaser for the collapsed feed row (~25 words, first sentence). */
export function getCollapsedSummaryLead(content: FeedSummaryContent): string {
  if (content.pending) return FEED_SUMMARY_PENDING
  if (content.whatItDoes) return formatCollapsedDigestLead(content.whatItDoes)
  const firstKeyPoint = content.keyPoints[0]
  if (firstKeyPoint) return formatCollapsedDigestLead(firstKeyPoint)
  if (content.crsSummary) return formatCollapsedDigestLead(content.crsSummary)
  return FEED_SUMMARY_PENDING
}

/** Derive primary / key-points / CRS-disclosure slots from canonical content. */
export function getFeedSummarySectionsModel(
  content: FeedSummaryContent,
): FeedSummarySectionsModel {
  if (content.pending) {
    return { primary: { kind: 'pending' }, keyPoints: [], whoItAffects: [], inside: [], provisional: false, crsDisclosure: null }
  }

  const hasDigestSummary = Boolean(content.whatItDoes) || content.keyPoints.length > 0

  let primary: FeedSummaryPrimary
  let crsDisclosure: string | null = hasDigestSummary ? content.crsSummary : null

  if (content.whatItDoes) {
    primary = { kind: 'what_it_does', text: content.whatItDoes }
  } else if (!hasDigestSummary && content.crsSummary) {
    // One complete sentence for mobile — not the 25-word collapsed teaser, and not
    // the full multi-paragraph CRS. Longer official text stays in disclosure.
    const crsLead = formatExpandedCrsLead(content.crsSummary)
    primary = { kind: 'crs', text: crsLead }
    const collapsedFull = content.crsSummary.replace(/\s+/g, ' ').trim()
    crsDisclosure = collapsedFull === crsLead ? null : content.crsSummary
  } else {
    primary = { kind: 'none' }
  }

  return {
    primary,
    keyPoints: content.keyPoints.map((text, i) => ({ text, section: content.keyPointSections[i] ?? null })),
    whoItAffects: content.whoItAffects,
    inside: content.inside,
    provisional: content.provisional,
    crsDisclosure,
  }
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
