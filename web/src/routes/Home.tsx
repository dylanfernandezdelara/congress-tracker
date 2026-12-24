import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { parseBillQueryParam } from '@congress-tracker/shared/bill-id'
import { VOTE_LOOKBACK_DAYS } from '@congress-tracker/shared/feed-constants'
import { maxIsoDay } from '@congress-tracker/shared/iso-day'

import type { FeedItem } from '../api/types'
import { BillSearchResults } from '../components/BillSearchResults'
import { CommitteeSchedule } from '../components/CommitteeSchedule'
import { FeedRow } from '../components/FeedRow'
import { FeedScope } from '../components/FeedScope'
import { FeedSearchInput } from '../components/FeedSearchInput'
import { FollowingEmpty } from '../components/FollowingEmpty'
import { FollowPicker } from '../components/FollowPicker'
import { LinkedBillNotice } from '../components/LinkedBillNotice'
import { MemberProfileProvider } from '../components/MemberProfileProvider'
import { useBillSearch } from '../hooks/useBillSearch'
import { useFeedPagination } from '../hooks/useFeedPagination'
import { isFollowed, useFollows } from '../hooks/useFollows'
import { feedRowKey } from '../utils/billDeepLink'
import { formatVoteDate } from '../utils/billLabels'
import { getFeedRowStatus } from '../utils/feedRowStatus'

function FeedSkeleton() {
  return (
    <ul className="feed-list" aria-hidden="true">
      <li className="feed-row-skeleton" />
      <li className="feed-row-skeleton" />
      <li className="feed-row-skeleton" />
    </ul>
  )
}

