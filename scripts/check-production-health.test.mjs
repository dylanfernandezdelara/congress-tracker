import assert from 'node:assert/strict'
import test from 'node:test'
import { healthProblems } from './check-production-health.mjs'

/** A recess: no votes for weeks, an empty queue, the cron still running. */
const quiet = {
  status: 'ok',
  message: 'Scheduled ingest completed within the expected window. Floor has been quiet since 2026-08-08 (24 day(s)).',
  floor_quiet_days: 24,
  missing_digest_count: 0,
  placeholder_summary_count: 0,
  summary_queue: { queued: 0, oldest_queued_at: null, last_written_at: '2026-08-10T00:00:00.000Z', blocked_by_config: 0, stalled: false },
  senate_vote_menu_cache: { age_hours: 4.7, stale: false },
}
const problems = (overrides = {}) => healthProblems({ data: { ingest: { ...quiet, ...overrides } } })

test('says nothing on a quiet floor, or on a degraded state that needs no one', () => {
  assert.deepEqual(problems(), [])
  assert.deepEqual(problems({ status: 'degraded', message: 'Intro discovery soft-failed' }), [])
})

test('fires on stale, failed or unknown ingest', () => {
  for (const status of ['stale', 'failed', 'unknown']) {
    assert.match(problems({ status, message: 'why' }).join(), new RegExp(`Ingest is ${status}: why`))
  }
})

test('fires on stalled or blocked summaries, and when the queue cannot be read', () => {
  const queue = { queued: 1018, oldest_queued_at: '2026-12-13T00:00:00.000Z', last_written_at: '2026-12-15T09:35:00.000Z', stalled: true }
  assert.match(problems({ summary_queue: { ...queue, blocked_by_config: 0 } }).join(), /Summaries stalled: 1018 queued/)
  assert.match(problems({ summary_queue: { ...queue, blocked_by_config: 6 } }).join(), /Summaries blocked: 6/)
  assert.match(problems({ summary_queue: undefined }).join(), /could not be read/)
})

test('fires on placeholders, missing summaries, a stale Senate menu and an empty reply', () => {
  assert.match(problems({ placeholder_summary_count: 7 }).join(), /7 feed bill\(s\) show a placeholder/)
  assert.match(problems({ missing_digest_count: 2 }).join(), /2 feed bill\(s\) have no summary/)
  assert.match(problems({ senate_vote_menu_cache: { age_hours: 65, stale: true } }).join(), /65h/)
  assert.equal(healthProblems({}).length, 1)
})
