import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'

import { formatBillQueryParam, formatShortBillId } from '@congress-tracker/shared/bill-id'

import type { FeedItem, SearchResult } from '../api/types'
import type { BillSearch } from '../hooks/useBillSearch'
import { feedRowKey } from '../utils/billDeepLink'
import { congressOrdinal } from '../utils/billLabels'
import { BillSummaryLead, billHeadline } from './BillSummary'
import { ExpandChevron } from './ExpandChevron'
import { FeedRow } from './FeedRow'

type BillSearchResultsProps = {
  search: BillSearch
  /** The bill in `?bill=`, open or on its way. */
  openBill: { congress: number; type: string; number: number } | null
  /** Its full record once loaded. */
  openItem: FeedItem | null
  /** Loading or problem message for `openBill`. */
  notice: ReactNode
  onToggle: (item: FeedItem) => void
}

function ResultRow({ result, showCongress, onOpen }: { result: SearchResult; showCongress: boolean; onOpen: () => void }) {
  const id = formatShortBillId(result.bill.type, result.bill.number)
  const known = Boolean(result.bill.title || result.digest)
  return (
    <button type="button" className="feed-row-toggle" aria-expanded={false} onClick={onOpen}>
      <span className="feed-row-date">
        <span className="feed-row-date-primary">{id}</span>
        {showCongress ? (
          <span className="feed-row-date-secondary">{congressOrdinal(result.bill.congress)} Congress</span>
        ) : null}
      </span>
      <div className="feed-row-main">
        <div className="feed-row-header">
          <h3 data-feed-topic className="feed-row-topic">
            {known ? billHeadline(result) : `Open ${id}`}
          </h3>
          <ExpandChevron />
        </div>
        {result.policy_area ? <p className="feed-row-status">{result.policy_area}</p> : null}
        {known ? <BillSummaryLead item={result} /> : null}
      </div>
    </button>
  )
}

/** Search results, shown in place of the feed. A result opens in place, through the same bill link as a shared one. */
export function BillSearchResults({ search, openBill, openItem, notice, onToggle }: BillSearchResultsProps) {
  const [, setParams] = useSearchParams()
  const { results, query, isLoading, failed } = search

  const open = (result: SearchResult) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('bill', formatBillQueryParam(result.bill))
        return next
      },
      { replace: true },
    )

  const items = results?.items ?? []
  const openKey = openBill ? feedRowKey({ bill: { ...openBill, title: null } }) : null
  const severalCongresses = new Set(items.map((item) => item.bill.congress)).size > 1

  let status: string | null = null
  if (isLoading) status = 'Searching…'
  else if (failed) status = "Couldn't search right now."
  else if (results && items.length === 0) status = `No bill summaries match “${query}”.`
  else if (results?.has_more) status = `Showing the best ${items.length} matches`
  else if (results && !results.is_bill_number) status = `${items.length} ${items.length === 1 ? 'match' : 'matches'}`

  return (
    <section aria-label="Search results" aria-busy={isLoading || undefined}>
      <p className="search-status" role="status">
        {status}
      </p>
      {failed ? (
        <button type="button" className="ghost-button" onClick={search.retry}>
          Try again
        </button>
      ) : null}
      {!failed && results && !isLoading && items.length === 0 ? (
        <p className="search-hint">Try one plain word, like “housing”, or a bill number, like “HR 3000”.</p>
      ) : null}
      {failed ? null : (
        <>
        {/* Only "status could not be checked" comes with an open bill; other notices sit under the row tapped. */}
        {openItem ? notice : null}
        <ul className={`feed-list${isLoading ? ' is-refreshing' : ''}`}>
          {/* Opened from a member's profile rather than from this list. */}
          {openItem && !items.some((result) => feedRowKey(result) === feedRowKey(openItem)) ? (
            <FeedRow item={openItem} isExpanded onToggle={onToggle} />
          ) : null}
          {items.map((result) => {
            const key = feedRowKey(result)
            if (openItem && key === feedRowKey(openItem)) {
              return <FeedRow key={key} item={openItem} isExpanded onToggle={onToggle} />
            }
            return (
              <li key={key} className="feed-row" data-feed-row-key={key}>
                <ResultRow result={result} showCongress={severalCongresses} onOpen={() => open(result)} />
                {key === openKey ? notice : null}
              </li>
            )
          })}
        </ul>
        </>
      )}
    </section>
  )
}
