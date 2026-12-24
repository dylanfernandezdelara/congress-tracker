/**
 * The one place that knows what a bill summary looks like: how its fields are read, its headline, the short lead on a
 * closed row, and the full summary on an open one. A new summary format changes this file and nothing else in `web/`.
 */
import type { CSSProperties } from 'react'
import type { BillDigestContent, BillDigestInsideRow } from '@congress-tracker/shared/digest-api-types'
import {
  formatBillDocket,
  formatCollapsedDigestLead,
  formatExpandedCrsLead,
  normalizeDigestBullets,
  proceduralHeadline,
  trimDisplayTitle,
} from '@congress-tracker/shared/feed-content'

import type { SearchResult } from '../api/types'

/** What a summary is drawn from. Feed items and search results both have it. */
export type SummarizedBill = SearchResult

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

export function billHeadline(item: SummarizedBill): string {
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

export function getFeedSummaryContent(item: SummarizedBill): FeedSummaryContent {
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

function ScrollableCrsBody({ text, label }: { text: string; label: string }) {
  return (
    <div
      className="feed-row-summary-body feed-row-summary-body--scrollable"
      tabIndex={0}
      role="region"
      aria-label={label}
    >
      <p>{text}</p>
    </div>
  )
}

function PrimarySummarySection({ primary }: { primary: FeedSummaryPrimary }) {
  switch (primary.kind) {
    case 'pending':
      return (
        <section className="feed-row-detail-section">
          <p className="feed-row-summary-body feed-row-summary--pending">{FEED_SUMMARY_PENDING}</p>
        </section>
      )
    case 'what_it_does':
      return (
        <section className="feed-row-detail-section">
          <h3 className="feed-row-detail-heading">What it does</h3>
          <p className="feed-row-summary-body">{primary.text}</p>
        </section>
      )
    case 'crs':
      return (
        <section className="feed-row-detail-section">
          <h3 className="feed-row-detail-heading">Summary</h3>
          <p className="feed-row-summary-body">{primary.text}</p>
          <p className="feed-row-summary-provisional">
            Official summary from the Congressional Research Service. We haven&rsquo;t written a plain-English one yet.
          </p>
        </section>
      )
    case 'none':
      return null
    default: {
      const _exhaustive: never = primary
      return _exhaustive
    }
  }
}

function InsideSection({ rows }: { rows: BillDigestInsideRow[] }) {
  // Bars only when every part has a measured share; a partial set of bars would misstate the rest.
  const sized = rows.every((row) => row.share !== null)
  return (
    <section className="feed-row-detail-section">
      <h3 className="feed-row-detail-heading">What&rsquo;s inside</h3>
      <ul className="feed-row-inside" aria-label="What's inside">
        {rows.map((row, index) => (
          <li key={`${index}-${row.part}`} className="feed-row-inside-row">
            <div className="feed-row-inside-head">
              <span className="feed-row-inside-part">{row.part}</span>
              {sized && row.share !== null ? (
                <span className="feed-row-inside-share">{row.share < 1 ? '<1' : row.share}% of the bill</span>
              ) : null}
            </div>
            {sized && row.share !== null ? (
              <div className="feed-row-inside-bar" aria-hidden="true">
                <span style={{ '--share': `${Math.max(row.share, 1)}%` } as CSSProperties} />
              </div>
            ) : null}
            <p className="feed-row-inside-summary">{row.summary}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

type BillSummaryProps = {
  item: SummarizedBill
  /** The bill's text on Congress.gov; key points link their section there. */
  textUrl?: string | null
}

export function BillSummary({ item, textUrl = null }: BillSummaryProps) {
  const { primary, keyPoints, whoItAffects, inside, provisional, crsDisclosure } = getFeedSummarySectionsModel(
    getFeedSummaryContent(item),
  )

  return (
    <>
      <PrimarySummarySection primary={primary} />

      {provisional ? (
        <p className="feed-row-summary-provisional">
          Early summary from the bill&rsquo;s title. It updates when the full text is published.
        </p>
      ) : null}

      {whoItAffects.length > 0 ? (
        <section className="feed-row-detail-section">
          <h3 className="feed-row-detail-heading">Who it affects</h3>
          <ul className="feed-row-affects" aria-label="Who it affects">
            {whoItAffects.map((group) => (
              <li key={group} className="feed-row-affects-chip">
                {group}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {keyPoints.length > 0 ? (
        <section className="feed-row-detail-section">
          <h3 className="feed-row-detail-heading">Key points</h3>
          <ul className="feed-row-summary-bullets" aria-label="Key points">
            {keyPoints.map((point, index) => (
              <li key={`${index}-${point.text}`}>
                {point.text}
                {point.section ? (
                  <>
                    {' '}
                    {textUrl ? (
                      <a
                        className="feed-row-section-ref"
                        href={textUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`${point.section}, full bill text on Congress.gov (opens in a new tab)`}
                      >
                        {point.section}
                      </a>
                    ) : (
                      <span className="feed-row-section-ref">{point.section}</span>
                    )}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {inside.length > 0 ? <InsideSection rows={inside} /> : null}

      {crsDisclosure ? (
        <details className="feed-row-crs-details">
          <summary className="feed-row-crs-details-summary">Official CRS summary</summary>
          <ScrollableCrsBody text={crsDisclosure} label="Official CRS summary" />
        </details>
      ) : null}
    </>
  )
}

/** The short lead under the headline of a closed row. */
export function BillSummaryLead({ item, id }: { item: SummarizedBill; id?: string }) {
  const content = getFeedSummaryContent(item)
  return (
    <div
      id={id}
      data-feed-summary
      className={`feed-row-summary${content.pending ? ' feed-row-summary--pending' : ''}`}
    >
      <p className="feed-row-teaser">{getCollapsedSummaryLead(content)}</p>
    </div>
  )
}
