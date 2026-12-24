import {
  congressGovBillUrl,
  congressOrdinal,
  formatShortBillId,
  type parseBillQueryParam,
} from '@congress-tracker/shared/bill-id'

import type { LinkedBillNotice as LinkedBillNoticeKind } from '../hooks/useFeedPagination'

type BillRef = NonNullable<ReturnType<typeof parseBillQueryParam>>

function noticeCopy(notice: LinkedBillNoticeKind, bill: BillRef | null): string {
  const name = bill ? formatShortBillId(bill.type, bill.number) : 'that bill'
  switch (notice) {
    case 'loading':
      return `Loading ${name}…`
    case 'malformed':
      return 'This link doesn’t name a bill we can read. Bill links look like ?bill=119-hr-1.'
    case 'not_found':
      return bill
        ? `Congress.gov has no ${name} in the ${congressOrdinal(bill.congress)} Congress.`
        : 'Congress.gov has no such bill.'
    case 'unavailable':
      return `Couldn’t load ${name} right now.`
    case 'unchecked':
      return `Couldn’t check the latest status of ${name}, so its votes and status may be out of date.`
  }
}

type LinkedBillNoticeProps = {
  notice: LinkedBillNoticeKind
  /** The bill the link names, when it could be read. */
  bill: BillRef | null
  onRetry: () => void
  onDismiss: () => void
}

/** What to say while a bill opens by id, or when it cannot. */
export function LinkedBillNotice({ notice, bill, onRetry, onDismiss }: LinkedBillNoticeProps) {
  const sourceUrl =
    bill && (notice === 'unavailable' || notice === 'unchecked')
      ? congressGovBillUrl(bill.congress, bill.type, bill.number)
      : null
  return (
    <div className="home-feed-notice" role="status">
      <p className="home-feed-notice-text">
        {noticeCopy(notice, bill)}
        {sourceUrl ? (
          <>
            {' '}
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="congress-link">
              Read it on congress.gov ↗
            </a>
          </>
        ) : null}
      </p>
      {notice === 'loading' ? null : (
        <button
          type="button"
          className="home-feed-notice-dismiss"
          onClick={notice === 'unavailable' ? onRetry : onDismiss}
        >
          {notice === 'unavailable' ? 'Try again' : 'Dismiss'}
        </button>
      )}
    </div>
  )
}
