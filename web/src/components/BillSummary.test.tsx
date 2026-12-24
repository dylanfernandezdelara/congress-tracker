import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { makeFeedItem } from '../test/feedItemFixtures'
import {
  BillSummary,
  billHeadline,
  FEED_SUMMARY_PENDING,
  getCollapsedSummaryLead,
  getFeedSummaryContent,
  getFeedSummarySectionsModel,
  type FeedSummaryContent,
  type SummarizedBill,
} from './BillSummary'

/** A bill whose stored summary has exactly these parts. */
function summarized(parts: Partial<FeedSummaryContent> = {}): SummarizedBill {
  const hasDigest = parts.whatItDoes != null || parts.keyPoints != null
  return makeFeedItem({
    digest: hasDigest
      ? {
          headline: 'Headline',
          what_it_does: parts.whatItDoes ?? '',
          key_points: parts.keyPoints ?? [],
          terms_explained: [],
          key_point_sections: parts.keyPointSections,
          who_it_affects: parts.whoItAffects,
          inside: parts.inside,
          ...(parts.provisional ? { basis: 'title_only' as const } : {}),
        }
      : null,
    raw_summary_text: parts.crsSummary ?? null,
  })
}

describe('BillSummary', () => {
  it('shows who the bill affects, links each key point to its section, and sizes the parts of a long bill', () => {
    render(
      <BillSummary
        textUrl="https://www.congress.gov/bill/119th-congress/house-bill/1/text"
        item={summarized({
          whatItDoes: 'Extends tax cuts and changes Medicaid.',
          keyPoints: ['Extends lower tax rates', 'Adds Medicaid work rules'],
          keyPointSections: ['Sec. 70101', null],
          whoItAffects: ['taxpayers', 'Medicaid enrollees'],
          inside: [
            { part: 'Taxes', summary: 'Extends the 2017 tax cuts', section: 'Title VII', share: 42 },
            { part: 'Border', summary: 'Funds detention', section: 'Title IX', share: 9 },
          ],
        })}
      />,
    )

    expect(screen.getByRole('list', { name: 'Who it affects' })).toHaveTextContent('taxpayersMedicaid enrollees')
    const ref = screen.getByRole('link', { name: 'Sec. 70101, full bill text on Congress.gov (opens in a new tab)' })
    expect(ref).toHaveAttribute('href', 'https://www.congress.gov/bill/119th-congress/house-bill/1/text')
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'What’s inside' })).toBeInTheDocument()
    expect(screen.getByText('42% of the bill')).toBeInTheDocument()
    const bars = document.querySelectorAll<HTMLElement>('.feed-row-inside-bar > span')
    expect(bars).toHaveLength(2)
    expect(bars[0]!.style.getPropertyValue('--share')).toBe('42%')
    expect(screen.queryByText(/Early summary/)).toBeNull()
  })

  it('shows no bars unless every part has a measured share', () => {
    render(
      <BillSummary
        item={summarized({
          whatItDoes: 'Does two things.',
          inside: [
            { part: 'Taxes', summary: 'Extends cuts', section: 'Title VII', share: null },
            { part: 'Food', summary: 'Changes SNAP', section: 'Title I', share: 9 },
          ],
        })}
      />,
    )

    expect(screen.getByText('Changes SNAP')).toBeInTheDocument()
    expect(document.querySelectorAll('.feed-row-inside-bar')).toHaveLength(0)
    expect(screen.queryByText(/of the bill/)).toBeNull()
  })

  it('shows a section as plain text without a text URL, and adds nothing for an older summary', () => {
    render(
      <BillSummary
        item={summarized({ whatItDoes: 'Older summary.', keyPoints: ['A point', 'B point'], keyPointSections: ['Sec. 2', null] })}
      />,
    )

    expect(screen.getByText('Sec. 2')).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
    for (const name of ['Who it affects', 'What’s inside']) expect(screen.queryByRole('heading', { name })).toBeNull()
    expect(screen.queryByText(/Early summary/)).toBeNull()
  })

  it('marks a summary written from the title alone as provisional', () => {
    render(<BillSummary item={summarized({ whatItDoes: 'Names a post office.', provisional: true })} />)

    expect(screen.getByText('Early summary from the bill’s title. It updates when the full text is published.')).toBeInTheDocument()
  })

  it('renders pending copy when no summary sources exist', () => {
    render(<BillSummary item={summarized()} />)

    expect(screen.getByText('We haven’t written a plain-English summary of this bill yet.')).toBeInTheDocument()
  })

  it('renders what it does and key points with CRS in a disclosure', () => {
    render(
      <BillSummary
        item={summarized({
          whatItDoes: 'It does something important in plain language.',
          keyPoints: ['Point one'],
          crsSummary: 'Official CRS summary text.',
        })}
      />,
    )

    expect(screen.getByRole('heading', { name: 'What it does' })).toBeInTheDocument()
    expect(
      screen.getByText('It does something important in plain language.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Key points' })).toBeInTheDocument()
    expect(screen.getByText('Point one')).toBeInTheDocument()
    expect(screen.getByText('Official CRS summary')).toBeInTheDocument()
    expect(screen.getAllByText('Official CRS summary text.')).toHaveLength(1)
  })

  it('renders a short complete CRS sentence and puts the full CRS in disclosure', () => {
    const crs =
      'This concurrent resolution directs the President to remove U.S. Armed Forces from hostilities against Iran or any part of its government or military unless a declaration of war or specific statutory authorization has been enacted. Congress retains the power to authorize force.'
    render(<BillSummary item={summarized({ crsSummary: crs })} />)

    expect(screen.getByRole('heading', { name: 'Summary' })).toBeInTheDocument()
    const body = document.querySelector('.feed-row-detail-section .feed-row-summary-body')
    expect(body).toHaveTextContent(
      'This concurrent resolution directs the President to remove U.S. Armed Forces from hostilities against Iran or any part of its government or military unless a declaration of war or specific statutory authorization has been enacted.',
    )
    expect(body?.textContent?.endsWith('…')).toBe(false)
    expect(body?.textContent?.length).toBeLessThan(crs.length)
    expect(screen.getByText('Official CRS summary')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Official CRS summary' })).toHaveTextContent(crs)
  })

  it('keeps a short CRS as the primary summary without a redundant disclosure', () => {
    const crs = 'This bill funds rural hospitals.'
    render(<BillSummary item={summarized({ crsSummary: crs })} />)

    expect(screen.getByRole('heading', { name: 'Summary' })).toBeInTheDocument()
    expect(screen.getByText(crs)).toBeInTheDocument()
    expect(screen.queryByText('Official CRS summary')).toBeNull()
  })

  it('shows CRS only in the disclosure when key points exist without a lead', () => {
    render(
      <BillSummary
        item={summarized({
          keyPoints: ['Point one'],
          crsSummary: 'Official CRS summary text.',
        })}
      />,
    )

    expect(screen.queryByRole('heading', { name: 'Summary' })).not.toBeInTheDocument()
    expect(screen.getByText('Official CRS summary')).toBeInTheDocument()
    expect(screen.getAllByText('Official CRS summary text.')).toHaveLength(1)
  })
})

