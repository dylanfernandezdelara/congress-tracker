import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { parseBillQueryParam } from '@congress-tracker/shared/bill-id'
import { VOTE_LOOKBACK_DAYS } from '@congress-tracker/shared/feed-constants'

import { fetchRecentConfirmations, fetchRecentLaws } from '../api/client'
import type {
  RecentConfirmationsResponse,
  RecentLawsResponse,
  TightnessDot,
} from '../api/types'
import { BillSearchResults } from '../components/BillSearchResults'
import { FederalControlCompact } from '../components/FederalControlCompact'
import { FeedRow } from '../components/FeedRow'
import { FeedScope } from '../components/FeedScope'
import { FeedSearchInput } from '../components/FeedSearchInput'
import { FloorStatusChip } from '../components/FloorStatusChip'
import { FollowingEmpty } from '../components/FollowingEmpty'
import { FollowPicker } from '../components/FollowPicker'
import { LeftSidebar } from '../components/LeftSidebar'
import { LinkedBillNotice } from '../components/LinkedBillNotice'
import { MemberProfileProvider } from '../components/MemberProfileProvider'
import { CommitteeSchedule } from '../components/CommitteeSchedule'
import { RecentConfirmationsSection } from '../components/RecentConfirmationsSection'
import { RecentLawsSection } from '../components/RecentLawsSection'
import { RightRail } from '../components/RightRail'
import { SenateWaitingList } from '../components/SenateWaitingList'
import { TightnessDefectorSheet } from '../components/TightnessDefectorSheet'
import { TightnessStrip } from '../components/TightnessStrip'
import { copyAlignGridParam } from '../hooks/useAlignGrid'
import { useAsyncData } from '../hooks/useAsyncData'
import { useBillSearch } from '../hooks/useBillSearch'
import { useFeedPagination } from '../hooks/useFeedPagination'
import { isFollowed, useFollows } from '../hooks/useFollows'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { useStatsData } from '../hooks/useStatsData'
import { feedRowKey } from '../utils/billDeepLink'
import { getFeedRowStatus } from '../utils/feedRowStatus'
import { tightnessDotKey } from '../utils/tightnessLabels'
import { timelineFloorChrome } from '../utils/feedQuiet'

const DESKTOP_RAIL_QUERY = '(min-width: 1024px)'

function FeedSkeleton() {
  return (
    <ul className="feed-list" aria-hidden="true">
      <li className="feed-row-skeleton" />
      <li className="feed-row-skeleton" />
      <li className="feed-row-skeleton" />
    </ul>
  )
}

