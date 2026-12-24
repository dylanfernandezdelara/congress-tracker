import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { fetchBill, fetchFeed } from '../api/client'
import { ApiError } from '../api/fetchJson'
import type { BillResponse, FeedItem, FeedPageResponse } from '../api/types'
import { FEED_PAGE_SIZE } from '../constants/feed'
import {
  LEGACY_QUOTE_QUERY_PARAM,
  clearBillDeepLinkParams,
  feedRowKey,
  formatBillQueryParam,
  itemMatchesBillParam,
  parseBillQueryParam,
} from '../utils/billDeepLink'
/** What to tell the reader about a `?bill=` link whose bill is not among the loaded rows. */
export type LinkedBillNotice =
  | 'loading'
  /** The id in the link is not a bill id. */
  | 'malformed'
  /** Congress.gov has no such bill. */
  | 'not_found'
  /** The bill could not be loaded right now. */
  | 'unavailable'
  /** Shown, but its latest status could not be checked. */
  | 'unchecked'

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function scrollRowIntoView(rowKey: string) {
  // Keys are always `congress-type-number` (no quotes/spaces).
  const el = document.querySelector<HTMLElement>(`[data-feed-row-key="${rowKey}"]`)
  if (!el) return
  el.scrollIntoView({
    block: 'start',
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
  })
}