describe('billHeadline', () => {
  it('shows the full official title without ellipsis truncation when digest is missing', () => {
    const title =
      'Establishing the congressional budget for the United States Government for fiscal year 2027 and setting forth the appropriate budgetary levels for fiscal years 2028 through 2036.'
    const item = makeFeedItem({
      digest: null,
      bill: {
        congress: 119,
        type: 'HCONRES',
        number: 113,
        title,
      },
    })

    expect(billHeadline(item)).toBe(title)
    expect(billHeadline(item).endsWith('…')).toBe(false)
  })

  it('strips only the boilerplate suffix from official titles', () => {
    const item = makeFeedItem({
      digest: null,
      bill: {
        congress: 119,
        type: 'HR',
        number: 9001,
        title:
          'To authorize appropriations for fiscal year 2026 for military activities of the Department of Defense, and for other purposes.',
      },
    })

    expect(billHeadline(item)).toBe(
      'To authorize appropriations for fiscal year 2026 for military activities of the Department of Defense',
    )
  })

  it('keeps long digest headlines intact (no ellipsis soft-cut)', () => {
    const longHeadline =
      'Directing the President pursuant to section 5(c) of the War Powers Resolution to remove United States Armed Forces from hostilities in Lebanon.'
    const item = makeFeedItem({
      digest: {
        headline: longHeadline,
        what_it_does: 'Requires withdrawal of U.S. forces from hostilities in Lebanon.',
        key_points: [],
        terms_explained: [],
      },
    })

    expect(billHeadline(item)).toBe(longHeadline)
  })
})

const NO_V3_FIELDS = { keyPointSections: [], whoItAffects: [], inside: [], provisional: false }
const NO_V3_MODEL = { whoItAffects: [], inside: [], provisional: false }