export default function Home() {
  const search = useBillSearch()
  const isDesktop = useMediaQuery(DESKTOP_RAIL_QUERY)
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
  const follows = useFollows()
  const [choosing, setChoosing] = useState(false)
  // Follows never leave the browser, so the Following feed is the whole feed (at most 50 bills), filtered here.
  const items = follows.only ? loadedItems.filter((item) => isFollowed(item, follows)) : loadedItems
  const readingRest = follows.only && hasMore && !feedError
  useEffect(() => {
    if (readingRest && !isInitialLoading && !isLoadingMore) loadMore()
  }, [readingRest, isInitialLoading, isLoadingMore, loadMore])

  const [railRetryKey, setRailRetryKey] = useState(0)
  const { reload: reloadStats, session, tightness, defectors, portfolios } = useStatsData({
    enabled: feedSettled,
  })
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedDot, setSelectedDot] = useState<TightnessDot | null>(null)
  const [defectorSheetKey, setDefectorSheetKey] = useState(0)

  const openTightnessDot = useCallback((dot: TightnessDot) => {
    setSelectedDot(dot)
    setDefectorSheetKey((key) => key + 1)
  }, [])

  const closeTightnessDot = useCallback(() => {
    setSelectedDot(null)
  }, [])

  const openWaitingBill = useCallback(
    (billParam: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams()
        next.set('bill', billParam)
        copyAlignGridParam(prev, next)
        return next
      })
    },
    [setSearchParams],
  )

  const handleReloadFeed = useCallback(() => {
    reloadFeed()
    setRailRetryKey((k) => k + 1)
  }, [reloadFeed])

  const reloadAll = useCallback(() => {
    handleReloadFeed()
    reloadStats()
  }, [handleReloadFeed, reloadStats])

  const recentLaws = useAsyncData<RecentLawsResponse>({
    deps: [railRetryKey],
    enabled: feedSettled,
    load: () => fetchRecentLaws(5),
    mapError: () => "Couldn't load new laws.",
  })

  const recentConfirmations = useAsyncData<RecentConfirmationsResponse>({
    deps: [railRetryKey],
    enabled: feedSettled,
    load: () => fetchRecentConfirmations(5),
    mapError: () => "Couldn't load confirmations.",
  })

  const count = follows.only ? items.length : total
  const showFeed = items.length > 0
  const showSkeleton = items.length === 0 && (isInitialLoading || readingRest)
  const listRefreshing = isInitialLoading && items.length > 0
  const inFlight = isInitialLoading || isLoadingMore
  const recentLawsLoading = !feedSettled || recentLaws.isLoading
  const recentConfirmationsLoading = !feedSettled || recentConfirmations.isLoading

  const federalControl = (
    <FederalControlCompact
      composition={session.data?.composition ?? null}
      loading={session.isLoading}
      error={session.error}
      onRetry={reloadStats}
    />
  )

  const memberSpotlights = (
    <LeftSidebar
      session={session}
      defectors={defectors}
      portfolios={portfolios}
      onRetry={reloadStats}
    />
  )

  const tightnessLoading = tightness.isLoading
  const selectedKey = selectedDot ? tightnessDotKey(selectedDot) : null
  const tightnessHouse = tightness.data?.house_passage ?? []
  const tightnessSenate = tightness.data?.senate ?? []
  const senateWaiting = tightness.data?.senate_waiting ?? []

  const tightnessStrip = (
    <TightnessStrip
      house={tightnessHouse}
      senate={tightnessSenate}
      selectedKey={selectedKey}
      onSelect={openTightnessDot}
      loading={tightnessLoading}
      error={tightness.error}
      onRetry={reloadStats}
    />
  )

  const senateWaitingList = (
    <SenateWaitingList
      items={senateWaiting}
      loading={tightnessLoading}
      error={tightness.error}
      onRetry={reloadStats}
      onOpenBill={openWaitingBill}
      compact={!isDesktop}
    />
  )

  const legislativeContext = (
    <RightRail
      house={tightnessHouse}
      senate={tightnessSenate}
      waiting={senateWaiting}
      selectedKey={selectedKey}
      onSelectDot={openTightnessDot}
      onOpenWaitingBill={openWaitingBill}
      loading={tightnessLoading}
      error={tightness.error}
      onRetry={reloadStats}
    />
  )

  const floorChrome = timelineFloorChrome({
    items: loadedItems,
    chamber: null,
    houseLast: session.data?.house.date_range.last,
    senateLast: session.data?.senate.date_range.last,
    confirmationVoteDates: (recentConfirmations.data?.confirmations ?? []).map((item) => item.vote_date),
  })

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
  const groupIntroductions = !follows.only
  const decidedItems = groupIntroductions
    ? items.filter((item) => getFeedRowStatus(item).kind !== 'introduced')
    : items
  const introducedItems = groupIntroductions
    ? items.filter((item) => getFeedRowStatus(item).kind === 'introduced')
    : []
  const expandedIsIntroduced =
    expandedRowKey != null && introducedItems.some((item) => feedRowKey(item) === expandedRowKey)
  const [introOpen, setIntroOpen] = useState(false)
  useEffect(() => {
    if (expandedIsIntroduced) setIntroOpen(true)
  }, [expandedIsIntroduced])

  const renderRows = (rows: typeof items) =>
    rows.map((item) => {
      const rowKey = feedRowKey(item)
      return (
        <FeedRow
          key={rowKey}
          item={item}
          isExpanded={expandedRowKey === rowKey}
          onToggle={toggleRow}
        />
      )
    })

  return (
    <MemberProfileProvider>
      <div className="home-shell">
      {isDesktop ? (
        <aside className="home-rail home-rail--left" aria-label="Session context">
          <div className="home-rail-stack">
            {federalControl}
            <section aria-label="Members in Congress">{memberSpotlights}</section>
          </div>
        </aside>
      ) : null}

      <main id="content" className="home-feed-column feed-main">
        <FeedSearchInput
          value={search.draft}
          onChange={search.setDraft}
          onSubmit={search.submit}
          onClear={search.clear}
        />
        {search.query ? (
          <BillSearchResults
            search={search}
            openBill={linkedBill}
            openItem={[linkedItem, ...loadedItems].find((item) => item && feedRowKey(item) === expandedRowKey) ?? null}
            notice={notice}
            onToggle={toggleRow}
          />
        ) : (
          <>
        <p className="home-lede">
          What Congress voted on and passed in the last {VOTE_LOOKBACK_DAYS} days, in plain English, and how
          each party voted.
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

        {feedError && items.length === 0 ? (
          <div className="flex flex-col items-center gap-4 rounded-card border border-border bg-card px-6 py-8 text-center">
            <p className="text-ui font-normal text-muted-foreground">{feedError}</p>
            <button type="button" className="ghost-button" onClick={reloadAll}>
              Retry
            </button>
          </div>
        ) : null}

        {!showSkeleton && !feedError && !showFeed && !inFlight ? (
          follows.only && loadedItems.length > 0 ? (
            <FollowingEmpty follows={follows} onChoose={() => setChoosing(true)} />
          ) : (
            <div className="home-feed-empty">
              <FloorStatusChip house={floorChrome.house} senate={floorChrome.senate} />
              <p className="text-ui font-normal text-faint">No passage votes in the last {VOTE_LOOKBACK_DAYS} days.</p>
            </div>
          )
        ) : null}

        {showFeed ? (
          <section id="feed-top" aria-busy={listRefreshing || undefined}>
            <div className="home-feed-header">
              {/* The feed is the page; the heading is for screen readers and outline only. */}
              <h2 className="sr-only">Chronological timeline</h2>
              <p className="home-feed-count">
                {count} {count === 1 ? 'bill' : 'bills'}{follows.only ? ' you follow' : ''}
                {floorChrome.throughLabel ? ` · through ${floorChrome.throughLabel}` : ''}
              </p>
              <FloorStatusChip house={floorChrome.house} senate={floorChrome.senate} />
            </div>
            {floorChrome.notice ? (
              <p className="home-feed-quiet" role="status">
                {floorChrome.notice}
              </p>
            ) : null}

            <ul className={`feed-list${listRefreshing ? ' is-refreshing' : ''}`}>
              {renderRows(decidedItems)}
            </ul>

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
                  <span className="home-intro-group-meta">
                    No floor vote yet
                  </span>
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
                  onClick={() => {
                    if (lastFeedModeRef.current === 'append' && hasMore) {
                      loadMore()
                    } else {
                      handleReloadFeed()
                    }
                  }}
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
          </section>
        ) : null}

        <CommitteeSchedule enabled={feedSettled} onOpenBill={openBill} />

        <div className="home-feed-secondary">
          <RecentLawsSection
            laws={recentLaws.data?.laws ?? null}
            loading={recentLawsLoading}
            error={recentLaws.error}
            onRetry={handleReloadFeed}
          />
          <RecentConfirmationsSection
            confirmations={recentConfirmations.data?.confirmations ?? null}
            loading={recentConfirmationsLoading}
            error={recentConfirmations.error}
            onRetry={handleReloadFeed}
          />
          {!isDesktop ? (
            <h2 className="home-glance-heading">Congress at a glance</h2>
          ) : null}
          {!isDesktop ? <div className="home-glance-control">{federalControl}</div> : null}
          {!isDesktop ? <div className="home-tightness-mobile">{tightnessStrip}</div> : null}
          {!isDesktop ? senateWaitingList : null}
        </div>

        {!isDesktop ? (
          <div className="home-mobile-rails">
            <section className="home-mobile-rail-section" aria-label="Members in Congress">
              {memberSpotlights}
            </section>
          </div>
        ) : null}
          </>
        )}
      </main>

      {isDesktop ? (
        <aside className="home-rail home-rail--right" aria-label="Legislative context">
          <div className="home-rail-stack">{legislativeContext}</div>
        </aside>
      ) : null}

      {choosing ? <FollowPicker onClose={() => setChoosing(false)} /> : null}

      <TightnessDefectorSheet
        open={selectedDot != null}
        dot={selectedDot}
        selectionKey={defectorSheetKey}
        onClose={closeTightnessDot}
      />
      </div>
    </MemberProfileProvider>
  )
}