export function useFeedPagination() {
  const [searchParams, setSearchParams] = useSearchParams()
  const billParam = searchParams.get('bill')
  const hasLegacyQuote = searchParams.has(LEGACY_QUOTE_QUERY_PARAM)

  const [retryKey, setRetryKey] = useState(0)
  const [items, setItems] = useState<FeedItem[]>([])
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [nextOffset, setNextOffset] = useState(0)
  const [feedError, setFeedError] = useState<string | null>(null)
  const [isInitialLoading, setIsInitialLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [expandedRowKey, setExpandedRowKey] = useState<string | null>(null)
  const [feedSettled, setFeedSettled] = useState(false)
  const [linkedBillNotice, setLinkedBillNotice] = useState<LinkedBillNotice | null>(null)
  /** The `?bill=` bill when it is not in the loaded feed rows; shown above them. */
  const [linkedItem, setLinkedItem] = useState<FeedItem | null>(null)

  const requestIdRef = useRef(0)
  const appendLockRef = useRef(false)
  const lastFeedModeRef = useRef<'replace' | 'append'>('replace')
  /** True while a `replace` fetch is in flight. The deep-link effect can run in the same commit as a reload (still
   *  seeing the previous `isInitialLoading === false`) and must wait for it. */
  const replaceInFlightRef = useRef(false)
  const deepLinkBillRef = useRef<string | null>(null)
  const deepLinkPendingRef = useRef(false)
  const expandedRowKeyRef = useRef<string | null>(expandedRowKey)
  expandedRowKeyRef.current = expandedRowKey

  const setExpandedKey = useCallback((key: string | null) => {
    expandedRowKeyRef.current = key
    setExpandedRowKey(key)
  }, [])

  const clearDeepLinkState = useCallback(() => {
    deepLinkPendingRef.current = false
    deepLinkBillRef.current = null
  }, [])

  const replaceSearchParams = useCallback(
    (mutate: (params: URLSearchParams) => void) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          mutate(next)
          return next
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )

  // Links shared before quote sharing was removed carry `&quote=`: the bill still opens, the id is dropped.
  useEffect(() => {
    if (hasLegacyQuote) replaceSearchParams((params) => params.delete(LEGACY_QUOTE_QUERY_PARAM))
  }, [hasLegacyQuote, replaceSearchParams])

  const loadFeedPage = useCallback(
    async (offset: number, mode: 'replace' | 'append') => {
      if (mode === 'append') {
        if (appendLockRef.current) return
        appendLockRef.current = true
      } else {
        // A replace supersedes any in-flight append; release the append lock so
        // Load more is not stuck after the replace settles first.
        appendLockRef.current = false
        replaceInFlightRef.current = true
      }

      const requestId = ++requestIdRef.current
      lastFeedModeRef.current = mode
      if (mode === 'replace') {
        setIsInitialLoading(true)
        setIsLoadingMore(false)
        setFeedError(null)
      } else {
        setIsLoadingMore(true)
      }

      try {
        const page: FeedPageResponse = await fetchFeed({ limit: FEED_PAGE_SIZE, offset })
        if (requestId !== requestIdRef.current) return

        setTotal(page.total)
        setHasMore(page.has_more)
        setNextOffset(page.offset + page.items.length)
        setItems((prev) => {
          if (mode === 'replace') return page.items
          const seen = new Set(prev.map(feedRowKey))
          const next = [...prev]
          for (const item of page.items) {
            const key = feedRowKey(item)
            if (!seen.has(key)) {
              seen.add(key)
              next.push(item)
            }
          }
          return next
        })
        setFeedError(null)
      } catch {
        if (requestId !== requestIdRef.current) return
        // Keep previously loaded rows on failure (initial or append).
        setFeedError("Couldn't load the feed.")
      } finally {
        if (mode === 'append' && requestId === requestIdRef.current) {
          appendLockRef.current = false
        }
        if (mode === 'replace') {
          if (requestId === requestIdRef.current || lastFeedModeRef.current !== 'replace') {
            replaceInFlightRef.current = false
          }
        }
        if (requestId === requestIdRef.current) {
          setIsInitialLoading(false)
          setIsLoadingMore(false)
          // Open staged rail fetches after the first page attempt (success or error).
          setFeedSettled(true)
        }
      }
    },
    [],
  )

  const loadLinkedBill = useCallback(
    async (target: string) => {
      const parsed = parseBillQueryParam(target)
      if (!parsed) {
        setLinkedBillNotice('malformed')
        return
      }
      setLinkedBillNotice('loading')
      let response: BillResponse
      try {
        response = await fetchBill(formatBillQueryParam(parsed))
      } catch (error) {
        if (deepLinkBillRef.current !== target) return
        setLinkedBillNotice(error instanceof ApiError && error.status === 404 ? 'not_found' : 'unavailable')
        return
      }
      if (deepLinkBillRef.current !== target) return
      const rowKey = feedRowKey(response.item)
      setLinkedItem(response.item)
      setLinkedBillNotice(response.status_checked ? null : 'unchecked')
      setExpandedKey(rowKey)
      requestAnimationFrame(() => scrollRowIntoView(rowKey))
    },
    [setExpandedKey],
  )

  const retryLinkedBill = useCallback(() => {
    if (billParam) void loadLinkedBill(billParam)
  }, [billParam, loadLinkedBill])

  const reloadFeed = useCallback(() => {
    setExpandedKey(null)
    setLinkedItem(null)
    setLinkedBillNotice(null)
    clearDeepLinkState()
    replaceSearchParams((params) => {
      clearBillDeepLinkParams(params)
    })
    setRetryKey((k) => k + 1)
  }, [clearDeepLinkState, replaceSearchParams, setExpandedKey])

  useEffect(() => {
    void loadFeedPage(0, 'replace')
  }, [retryKey, loadFeedPage])

  const loadMore = useCallback(() => {
    if (!hasMore || isLoadingMore || isInitialLoading) return
    void loadFeedPage(nextOffset, 'append')
  }, [hasMore, isLoadingMore, isInitialLoading, loadFeedPage, nextOffset])

  const toggleRow = useCallback(
    (item: FeedItem) => {
      const rowKey = feedRowKey(item)
      const bill = formatBillQueryParam(item.bill)
      // Read from a ref — do not derive URL side effects from a useState updater.
      // Updaters are not guaranteed to run synchronously before the next line.
      const collapsing = expandedRowKeyRef.current === rowKey
      setExpandedKey(collapsing ? null : rowKey)
      // Keep deep-link query in sync so the URL bill write does not restart search/scroll.
      if (collapsing) {
        clearDeepLinkState()
        replaceSearchParams((params) => {
          clearBillDeepLinkParams(params)
        })
      } else {
        deepLinkPendingRef.current = false
        deepLinkBillRef.current = bill
        replaceSearchParams((params) => {
          params.set('bill', bill)
        })
      }
      setLinkedBillNotice(null)
    },
    [clearDeepLinkState, replaceSearchParams, setExpandedKey],
  )

  /** Open a bill named elsewhere on the page (the schedule), in the feed or above it. Back returns to where it was tapped. */
  const openBill = useCallback(
    (bill: string) => {
      const parsed = parseBillQueryParam(bill)
      const rowKey = parsed && feedRowKey({ bill: { ...parsed, title: null } })
      if (rowKey && expandedRowKeyRef.current === rowKey) {
        scrollRowIntoView(rowKey)
        return
      }
      clearDeepLinkState()
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.set('bill', bill)
        return next
      })
    },
    [clearDeepLinkState, setSearchParams],
  )

  const dismissLinkedBillNotice = useCallback(() => {
    setLinkedBillNotice(null)
    clearDeepLinkState()
    replaceSearchParams((params) => {
      clearBillDeepLinkParams(params)
    })
  }, [clearDeepLinkState, replaceSearchParams])

  // Start looking for the linked bill when ?bill= changes.
  useEffect(() => {
    if (!billParam) {
      clearDeepLinkState()
      setLinkedBillNotice(null)
      return
    }
    if (deepLinkBillRef.current === billParam) return
    deepLinkBillRef.current = billParam
    deepLinkPendingRef.current = true
    setLinkedBillNotice(null)
    setLinkedItem(null)
  }, [billParam, clearDeepLinkState])

  // Deep-link: once the first page is in, open the bill there, or load it by id.
  useEffect(() => {
    if (!deepLinkPendingRef.current || replaceInFlightRef.current) return
    if (isInitialLoading || isLoadingMore) return
    const target = deepLinkBillRef.current
    deepLinkPendingRef.current = false
    if (!target) return

    const found = items.find((item) => itemMatchesBillParam(item, target))
    if (!found) {
      void loadLinkedBill(target)
      return
    }
    const rowKey = feedRowKey(found)
    setExpandedKey(rowKey)
    // Scroll after paint so the expanded panel is in the DOM.
    requestAnimationFrame(() => {
      scrollRowIntoView(rowKey)
    })
  }, [billParam, items, isInitialLoading, isLoadingMore, loadLinkedBill, setExpandedKey])

  return {
    // The linked bill keeps its place on top if a later page also has it.
    items: linkedItem ? items.filter((item) => feedRowKey(item) !== feedRowKey(linkedItem)) : items,
    linkedItem,
    total: Math.max(total, items.length),
    hasMore,
    feedError,
    isInitialLoading,
    isLoadingMore,
    expandedRowKey,
    feedSettled,
    linkedBillNotice,
    /** Bill the URL deep-links to (also set when a reader expands a row). */
    billParam,
    lastFeedModeRef,
    reloadFeed,
    loadMore,
    toggleRow,
    openBill,
    dismissLinkedBillNotice,
    retryLinkedBill,
  }
}