describe('getFeedSummaryContent', () => {
  it('prefers digest what_it_does and keeps CRS for disclosure', () => {
    const item = makeFeedItem({
      digest: {
        headline: 'Sample headline',
        what_it_does: 'Plain-language implications from the digest.',
        key_points: ['Fallback point'],
        terms_explained: [],
      },
      raw_summary_text: 'Official CRS summary text.',
    })

    expect(getFeedSummaryContent(item)).toEqual({
      whatItDoes: 'Plain-language implications from the digest.',
      keyPoints: ['Fallback point'],
      crsSummary: 'Official CRS summary text.',
      pending: false,
      ...NO_V3_FIELDS,
      keyPointSections: expect.any(Array),
    })
  })

  it('keeps CRS text when digest is missing', () => {
    const item = makeFeedItem({
      digest: null,
      raw_summary_text:
        'No Aid for Ghost Students Act\n\nThis bill blocks federal aid for students enrolled at institutions with no physical campus.',
    })

    const summary = getFeedSummaryContent(item)
    expect(summary.pending).toBe(false)
    expect(summary.whatItDoes).toBeNull()
    expect(summary.keyPoints).toEqual([])
    expect(summary.crsSummary).toContain('This bill blocks federal aid')
  })

  it('keeps key points when digest lacks what_it_does', () => {
    const item = makeFeedItem({
      digest: {
        headline: 'Sample headline',
        what_it_does: '',
        key_points: ['Requires agencies to publish contract performance data'],
        terms_explained: [],
      },
      raw_summary_text: null,
    })

    expect(getFeedSummaryContent(item)).toEqual({
      whatItDoes: null,
      keyPoints: ['Requires agencies to publish contract performance data'],
      crsSummary: null,
      pending: false,
      ...NO_V3_FIELDS,
      keyPointSections: expect.any(Array),
    })
  })

  it('returns pending when no summary sources exist', () => {
    expect(getFeedSummaryContent(makeFeedItem({ digest: null, raw_summary_text: null }))).toEqual({
      whatItDoes: null,
      keyPoints: [],
      crsSummary: null,
      pending: true,
      ...NO_V3_FIELDS,
      keyPointSections: expect.any(Array),
    })
  })

  it('carries the v3 fields: sections parallel to key points, groups, parts, and the title-only flag', () => {
    const inside = [{ part: 'Taxes', summary: 'Extends tax cuts', section: 'Title VII', share: 42 }]
    const item = makeFeedItem({
      digest: {
        headline: 'Law extends tax cuts',
        what_it_does: 'Extends tax cuts.',
        key_points: ['Extends cuts', 'Adds work rules'],
        terms_explained: [],
        key_point_sections: ['Sec. 70101'],
        who_it_affects: ['taxpayers', ' ', 'taxpayers', 'Medicaid enrollees', 'farmers', 'extra'],
        inside,
        basis: 'title_only',
      },
    })

    const content = getFeedSummaryContent(item)
    expect(content.keyPointSections).toEqual(['Sec. 70101', null])
    expect(content.whoItAffects).toEqual(['taxpayers', 'Medicaid enrollees', 'farmers'])
    expect(content.inside).toEqual(inside)
    expect(content.provisional).toBe(true)
    expect(getFeedSummarySectionsModel(content).keyPoints).toEqual([
      { text: 'Extends cuts', section: 'Sec. 70101' },
      { text: 'Adds work rules', section: null },
    ])
  })

  it('keeps the full digest lead and key points for expanded display', () => {
    const item = makeFeedItem({
      digest: {
        headline: 'Sample headline',
        what_it_does:
          'This bill provides support to Ukraine and allied countries through security assistance. It also adds reporting rules.',
        key_points: [
          'Financing and oversight requirements for federal agencies that administer foreign military aid programs across multiple regions.',
        ],
        terms_explained: [],
      },
    })

    expect(getFeedSummaryContent(item)).toEqual({
      whatItDoes:
        'This bill provides support to Ukraine and allied countries through security assistance. It also adds reporting rules.',
      keyPoints: [
        'Financing and oversight requirements for federal agencies that administer foreign military aid programs across multiple regions.',
      ],
      crsSummary: 'Official CRS summary text.',
      pending: false,
      ...NO_V3_FIELDS,
      keyPointSections: expect.any(Array),
    })
  })
})

