#!/usr/bin/env node
/**
 * Viewport QA for the web UI.
 *
 * Run with the dev server up: npm run dev:web
 * Usage: npm run qa:web
 * Env: QA_WEB_URL (default http://127.0.0.1:5173), QA_WEB_OUT_DIR (default artifacts/qa-viewports)
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baseUrl = process.env.QA_WEB_URL ?? 'http://127.0.0.1:5173'
const outDir = path.resolve(rootDir, process.env.QA_WEB_OUT_DIR ?? 'artifacts/qa-viewports')

const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1'

const VIEWPORTS = [
  { id: 'mobile-narrow', width: 320, height: 568, label: 'iPhone SE', mobile: true },
  { id: 'mobile', width: 390, height: 844, label: 'iPhone 14', mobile: true },
  { id: 'desktop', width: 1280, height: 800, label: 'Desktop', mobile: false },
  { id: 'desktop-wide', width: 1440, height: 900, label: 'Desktop wide', mobile: false },
]

const THEMES = ['light', 'dark']

const LONG_DIGEST_LEAD =
  'This bill blocks federal aid for students enrolled at institutions with no physical campus.'
const LONG_DIGEST = `${LONG_DIGEST_LEAD} ${'It also adds reporting requirements. '.repeat(8)}`.trim()

const MOCK_FEED = {
  items: [
    {
      bill: { congress: 119, type: 'S', number: 2, title: 'Sample Act' },
      policy_area: 'Defense',
      digest: {
        headline: 'Plain headline for readers',
        what_it_does: LONG_DIGEST,
        key_points: [
          'Blocks aid for ghost enrollments',
          'Requires campus verification',
          'Adds annual reporting rules',
        ],
        terms_explained: [],
      },
      raw_summary_text: `${'Official CRS summary text. '.repeat(40)}`.trim(),
      passage_votes: [
        {
          chamber: 'Senate',
          question: 'On Passage of the Bill',
          result: 'Passed',
          yeas: 52,
          nays: 47,
          date: '2026-06-05',
        },
      ],
      latest_passage_date: '2026-06-05',
      latest_activity_date: '2026-06-05',
      text_changes: {
        summary_version: 'Introduced',
        summary_version_date: '2026-06-01',
        latest_version: 'Engrossed',
        latest_version_date: '2026-06-04',
        added_provisions: [{ label: 'Sec. 4.', heading: 'Public spending dashboard details' }],
        more_added_count: 0,
      },
    },
  ],
  total: 1,
  limit: 50,
  offset: 0,
  has_more: false,
}

async function loadPlaywright() {
  try {
    return await import('playwright')
  } catch {
    throw new Error(
      'Playwright is required for viewport QA. Run: npm install && npx playwright install chromium',
    )
  }
}

async function waitForServer(url) {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`Dev server not reachable at ${url}. Start it with: npm run dev:web`)
}

async function auditHomePage(page) {
  return page.evaluate(() => {
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const heading = document.querySelector('h1')
    const feedRow = document.querySelector('#feed-top .feed-row')
    const topic = document.querySelector('#feed-top [data-feed-topic]')
    const policyArea = document.querySelector('#feed-top [data-feed-policy-area]')
    const statusLine = document.querySelector('#feed-top [data-feed-status]')
    const summary = document.querySelector('#feed-top [data-feed-summary]')
    const issues = []

    const collectHorizontalClipping = (rect, label) => {
      if (rect.left < -0.5) issues.push(`${label} clipped on the left`)
      if (rect.right > viewportWidth + 0.5) issues.push(`${label} clipped on the right`)
      if (rect.width <= 0 || rect.height <= 0) issues.push(`${label} not visible`)
    }

    const collectFullClipping = (rect, label) => {
      collectHorizontalClipping(rect, label)
      if (rect.top < -0.5) issues.push(`${label} clipped on the top`)
      if (rect.bottom > viewportHeight + 0.5) issues.push(`${label} clipped on the bottom`)
    }

    if (!heading) issues.push('page heading missing')
    if (heading && heading.textContent?.trim() !== 'Track Congress') {
      issues.push('page heading should read Track Congress')
    }
    // One column, in this order, at every width; both header links must land on their section.
    const search = document.querySelector('input[type="search"]')
    const votes = document.querySelector('#votes')
    const schedule = document.querySelector('#schedule')
    if (!search) issues.push('search box missing')
    if (!votes) issues.push('votes section missing')
    if (!schedule) issues.push('committee schedule missing')
    if (search && votes && schedule) {
      const tops = [search, votes, schedule].map((el) => el.getBoundingClientRect())
      if (!(tops[0].top < tops[1].top && tops[1].bottom <= tops[2].top)) {
        issues.push('search, votes and schedule are not stacked in order')
      }
      if (tops.some((rect) => Math.abs(rect.left + rect.width / 2 - (tops[1].left + tops[1].width / 2)) > 24)) {
        issues.push('page is not one column')
      }
      collectHorizontalClipping(tops[2], 'committee schedule')
    }
    if (!schedule?.textContent?.includes('Hearing on farm loans')) issues.push('meeting missing from the schedule')
    for (const target of ['#votes', '#schedule']) {
      const link = document.querySelector(`.site-header a[href="${target}"]`)
      if (!link) issues.push(`header link to ${target} missing`)
      else {
        const rect = link.getBoundingClientRect()
        collectFullClipping(rect, `header link to ${target}`)
        if (heading && rect.left < heading.getBoundingClientRect().right + 4) {
          issues.push(`header link to ${target} overlaps the site name`)
        }
        if (rect.height < 44) issues.push(`header link to ${target} is shorter than 44px`)
      }
    }
    if (document.documentElement.scrollWidth > viewportWidth) issues.push('page scrolls sideways')
    if (!feedRow) issues.push('feed row missing')

    if (heading) collectFullClipping(heading.getBoundingClientRect(), 'page heading')

    if (feedRow) {
      const rowRect = feedRow.getBoundingClientRect()
      collectHorizontalClipping(rowRect, 'feed row')
      if (rowRect.bottom <= 0 || rowRect.top >= viewportHeight) {
        issues.push('feed row not visible in viewport')
      }
      // The collapsed row height is content-driven; mobile summary height is capped by word limits.
    }

    const isCssLineClamped = (element) => {
      const style = window.getComputedStyle(element)
      const clamp = style.webkitLineClamp || style.getPropertyValue('-webkit-line-clamp')
      return Boolean(clamp && clamp !== 'none' && clamp !== 'unset' && Number(clamp) > 0)
    }

    if (topic) {
      collectHorizontalClipping(topic.getBoundingClientRect(), 'feed topic')
    } else {
      issues.push('feed topic missing')
    }

    // One status phrase per row ("Passed the Senate 62–33 · R 47–2 · D 14–30").
    if (statusLine) {
      const statusRect = statusLine.getBoundingClientRect()
      collectHorizontalClipping(statusRect, 'feed status line')
      if (statusRect.bottom <= 0 || statusRect.top >= viewportHeight) {
        issues.push('feed status line not visible in viewport')
      }
    } else {
      issues.push('feed status line missing')
    }

    if (policyArea) {
      collectHorizontalClipping(policyArea.getBoundingClientRect(), 'feed policy area')
      if (viewportWidth < 640) {
        const policyRect = policyArea.getBoundingClientRect()
        if (policyRect.bottom <= 0 || policyRect.top >= viewportHeight) {
          issues.push('feed policy area not visible on mobile')
        }
      }
    }

    if (summary) {
      collectHorizontalClipping(summary.getBoundingClientRect(), 'feed summary')

      // Collapsed summaries are capped at ~25 words + a few bullets — guard mobile height.
      if (viewportWidth < 640) {
        const summaryRect = summary.getBoundingClientRect()
        if (summaryRect.height > viewportHeight * 0.45) {
          issues.push('feed summary taller than 45% of viewport on mobile')
        }
      }
    } else {
      issues.push('feed summary missing')
    }

    // Length for topic/teaser/bullets is owned in JS — CSS must not line-clamp them.
    const clampTargets = [
      ['feed topic', topic],
      ['feed teaser', summary?.querySelector('.feed-row-teaser')],
      ['feed summary bullets', summary?.querySelector('.feed-row-summary-bullets')],
    ]
    for (const [label, element] of clampTargets) {
      if (!element) continue
      if (isCssLineClamped(element)) {
        issues.push(`${label} is line-clamped (JS owns length; CSS must not truncate)`)
      }
    }

    return {
      issues,
      theme: document.documentElement.dataset.theme ?? 'light',
    }
  })
}

const MOCK_SCHEDULE = {
  upcoming: [
    {
      id: '1',
      congress: 119,
      chamber: 'House',
      day: '2099-06-09',
      starts_at: '2099-06-09T14:00:00Z',
      type: 'Hearing',
      status: 'scheduled',
      title: 'Hearing on farm loans',
      committees: ['House Agriculture Committee'],
      location: 'Longworth House Office Building 1300',
      bills: [{ congress: 119, type: 'S', number: 2, headline: 'Plain headline from the schedule' }],
      bill_count: 1,
      url: 'https://www.congress.gov/',
    },
  ],
  past: [],
  has_more_past: false,
  checked_at: '2026-06-14T00:00:00.000Z',
}

async function installApiMocks(page) {
  await page.route('**/feed/latest.json**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(MOCK_FEED),
    })
  })

  await page.route('**/schedule/meetings.json**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(MOCK_SCHEDULE),
    })
  })

  await page.route('https://fonts.googleapis.com/**', async (route) => route.abort())
  await page.route('https://fonts.gstatic.com/**', async (route) => route.abort())
}

