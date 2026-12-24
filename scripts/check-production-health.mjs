#!/usr/bin/env node
/**
 * Fails when production needs a person: summaries stalled, placeholders in the feed, or ingest not running.
 * `.github/workflows/production-health.yml` runs it daily; a failed run makes GitHub email the repo owner.
 * A quiet floor or a recess is never a problem here. Try it by hand: `node scripts/check-production-health.mjs`.
 */
import { pathToFileURL } from 'node:url'

// workers.dev, not trackcongress.org: Bot Fight Mode challenges automation on the custom domain.
const HEALTH_URL =
  process.env.HEALTH_URL || 'https://congress-tracker-api.fernandezdelaradylan.workers.dev/health'

/** What a person should act on, as one line each. Empty when all is well. */
export function healthProblems(health) {
  const ingest = health?.data?.ingest
  if (!ingest) return ['/health has no ingest section']
  const problems = []
  if (!['ok', 'degraded'].includes(ingest.status)) {
    problems.push(`Ingest is ${ingest.status}: ${ingest.message}`)
  }
  const queue = ingest.summary_queue
  if (!queue) {
    problems.push('The summary queue could not be read')
  } else if (queue.stalled) {
    problems.push(
      queue.blocked_by_config > 0
        ? `Summaries blocked: ${queue.blocked_by_config} job(s) failing on the OpenRouter account or model setting (${queue.queued} queued)`
        : `Summaries stalled: ${queue.queued} queued, oldest since ${queue.oldest_queued_at}, last written ${queue.last_written_at ?? 'never'}`,
    )
  }
  if (ingest.placeholder_summary_count > 0) {
    problems.push(`${ingest.placeholder_summary_count} feed bill(s) show a placeholder instead of a summary`)
  }
  if (ingest.missing_digest_count > 0) {
    problems.push(`${ingest.missing_digest_count} feed bill(s) have no summary at all`)
  }
  if (ingest.senate_vote_menu_cache?.stale) {
    problems.push(`Senate votes have not been read for ${ingest.senate_vote_menu_cache.age_hours}h`)
  }
  return problems
}

async function fetchHealth() {
  let lastError
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 20_000))
    try {
      const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.json()
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const problems = await fetchHealth().then(healthProblems, (err) => [`${HEALTH_URL} is unreachable: ${err.message}`])
  for (const problem of problems) console.log(`::error title=trackcongress.org::${problem}`)
  if (problems.length === 0) console.log('Production is healthy.')
  process.exitCode = problems.length > 0 ? 1 : 0
}