describe('getCollapsedSummaryLead', () => {
  it('caps collapsed teasers to the first sentence', () => {
    const content = getFeedSummaryContent(
      makeFeedItem({
        digest: {
          headline: 'Headline',
          what_it_does:
            'This bill blocks aid for ghost students. It also creates new reporting rules and audit requirements for schools.',
          key_points: ['Requires annual audits'],
          terms_explained: [],
        },
      }),
    )

    expect(getCollapsedSummaryLead(content)).toBe('This bill blocks aid for ghost students.')
  })

  it('uses the first key point when what_it_does is missing', () => {
    const content = getFeedSummaryContent(
      makeFeedItem({
        digest: {
          headline: 'Sample headline',
          what_it_does: '',
          key_points: ['Requires agencies to publish contract performance data'],
          terms_explained: [],
        },
        raw_summary_text: null,
      }),
    )

    expect(getCollapsedSummaryLead(content)).toBe(
      'Requires agencies to publish contract performance data',
    )
  })

  it('falls back to a short CRS lead when digest is missing', () => {
    const content = getFeedSummaryContent(
      makeFeedItem({
        digest: null,
        raw_summary_text:
          'No Aid for Ghost Students Act\n\nThis bill blocks federal aid for students enrolled at institutions with no physical campus.',
      }),
    )

    const lead = getCollapsedSummaryLead(content)
    expect(lead).toContain('This bill blocks federal aid')
    expect(lead).not.toBe(FEED_SUMMARY_PENDING)
  })

  it('returns the pending placeholder when no summary sources exist', () => {
    expect(
      getCollapsedSummaryLead(
        getFeedSummaryContent(makeFeedItem({ digest: null, raw_summary_text: null })),
      ),
    ).toBe(FEED_SUMMARY_PENDING)
  })
})

describe('getFeedSummarySectionsModel', () => {
  it('puts CRS in the disclosure when digest content exists', () => {
    expect(
      getFeedSummarySectionsModel({
        whatItDoes: 'Plain-language implications from the digest.',
        keyPoints: ['Fallback point'],
        crsSummary: 'Official CRS summary text.',
        pending: false,
        ...NO_V3_FIELDS,
      }),
    ).toEqual({
      primary: { kind: 'what_it_does', text: 'Plain-language implications from the digest.' },
      keyPoints: [{ text: 'Fallback point', section: null }],
      ...NO_V3_MODEL,
      crsDisclosure: 'Official CRS summary text.',
    })
  })

  it('uses a short complete CRS sentence as primary and keeps the full CRS in disclosure', () => {
    const crs =
      'This concurrent resolution establishes the congressional budget for the federal government for FY2027, sets forth budgetary levels for FY2028-FY2036, and provides reconciliation instructions for legislation that increases the deficit. The resolution recommends levels and amounts for many accounts.'
    const model = getFeedSummarySectionsModel({
      whatItDoes: null,
      keyPoints: [],
      crsSummary: crs,
      pending: false,
      ...NO_V3_FIELDS,
    })
    expect(model.primary).toEqual({
      kind: 'crs',
      text: 'This concurrent resolution establishes the congressional budget for the federal government for FY2027, sets forth budgetary levels for FY2028-FY2036, and provides reconciliation instructions for legislation that increases the deficit.',
    })
    expect(model.primary.kind === 'crs' && model.primary.text.endsWith('…')).toBe(false)
    expect(model.crsDisclosure).toBe(crs)
    expect(model.keyPoints).toEqual([])
  })

  it('does not put a short CRS-only summary in a redundant disclosure', () => {
    const crs = 'This bill funds rural hospitals.'
    expect(
      getFeedSummarySectionsModel({
        whatItDoes: null,
        keyPoints: [],
        crsSummary: crs,
        pending: false,
        ...NO_V3_FIELDS,
      }),
    ).toEqual({
      primary: { kind: 'crs', text: crs },
      keyPoints: [],
      ...NO_V3_MODEL,
      crsDisclosure: null,
    })
  })

  it('discloses CRS when only key points exist', () => {
    expect(
      getFeedSummarySectionsModel({
        whatItDoes: null,
        keyPoints: ['Point one'],
        crsSummary: 'Official CRS summary text.',
        pending: false,
        ...NO_V3_FIELDS,
      }),
    ).toEqual({
      primary: { kind: 'none' },
      keyPoints: [{ text: 'Point one', section: null }],
      ...NO_V3_MODEL,
      crsDisclosure: 'Official CRS summary text.',
    })
  })
})
