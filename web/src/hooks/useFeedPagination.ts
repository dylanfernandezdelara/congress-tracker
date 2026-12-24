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
import { parseChamberFilter, type ChamberFilter } from '../utils/chamberFilter'
import {
  applyAdvancedFeedParams,
  compactAdvancedFilters,
  emptyAdvancedFilters,
  parseAdvancedFeedFilters,
  type AdvancedFeedFilters,
} from '../utils/feedAdvancedFilters'

const SEARCH_DEBOUNCE_MS = 300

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

type FeedFilters = AdvancedFeedFilters & {
  chamber: ChamberFilter | null
  q: string
}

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

function deepLinkQueryKey(filters: FeedFilters, bill: string): string {
  return [
    filters.chamber ?? '',
    filters.state ?? '',
    filters.sponsorChamber ?? '',
    filters.sponsor ?? '',
    filters.sponsorQ,
    filters.party ?? '',
    filters.policy ?? '',
    filters.q,
    bill,
  ].join('|')
}

function parseSearchQuery(value: string | null | undefined): string {
  return value?.trim() ?? ''
}

function filtersEqual(a: FeedFilters, b: FeedFilters): boolean {
  return (
    a.chamber === b.chamber &&
    a.state === b.state &&
    a.sponsorChamber === b.sponsorChamber &&
    a.sponsor === b.sponsor &&
    a.sponsorQ === b.sponsorQ &&
    a.party === b.party &&
    a.policy === b.policy &&
    a.q === b.q
  )
}

