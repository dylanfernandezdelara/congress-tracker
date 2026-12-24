import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { formatBillQueryParam } from '@congress-tracker/shared/bill-id'

import { searchBills } from '../api/client'
import type { SearchResponse } from '../api/types'
import { clearBillDeepLinkParams } from '../utils/billDeepLink'

const DEBOUNCE_MS = 300

export type BillSearch = {
  /** The query in the URL (`?q=`); results show while it is not empty. */
  query: string
  /** What is in the box, which runs a moment ahead of `query` while typing. */
  draft: string
  /** The latest results; from the previous query while a new one loads. */
  results: SearchResponse | null
  isLoading: boolean
  failed: boolean
  setDraft: (value: string) => void
  submit: () => void
  clear: () => void
  retry: () => void
}

/** Keyword search, kept in `?q=` so a search can be shared and Back leaves it. */
export function useBillSearch(): BillSearch {
  const [params, setParams] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const [draft, setDraft] = useState(query)
  const [answer, setAnswer] = useState<{ query: string; response: SearchResponse } | null>(null)
  const [failed, setFailed] = useState(false)
  const [retryKey, setRetryKey] = useState(0)
  /** The query the reader pressed Enter on: a bill number then opens without a second tap. */
  const submittedRef = useRef<string | null>(null)

  const commit = useCallback(
    (raw: string) => {
      const next = raw.trim()
      if (next === query) return
      setParams(
        (prev) => {
          const updated = new URLSearchParams(prev)
          if (next) updated.set('q', next)
          else updated.delete('q')
          clearBillDeepLinkParams(updated)
          return updated
        },
        // Starting a search adds one step to the history, so Back returns to the feed; typing on does not add more.
        { replace: query !== '' },
      )
    },
    [query, setParams],
  )

  // Back, forward and links change the URL from outside the box.
  useEffect(() => setDraft(query), [query])

  useEffect(() => {
    if (draft.trim() === query) return
    const timer = window.setTimeout(() => commit(draft), DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [draft, query, commit])

  useEffect(() => {
    setFailed(false)
    if (!query) {
      setAnswer(null)
      return
    }
    let stale = false
    searchBills(query)
      .then((response) => {
        if (!stale) setAnswer({ query, response })
      })
      .catch(() => {
        if (!stale) setFailed(true)
      })
    return () => {
      stale = true
    }
  }, [query, retryKey])

  const settled = answer?.query === query ? answer.response : null

  const openIfBillNumber = useCallback(
    (response: SearchResponse) => {
      submittedRef.current = null
      const bill = response.is_bill_number ? response.items[0]?.bill : undefined
      if (!bill) return
      setParams(
        (prev) => {
          const updated = new URLSearchParams(prev)
          updated.set('bill', formatBillQueryParam(bill))
          return updated
        },
        { replace: true },
      )
    },
    [setParams],
  )

  useEffect(() => {
    if (settled && submittedRef.current === query) openIfBillNumber(settled)
  }, [settled, query, openIfBillNumber])

  const submit = useCallback(() => {
    const next = draft.trim()
    submittedRef.current = next
    if (next === query && settled) openIfBillNumber(settled)
    else commit(draft)
  }, [commit, draft, openIfBillNumber, query, settled])

  return {
    query,
    draft,
    results: answer?.response ?? null,
    isLoading: query !== '' && !settled && !failed,
    failed,
    setDraft: useCallback(
      (value: string) => {
        setDraft(value)
        if (value.trim() === '') commit('')
      },
      [commit],
    ),
    submit,
    clear: useCallback(() => {
      setDraft('')
      commit('')
    }, [commit]),
    retry: useCallback(() => setRetryKey((key) => key + 1), []),
  }
}