/** The launch page: search, votes and summaries, and the committee schedule, in one column at every width. */
export default function Home() {
  const search = useBillSearch()
  const {
    items: loadedItems,
    total,
    hasMore,
    feedError,
    isInitialLoading,
    isLoadingMore,
    expandedRowKey,
    feedSettled,
    linkedBillNotice,
    linkedItem,
    lastFeedModeRef,
    reloadFeed,
    loadMore,
    toggleRow,
    openBill,
    dismissLinkedBillNotice,
    retryLinkedBill,
  } = useFeedPagination()
  const [searchParams] = useSearchParams()
  const follows = useFollows()
  const [choosing, setChoosing] = useState(false)

  // Follows never leave the browser, so the Following feed is the whole feed (at most 50 bills), filtered here.
  const items = follows.only ? loadedItems.filter((item) => isFollowed(item, follows)) : loadedItems
  const readingRest = follows.only && hasMore && !feedError
  useEffect(() => {
    if (readingRest && !isInitialLoading && !isLoadingMore) loadMore()
  }, [readingRest, isInitialLoading, isLoadingMore, loadMore])

  const count = follows.only ? items.length : total
  const showFeed = items.length > 0
  const inFlight = isInitialLoading || isLoadingMore
  const showSkeleton = !showFeed && (isInitialLoading || readingRest)
  const listRefreshing = isInitialLoading && showFeed
  // The linked bill leaves the list it came from, so it counts too, but never on its own: it can be years old.
  const voteDays = (rows: FeedItem[]) => rows.flatMap((item) => item.passage_votes.map((vote) => vote.date))
  const feedVoteDays = voteDays(loadedItems)
  const latestVote =
    follows.only || feedVoteDays.length === 0
      ? null
      : maxIsoDay([...feedVoteDays, ...(linkedItem ? voteDays([linkedItem]) : [])])

  const linkedBill = parseBillQueryParam(searchParams.get('bill'))
  const notice = linkedBillNotice ? (
    <LinkedBillNotice
      notice={linkedBillNotice}
      bill={linkedBill}
      onRetry={retryLinkedBill}
      onDismiss={dismissLinkedBillNotice}
    />
  ) : null

  // Decided vs proposed: votes, laws and other floor action lead; bills that were only
  // introduced (most with no summary yet) fold into one group so they don't bury them.
  // In the Following feed the reader asked for these bills, so nothing is folded.
  const isFolded = (item: FeedItem) => !follows.only && getFeedRowStatus(item).kind === 'introduced'
  const decidedItems = items.filter((item) => !isFolded(item))
  const introducedItems = items.filter(isFolded)
  const expandedIsIntroduced =
    expandedRowKey != null && introducedItems.some((item) => feedRowKey(item) === expandedRowKey)
  const [introOpen, setIntroOpen] = useState(false)
  useEffect(() => {
    if (expandedIsIntroduced) setIntroOpen(true)
  }, [expandedIsIntroduced])

  const renderRows = (rows: FeedItem[]) =>
    rows.map((item) => {
      const rowKey = feedRowKey(item)
      return <FeedRow key={rowKey} item={item} isExpanded={expandedRowKey === rowKey} onToggle={toggleRow} />
    })

  const feed = (
    <>
      <p className="home-lede">
        What Congress voted on and passed in the last {VOTE_LOOKBACK_DAYS} days, in plain English, and how each party
        voted.
      </p>
      <FeedScope onChoose={() => setChoosing(true)} />

      {notice}

      {/* A shared link opens its bill even when the feed no longer lists it. */}
      {linkedItem ? (
        <ul className="feed-list home-linked-bill" aria-label="Linked bill">
          {renderRows([linkedItem])}
        </ul>
      ) : null}

      {showSkeleton ? <FeedSkeleton /> : null}

      {feedError && !showFeed ? (
        <div className="home-feed-empty">
          <p className="text-ui font-normal text-muted-foreground">{feedError}</p>
          <button type="button" className="ghost-button" onClick={reloadFeed}>
            Retry
          </button>
        </div>
      ) : null}

      {!showSkeleton && !feedError && !showFeed && !inFlight ? (
        follows.only && loadedItems.length > 0 ? (
          <FollowingEmpty follows={follows} onChoose={() => setChoosing(true)} />
        ) : (
          <div className="home-feed-empty">
            <p className="text-ui font-normal text-faint">No passage votes in the last {VOTE_LOOKBACK_DAYS} days.</p>
          </div>
        )
      ) : null}

      {showFeed ? (
        <div id="feed-top" aria-busy={listRefreshing || undefined}>
          <p className="home-feed-count">
            {count} {count === 1 ? 'bill' : 'bills'}
            {follows.only ? ' you follow' : ''}
            {latestVote ? ` · Latest vote ${formatVoteDate(latestVote)} · New votes are added once a day` : ''}
          </p>

          <ul className={`feed-list${listRefreshing ? ' is-refreshing' : ''}`}>{renderRows(decidedItems)}</ul>

          {introducedItems.length > 0 ? (
            <details
              className="home-intro-group"
              open={introOpen}
              onToggle={(event) => setIntroOpen((event.currentTarget as HTMLDetailsElement).open)}
            >
              <summary className="home-intro-group-summary">
                <span className="home-intro-group-title">
                  {introducedItems.length} new {introducedItems.length === 1 ? 'bill' : 'bills'} introduced
                </span>
                <span className="home-intro-group-meta">No floor vote yet</span>
              </summary>
              <ul className="feed-list">{renderRows(introducedItems)}</ul>
            </details>
          ) : null}

          {feedError ? (
            <p className="feed-pagination-status" role="alert">
              {feedError}{' '}
              <button
                type="button"
                className="ghost-button"
                onClick={() => (lastFeedModeRef.current === 'append' && hasMore ? loadMore() : reloadFeed())}
              >
                Retry
              </button>
            </p>
          ) : null}

          {!follows.only && (hasMore || isLoadingMore) ? (
            <nav className="feed-pagination" aria-label="Feed pages">
              <button
                type="button"
                className="feed-pagination-button"
                onClick={loadMore}
                disabled={!hasMore || inFlight}
                aria-label="Load more"
              >
                {isLoadingMore ? 'Loading…' : 'Load more'}
              </button>
              <p className="feed-pagination-status">
                Showing {items.length} of {total}
              </p>
            </nav>
          ) : null}
        </div>
      ) : null}
    </>
  )

  return (
    <MemberProfileProvider>
      <main id="content" className="feed-main">
        <FeedSearchInput
          value={search.draft}
          onChange={search.setDraft}
          onSubmit={search.submit}
          onClear={search.clear}
        />
        <section id="votes" className="home-votes" aria-labelledby="votes-heading">
          <h2 id="votes-heading" className="section-heading">
            {search.query ? 'Search results' : 'Votes and summaries'}
          </h2>
          {search.query ? (
            <BillSearchResults
              search={search}
              openBill={linkedBill}
              openItem={
                [linkedItem, ...loadedItems].find((item) => item && feedRowKey(item) === expandedRowKey) ?? null
              }
              notice={notice}
              onToggle={toggleRow}
            />
          ) : (
            feed
          )}
        </section>
        <CommitteeSchedule enabled={feedSettled} onOpenBill={openBill} />
      </main>
      {choosing ? <FollowPicker onClose={() => setChoosing(false)} /> : null}
    </MemberProfileProvider>
  )
}