export function useFeedPagination() {
  const [searchParams, setSearchParams] = useSearchParams()
  const advanced = parseAdvancedFeedFilters(searchParams)
  const filters: FeedFilters = {
    chamber: parseChamberFilter(searchParams.get('chamber')),
    q: parseSearchQuery(searchParams.get('q')),
    ...advanced,
  }
  const billParam = searchParams.get('bill')
  const hasLegacyQuote = searchParams.has(LEGACY_QUOTE_QUERY_PARAM)

  const [retryKey, setRetryKey] = useState(0)
  const [draftQuery, setDraftQuery] = useState(filters.q)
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
  /** True while a filter `replace` fetch is in flight. The deep-link effect can
   *  run in the same commit as a filter change (still seeing the previous
   *  `isInitialLoading === false`) and must not append/lookup until replace
   *  settles — otherwise the replace fails its requestId check. */
  const replaceInFlightRef = useRef(false)
  const deepLinkBillRef = useRef<string | null>(null)
  const deepLinkPendingRef = useRef(false)
  /** Filters+bill tuple currently being searched or already resolved for deep link. */
  const deepLinkQueryRef = useRef<string | null>(null)
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  const expandedRowKeyRef = useRef<string | null>(expandedRowKey)
  expandedRowKeyRef.current = expandedRowKey
  const loadedFilterRef = useRef<FeedFilters | undefined>(undefined)

  const pageSize = FEED_PAGE_SIZE

  const setExpandedKey = useCallback((key: string | null) => {
    expandedRowKeyRef.current = key
    setExpandedRowKey(key)
  }, [])

  const clearDeepLinkState = useCallback(() => {
    deepLinkPendingRef.current = false
    deepLinkBillRef.current = null
    deepLinkQueryRef.current = null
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
    async (offset: number, mode: 'replace' | 'append', nextFilters: FeedFilters) => {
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
        const { chamber, q, ...advanced } = nextFilters
        const page: FeedPageResponse = await fetchFeed({
          limit: pageSize,
          offset,
          ...(chamber ? { chamber } : {}),
          ...(q ? { q } : {}),
          ...compactAdvancedFilters(advanced),
        })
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
    [pageSize],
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

  const commitSearchQuery = useCallback(
    (raw: string) => {
      const next = parseSearchQuery(raw)
      setDraftQuery(next)
      setExpandedKey(null)
      setLinkedBillNotice(null)
      replaceSearchParams((params) => {
        if (next) params.set('q', next)
        else params.delete('q')
      })
    },
    [replaceSearchParams, setExpandedKey],
  )

  // Keep the input in sync when the URL changes externally (back/forward, deep link).
  useEffect(() => {
    setDraftQuery(filters.q)
  }, [filters.q])

  // Debounce draft → URL (immediate path handled by clear / Enter).
  useEffect(() => {
    if (parseSearchQuery(draftQuery) === filters.q) return
    const handle = window.setTimeout(() => {
      commitSearchQuery(draftQuery)
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [draftQuery, filters.q, commitSearchQuery])

  const filterDepsKey = deepLinkQueryKey(filters, '')

  // Reset expansion on filter change; keep rows visible while the replacement
  // page is in flight (skeleton only for true first load / empty list).
  useEffect(() => {
    const prev = loadedFilterRef.current
    if (prev !== undefined && !filtersEqual(prev, filters)) {
      setExpandedKey(null)
      setLinkedItem(null)
      setFeedError(null)
    }
    loadedFilterRef.current = filters
    void loadFeedPage(0, 'replace', filters)
    // filterDepsKey captures all filter fields used by filtersEqual / fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filters object is rebuilt each render
  }, [retryKey, loadFeedPage, filterDepsKey, setExpandedKey])

  const loadMore = useCallback(() => {
    if (!hasMore || isLoadingMore || isInitialLoading) return
    void loadFeedPage(nextOffset, 'append', filtersRef.current)
  }, [hasMore, isLoadingMore, isInitialLoading, loadFeedPage, nextOffset])

  const patchAdvancedFilters = useCallback(
    (patch: Partial<AdvancedFeedFilters>) => {
      setExpandedKey(null)
      setLinkedBillNotice(null)
      clearDeepLinkState()
      replaceSearchParams((params) => {
        const current = parseAdvancedFeedFilters(params)
        applyAdvancedFeedParams(params, { ...current, ...patch })
        clearBillDeepLinkParams(params)
      })
    },
    [clearDeepLinkState, replaceSearchParams, setExpandedKey],
  )

  const setChamberFilter = useCallback(
    (next: ChamberFilter | null) => {
      setExpandedKey(null)
      setLinkedBillNotice(null)
      clearDeepLinkState()
      replaceSearchParams((params) => {
        if (next) params.set('chamber', next)
        else params.delete('chamber')
        clearBillDeepLinkParams(params)
      })
    },
    [clearDeepLinkState, replaceSearchParams, setExpandedKey],
  )

  const clearAdvancedFilters = useCallback(() => {
    patchAdvancedFilters(emptyAdvancedFilters())
  }, [patchAdvancedFilters])

  const setSearchDraft = useCallback(
    (value: string) => {
      setDraftQuery(value)
      if (parseSearchQuery(value) === '') {
        commitSearchQuery('')
      }
    },
    [commitSearchQuery],
  )

  const submitSearch = useCallback(() => {
    commitSearchQuery(draftQuery)
  }, [commitSearchQuery, draftQuery])

  const clearSearch = useCallback(() => {
    commitSearchQuery('')
  }, [commitSearchQuery])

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
        deepLinkQueryRef.current = deepLinkQueryKey(filtersRef.current, bill)
        replaceSearchParams((params) => {
          params.set('bill', bill)
        })
      }
      setLinkedBillNotice(null)
    },
    [clearDeepLinkState, replaceSearchParams, setExpandedKey],
  )

  const dismissLinkedBillNotice = useCallback(() => {
    setLinkedBillNotice(null)
    clearDeepLinkState()
    replaceSearchParams((params) => {
      clearBillDeepLinkParams(params)
    })
  }, [clearDeepLinkState, replaceSearchParams])

  // Start (or restart) deep-link search when ?bill= and/or filter params change together.
  useEffect(() => {
    if (!billParam) {
      clearDeepLinkState()
      setLinkedBillNotice(null)
      return
    }
    const queryKey = deepLinkQueryKey(filters, billParam)
    if (deepLinkQueryRef.current === queryKey) return
    deepLinkQueryRef.current = queryKey
    deepLinkBillRef.current = billParam
    deepLinkPendingRef.current = true
    setLinkedBillNotice(null)
    setLinkedItem(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterDepsKey covers filter identity
  }, [billParam, filterDepsKey, clearDeepLinkState])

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

  const advancedFilters: AdvancedFeedFilters = {
    state: filters.state,
    sponsorChamber: filters.sponsorChamber,
    sponsor: filters.sponsor,
    sponsorQ: filters.sponsorQ,
    party: filters.party,
    policy: filters.policy,
  }

  return {
    chamber: filters.chamber,
    advancedFilters,
    searchQuery: filters.q,
    searchDraft: draftQuery,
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
    setChamberFilter,
    patchAdvancedFilters,
    clearAdvancedFilters,
    setSearchDraft,
    submitSearch,
    clearSearch,
    toggleRow,
    dismissLinkedBillNotice,
    retryLinkedBill,
  }
}