async function main() {
  await waitForServer(baseUrl)

  const { chromium } = await loadPlaywright()
  fs.mkdirSync(outDir, { recursive: true })

  const results = []
  let failures = 0

  const browser = await chromium.launch()

  try {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        const caseId = `${viewport.id}-${theme}`
        const page = await browser.newPage({
          viewport: { width: viewport.width, height: viewport.height },
          deviceScaleFactor: viewport.width < 500 ? 2 : 1,
          isMobile: Boolean(viewport.mobile),
          hasTouch: Boolean(viewport.mobile),
          userAgent: viewport.mobile ? IPHONE_SAFARI_UA : undefined,
        })

        await installApiMocks(page)

        await page.addInitScript((selectedTheme) => {
          localStorage.setItem('theme', selectedTheme)
          document.documentElement.dataset.theme = selectedTheme
        }, theme)

        // Home
        await page.goto(baseUrl, { waitUntil: 'domcontentloaded' })
        await page.getByText('Plain headline for readers').waitFor({ timeout: 10_000 })
        await page.getByText('Hearing on farm loans').waitFor({ timeout: 10_000 })
        await page.locator('#feed-top').scrollIntoViewIfNeeded()

        const homeAudit = await auditHomePage(page)
        if (homeAudit.theme !== theme) {
          homeAudit.issues.push(`expected ${theme} theme but got ${homeAudit.theme}`)
        }

        const homeScreenshotPath = path.join(outDir, `${caseId}.png`)
        await page.screenshot({ path: homeScreenshotPath, fullPage: false })

        const homePassed = homeAudit.issues.length === 0
        if (!homePassed) failures += 1
        results.push({
          id: caseId,
          route: 'home',
          viewport: viewport.label,
          theme,
          passed: homePassed,
          issues: homeAudit.issues,
          screenshot: path.relative(rootDir, homeScreenshotPath),
        })

        await page.close()
      }
    }
  } finally {
    await browser.close()
  }

  const summary = {
    checkedAt: new Date().toISOString(),
    baseUrl,
    total: results.length,
    passed: results.filter((result) => result.passed).length,
    failed: failures,
    results,
  }

  const summaryPath = path.join(outDir, 'summary.json')
  fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`)

  console.log(`Viewport QA: ${summary.passed}/${summary.total} passed`)
  for (const result of results) {
    const status = result.passed ? 'PASS' : 'FAIL'
    console.log(`  [${status}] ${result.viewport} / ${result.theme} / home`)
    if (!result.passed) {
      for (const issue of result.issues) {
        console.log(`         - ${issue}`)
      }
    }
  }
  console.log(`Artifacts: ${path.relative(rootDir, outDir)}/`)

  if (failures > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
