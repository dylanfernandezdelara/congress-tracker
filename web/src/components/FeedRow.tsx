import { memo, useId } from 'react'

import type { FeedItem } from '../api/types'
import { feedRowKey } from '../utils/billDeepLink'
import { formatBillDate } from '../utils/billLabels'
import { getFeedRowDisplayDate } from '../utils/feedRowLabels'
import { getFeedRowStatus } from '../utils/feedRowStatus'
import { BillSummaryLead, billHeadline } from './BillSummary'
import { ExpandChevron } from './ExpandChevron'
import { FeedRowDate } from './FeedRowDate'
import { Collapsible, CollapsibleContent } from './dfdl/collapsible'
import { FeedRowDetail } from './FeedRowDetail'

type FeedRowProps = {
  item: FeedItem
  isExpanded: boolean
  onToggle: (item: FeedItem) => void
}

export const FeedRow = memo(function FeedRow({
  item,
  isExpanded,
  onToggle,
}: FeedRowProps) {
  const statusId = useId()
  const topicId = useId()
  const summaryId = useId()
  const detailId = useId()
  const topic = billHeadline(item)
  const status = getFeedRowStatus(item)
  const displayDate = getFeedRowDisplayDate(item)

  const rowKey = feedRowKey(item)

  return (
    <li
      className={`feed-row feed-row--${status.kind}${isExpanded ? ' is-expanded' : ''}`}
      data-feed-row-key={rowKey}
    >
      <article className="feed-row-article" aria-labelledby={topicId}>
        <button
          type="button"
          className="feed-row-toggle"
          aria-expanded={isExpanded}
          aria-controls={detailId}
          aria-labelledby={`${topicId} ${statusId}`}
          aria-describedby={isExpanded ? undefined : summaryId}
          onClick={() => onToggle(item)}
        >
          <FeedRowDate
            dateTime={displayDate.iso}
            primary={formatBillDate(displayDate.iso)}
            secondary={displayDate.kind === 'intro' && status.kind !== 'introduced' ? 'Introduced' : undefined}
          />

          <div className="feed-row-main">
            <div className="feed-row-header">
              <h3 id={topicId} data-feed-topic className="feed-row-topic">
                {topic}
              </h3>
              <ExpandChevron />
            </div>

            <p id={statusId} className="feed-row-status" data-feed-status>
              <span className={`feed-row-badge feed-row-badge--${status.kind}${status.toneClass}`}>
                {status.lead}
              </span>
              {status.rest}
              {status.partySplit ? (
                <span className="feed-row-status-split"> · {status.partySplit}</span>
              ) : null}
              {status.note ? <span className="feed-row-status-note"> · {status.note}</span> : null}
            </p>

            {!isExpanded ? <BillSummaryLead id={summaryId} item={item} /> : null}
          </div>
        </button>

        {/* Details mount only while open or closing, and the height animates so the rows below slide. */}
        <Collapsible open={isExpanded}>
          <CollapsibleContent expand id={detailId} role="region" aria-label={`Details for ${topic}`}>
            <div className="feed-row-detail-panel">
              <FeedRowDetail item={item} />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </article>
    </li>
  )
})
