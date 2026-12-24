# Congress Tracker

Cloudflare-native app: ingest House + Senate **passage** roll-call votes, summarize bills in plain English from their text via OpenRouter (`digest/`), serve an action-row feed.

**The launch plan lives in [`docs/LAUNCH.md`](docs/LAUNCH.md).** Read it first, check production `/health`, and update the plan when an item lands.

## Runtime surfaces

- `workers/senate_data_worker/wrangler.toml` — Cloudflare Worker (ingestion + API)
- `web/` — Vite + React feed UI

## Commands

### Install and setup

```bash
npm run setup # same as ./scripts/cursor-cloud-setup.sh (Cursor Cloud runs this via .cursor/environment.json)
```

Copy `workers/senate_data_worker/.dev.vars.example` to `.dev.vars` and set `CONGRESS_API_KEY`, `OPENROUTER_API_KEY`, and optionally `OPENROUTER_MODEL`.

`npm run setup` also installs root Playwright tooling used by `npm run qa:web`, and creates a placeholder `web/dist` from `web/index.html` so wrangler `[assets]` can start (`npm run build:web` produces real assets).

Local ↔ Cursor Cloud parity: [`docs/LOCAL_DEVELOPMENT.md`](docs/LOCAL_DEVELOPMENT.md). Quick check: `npm run verify:local`.

**Local data:** Local D1 starts empty. Run `npm run seed` for offline sample
feed, members and committee meetings (no API keys). Do this before UI work.

### Local development

- **Seed sample data (required for local UI):** `npm run seed`
- Worker: `npm run dev:worker` (`http://127.0.0.1:8787`; needs `web/dist` — `npm run setup` creates a placeholder, `npm run build:web` makes real assets)
- Web: `npm run dev:web` (`http://127.0.0.1:5173`)
- Trigger live ingestion (needs API keys): `curl -fsS -X POST http://127.0.0.1:8787/__pipeline/run/feed`
- Feed JSON: `http://127.0.0.1:8787/feed/latest.json?limit=50&offset=0` (paginated object; read `items`)

### Verification

```bash
npm test
```

#### Driving the real UI (agents)

Use [`.cursor/skills/verify-congress-tracker/SKILL.md`](.cursor/skills/verify-congress-tracker/SKILL.md). Launch / doctor / drive / cleanup via `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker`. The helper uses isolated ports (5174/8788) and isolated sample D1, and exposes Chrome DevTools via `browser cdp|eval|console|network`.

### Cursor Cloud ship checklist (required for `web/` changes)

Viewport QA and thermonuclear review run in **Cursor / Cursor Cloud**, not GitHub Actions. Every agent session should follow this before opening or updating a PR:

1. `npm test`
2. For `web/` changes: `npm run dev:web` (separate terminal) then `npm run qa:web`. If the change touches sheets or dialogs, also `npm run qa:sheets` (real Chromium and WebKit: close paths, stacking, focus return, filter Escape, placement, enter motion; jsdom cannot see these). For behavior changes in `web/`, also prove the affected feature with the verify skill (`.cursor/skills/verify-congress-tracker/SKILL.md`) and keep evidence under `artifacts/verify/`.
3. Run thermonuclear review per `.cursor/rules/pr-thermonuclear-review.mdc` (two Grok 4.6 thermos passes in one background launch, then synthesize); fix CRITICAL and WARNING findings; repeat until CLEAR. Never launch thermos on Grok 4.5 (`cursor-grok-4.5-high-fast`).
4. `npm run preview` — paste the Cloudflare Preview URL into **chat for the user** and the PR (do not wait for the user to ask). If that URL’s feed lags production, run `npm run sync:preview-db` once (it exports production D1 and briefly makes live queries unavailable; do not run it on every preview upload).
5. Include QA results, thermonuclear review outcome, and preview URL in the PR description

Whenever you change the UI (`web/`), always share the preview URL in your reply so the user can click through and review the visual changes. Each `npm run preview` run prints a new version-specific URL; do not reuse an older link unless you confirm it matches the current build.

`qa:web` checks home across iPhone SE (320px), iPhone 14 (390px), desktop (1280px), and wide desktop (1440px) in both light and dark mode (8 checks). It verifies the header, theme, feed row and headlines are not clipped, that search, votes and the committee schedule stack in one column with working header links, and that the requested theme is active. Override the target URL with `QA_WEB_URL` if Vite uses a non-default port. Screenshots and a JSON summary land in `artifacts/qa-viewports/`.

Agent context lives in this file and `.cursor/rules/` (`pr-viewport-qa.mdc`, `pr-thermonuclear-review.mdc`) so any Cursor session picks up the same workflow without depending on GitHub.

### Production deploys (Cloudflare Workers Builds, not GitHub Actions)

Pushes to `main` should deploy production via Cloudflare Workers Builds
(`wrangler deploy` via the worker package on the production trigger).
PR branches use `wrangler versions upload` for preview URLs only.

One-time or drift fix: `npm run configure:cloudflare-builds` (needs a user API
token with Workers Builds Configuration: Edit). Details:
[`docs/PREVIEW_DEPLOYMENTS.md`](docs/PREVIEW_DEPLOYMENTS.md).

### Preview deployments (browser-openable, no production impact)

The Worker serves the bundled React app (Workers static assets), so one preview
URL shows the whole app. To produce a shareable preview URL:

```bash
npm run preview   # builds web/dist + `wrangler versions upload`; prints a Preview URL
```

- A Cursor Cloud agent runs with `wrangler` + `CLOUDFLARE_API_TOKEN` /
  `CLOUDFLARE_ACCOUNT_ID` already set. Step 4 of the ship checklist runs
  `npm run preview` and pastes the printed URL — do not wait for the user to ask.
- For a stable per-branch URL: `cd workers/senate_data_worker && npx wrangler versions upload --env preview --preview-alias <name>`.
- Previews never receive production traffic (`versions upload` ≠ `deploy`). Deployed
  previews use the `[env.preview]` D1 database (`congress-tracker-preview`); local
  `wrangler dev` uses `preview_database_id`. Pipeline writes are blocked on preview
  hostnames, and cron does not run there, so the preview DB can lag. Copy
  production into it with `npm run sync:preview-db` when the preview feed is
  stale (export production, write preview only; remote export stalls production
  D1 briefly). All preview URLs share that D1. Do not run the clone on every
  `npm run preview`.
- Full details and safety notes: `docs/PREVIEW_DEPLOYMENTS.md`.

## API

- `GET /health` — liveness plus `data.ingest` scheduled-run freshness (`ok` | `degraded` | `stale` | `failed` | `unknown`); top-level `status` is `ok` only when ingest is healthy. Ingest is `degraded` when any feed-visible bill lacks a complete digest (`missing_digest_count` matches `/feed/latest`, including intros) or a feed bill with a CRS summary still shows the title-fallback placeholder (`placeholder_summary_count`: the rewrite never landed)
- `GET /debug/ingest.json` — detailed ingest monitor payload
- `GET /` (document navigation, `Accept` prefers HTML) with `?bill=` — Worker fetches the SPA `index.html` from ASSETS and rewrites `og:title` / `og:description` / `og:url` plus matching Twitter tags from the bill digest (canonical URL `https://trackcongress.org/?bill=...`). Requires `[assets] run_worker_first = true` so asset-first routing does not serve the static shell before the rewrite (a path include-list disables SPA `Sec-Fetch-Mode` routing and would HTML-fallback `/feed/*.json`). Works for any bill `lookupBill` finds (waits at most 3 s for Congress.gov); otherwise the static site meta stays. Not a `/bill/:id` page.
- `GET /og/bill/:billParam.png?v=` — 1200×630 share card PNG: wordmark and bill number, the headline, and on the right the outcome (`Passed House`, `Became law` + date, `In committee`) with yes and no counts, each over a bar colored by the parties that cast those votes, and a 2/3 tick when the vote needed two-thirds. Rendered with `workers-og` (satori + resvg WASM) and cached in the Cache API under a key built from the bill + the **server-computed** content version (`ogImageCacheKey`; the request query string never reaches the key, so junk params — including old `quote=` links — cannot force re-renders); falls back to the static `/og-image.png` when the bill is unknown, its status could not be checked, or rendering fails (`x-og-card: rendered|fallback`). `/?bill=` document navigations point `og:image` / `twitter:image` here with `v` = content version (`shared/og-card.ts`, which also holds `OG_CARD_DESIGN`; bump it when the look changes so link previews refetch). The worker builds the model (`og-card-model.ts`) and the HTML (`og-card-html.ts`); the web app has no preview twin
- `GET /feed/latest.json?limit=&offset=&chamber=House|Senate&state=NY&sponsor_chamber=House|Senate&sponsor=&sponsor_q=&party=D|R|I&policy=` — paginated feed (`{ items, total, limit, offset, has_more }`; `total` capped at 50). Membership is passage votes (45d) ∪ introductions (`introduced_date` in the last 7 days, ingest-capped). Optional filters AND together: `chamber` = passage-vote chamber, or originating chamber for intro-only bills; `state` = primary sponsor USPS state (needs `bill_sponsors` from feed ingest); `sponsor_chamber` = House/Senate of the primary sponsor (joins `members`); `sponsor` = primary sponsor bioguide (or `LOCAL:` seed id); `sponsor_q` = sponsor/member name substring; `party` = primary sponsor party; `policy` = exact digest `policy_area`. Sponsor facets share one EXISTS so they apply to the same primary sponsor. **Not** a bare array.
- `GET /feed/bill.json?bill=119-hr-1` — one bill by id, in the feed or not, any Congress (`{ item: FeedItem, status_checked }`; 400 malformed, 404 no such bill on Congress.gov, 503 Congress.gov did not answer and D1 has nothing). `storage/bill.ts` `lookupBill`: D1 alone when the bill's lifecycle row is under 48 hours old, otherwise Congress.gov read on demand (4 requests) and laid over D1, because most stored bills outside the feed have no current status and `votes` starts in April 2026. **Read-only:** never writes D1, queues a summary or calls a model; `digest: null` means no summary is written. `untallied_passages` lists voice-vote and unanimous-consent passages. Cached at the edge for 1 hour (D1-only 60 s, 404 10 min, failures never); on-demand reads pause while the shared Congress.gov key has under 5,000 requests left. `/?bill=` pages open a bill missing from the first feed page through this route, and the OG rewrite and share card use the same lookup
- `GET /search/bills.json?q=` — keyword search over every bill with a summary (ours, or CRS text), in the feed or not (`{ q, is_bill_number, items, has_more }`, up to 30; `storage/search.ts`). Terms match word starts (one or two letters match whole words) in the title, headline, summary, topic and CRS text; of three or more words a bill may miss one. A bill number ("hr 3000", "S. 4668") returns that bill first even when D1 has no such row. Results carry no votes or status: the page opens one through `/feed/bill.json`. D1 only, a plain scan (about 140 ms over 2,658 bills): no FTS table, because D1 cannot export a database that has one and `sync:preview-db` exports production
- `GET /schedule/meetings.json?past_offset=` — committee hearings and meetings (`{ upcoming, past, has_more_past, checked_at }`): today and later soonest first, then the last 45 days latest first, 10 at a time. Days are Washington days. D1 only (`storage/schedule.ts`); `bills` are the bills Congress.gov itself lists on the meeting that have a summary here, `bill_count` is all it lists
- `GET /stats/members.json?q=&chamber=House|Senate&state=NY&limit=` — member autocomplete for sponsor filters (`{ items, q, limit }`; excludes `LIS:` placeholders; keeps `LOCAL:` seed members)
- `GET /stats/member.json?bioguide=` (also `bioguide_id=`) — one member's session tallies, recent party-line breaks (`recent_cross_votes` includes `bill_id` `119-hr-1`, `title`, `headline`, `in_feed`), and up to 5 primary-sponsored bills in this Congress (`sponsored_bills` with `latest_action_text` + `in_feed`, `sponsored_bills_total`). `in_feed` uses the same membership predicate as `/feed/latest`.
- `GET /stats/policy-areas.json` — distinct digest policy areas for the topic filter (`{ items: string[] }`)
- `GET /stats/session.json` — per-chamber passage vote aggregates
- `GET /stats/tightness.json` — recent-lookback House passage + Senate passage/nomination dots with `party_splits` / cohesion, plus House-passed bills still `in_second_chamber_committee` (`senate_waiting`). One round trip for the right-rail tightness strip. Read-only SELECT over existing tables.
- `GET /stats/recent-laws.json?limit=` — recently enacted bills (default 5, cap 10); each law embeds its full feed `item` (`FeedItem | null`) for expand-in-place detail. Daily feed ingest lists Congress.gov `/v3/law/{congress}/pub` so enactment is not limited to bills still inside the passage-vote lookback.
- `GET /stats/recent-confirmations.json?limit=` — recent Senate nomination confirmations (default 5, cap 10); each item includes nominee, position/org, tally, plain-English background, named cross-party voters (`cross_party_votes`), and a grounded Wikipedia-sourced `vote_context` ("why it was contested") when available. Vote-context uses the shared grounded-summary helpers in `synthesis/grounded-summary.ts` (confirmation adapter: `confirmation-vote-context.ts`); bill adapters can reuse the same prompt/parse/OpenRouter loop with a different source.
- `GET /stats/defectors.json?chamber=House|Senate&limit=5` — party cross-vote rankings (needs `member_votes`)
- `GET /stats/portfolios.json?chamber=House|Senate&limit=5` — disclosure-based portfolio movers
- `POST /__pipeline/run/feed` (cron also runs feed + member-votes daily at 10:00 UTC)
- `POST /__pipeline/senate-vote-menu` — admin upload of Senate LIS vote-menu XML into D1 cache (`?run_feed=1` to chain ingest); break-glass when Browser Rendering + D1 cache both fail. Daily cron uses the Worker `BROWSER` binding to fetch senate.gov after plain `fetch` 403s. Ops script: `npm run refresh:senate-menu`
- `POST /__pipeline/purge-cache` — zone-wide Cloudflare edge cache purge (admin; also runs automatically after successful pipeline writes when `CACHE_PURGE_TOKEN` is set)
- `POST /__pipeline/run/digest-refresh?bill=HR1234&bills=S.2` — rewrite named bills now (admin), through the same writer as the sweep (`digest/write.ts`: Sonnet, Luna for giant bills), whatever their fingerprint. Counts against the daily budget. Cap `DIGEST_REFRESH_MAX_BILLS` (25). Returns `models`, `costUsd` and per-bill `failures` (a rejected summary lists the blocking checks)
- `POST /__pipeline/run/session-backfill` — full-session vote backfill (admin)
- `POST /__pipeline/run/member-votes` — ingest per-member passage votes (admin; also chained after daily feed cron)
- `POST /__pipeline/run/process-backfill` — capped/resumable committee-process discovery + hydration (admin; re-invoke until `bills_remaining` is 0)
- `POST /__pipeline/run/process-refresh` — hydrate pending `process_refresh_queue` bills only (admin; daily feed also force-refreshes a capped slice of feed bills)
- `POST /__pipeline/run/executive-posts` — Truth Social executive ingest (admin; also hourly cron)
- `POST /__pipeline/run/summary-sweep?limit=` — the hourly summary sweep, on demand (admin; `limit` caps both rewrites and batch bills, max `DIGEST_SWEEP_ADMIN_MAX_BILLS`). See **Plain-language summaries** below
- `POST /__pipeline/run/lifecycle-recheck?limit=&apply=1` — re-read stored laws from Congress.gov and report each status change (admin; **dry run unless `apply=1`**; one-time repair after a parser change, see `LIFECYCLE_RECHECK_LAWS_UPDATED_BEFORE`)
- `POST /__pipeline/run/committee-meetings` — read new and changed committee meetings from Congress.gov now (admin; also hourly at :50). Up to 200 a run; repeat until `remaining` is 0
- `POST /__pipeline/run/disclosures` — local-dev sample disclosures only (`ENABLE_SAMPLE_DISCLOSURES=1` and `ALLOWED_ORIGIN=*` in `.dev.vars`; never in production)

**Member data backfill (production):** Daily cron already chains feed then `member-votes`. After
deploy, still run `session-backfill` (then re-run `member-votes` if needed) against the
**production** Worker before expecting full-session member stats. Preview
Workers block admin writes and use a separate D1 (`congress-tracker-preview`); that
database is not filled by `npm run seed` (seed is local Miniflare only). If a preview
URL’s feed is stale vs production, run `npm run sync:preview-db` once. Local offline:
`npm run seed` populates sample members (and clears any local real roster).

**Daily ingest (production):** Cloudflare cron runs `runFeedWithMemberVotes` (feed then
best-effort `member-votes`) at **10:00 UTC**, `runExecutivePostsPipeline` hourly at **:20**
(`20 * * * *`), and the summary sweep hourly at **:35** (`35 * * * *`), and the committee schedule hourly at **:50** (`50 * * * *`; writes only `committee_meetings`, takes no
lease) — see `[triggers]` in
`workers/senate_data_worker/wrangler.toml` (`crons = ["0 10 * * *", "20 * * * *", "35 * * * *", "50 * * * *", "* * * * *"]`; the
last is the eval-round check, which takes no lease and writes only eval tables).
The feed, executive and summary jobs share one write lease, so they fire on distinct minutes; a :35 sweep that runs its
full 15 minutes still frees the lease before the 10:00 feed.
`wrangler deploy` applies that schedule; use `npm run deploy:triggers` in
`workers/senate_data_worker` only after `wrangler versions upload` previews. A new or changed cron can take
several minutes to start firing after a deploy (Cloudflare propagates schedules separately): wait before
concluding a deploy skipped it, and expect production versions to show `version_upload` in `wrangler versions list`
even from `wrangler deploy` (Wrangler 4 deploys through the versions API). The feed pipeline
only upserts **new** passage votes (skips known roll-call keys). For digests it only stores sponsors,
gives a bill with no summary a deterministic title fallback (`synthesis/title-fallback-digest.ts`,
worker-only `source: "title_fallback"` marker, stripped from the public feed) so the feed never shows
a hole, and queues the bill for a summary; the hourly sweep writes it.
Because Congress.gov lists House
votes oldest-first, daily runs scan list pages until the lookback window is reached (~5 list
requests per run for the current session). Ingest success/failure is persisted in D1
(`pipeline_state`) and surfaced on `GET /health` (`data.ingest`) and `GET /debug/ingest.json`;
web ops UI at `/debug`. See `docs/MONITORING.md`. Manual production ingestion is
`POST /__pipeline/run/feed` on the deployed Worker with
`Authorization: Bearer <PIPELINE_ADMIN_TOKEN>`.

Shared stats/feed JSON types live in `shared/stats-api-types.ts` and `shared/feed-api-types.ts`
(imported by worker + web).

## One-time repairs and backfills (run on demand)

A repair of stored data runs once, on demand, not as a slow drip on a cron. Add the task to
`workers/senate_data_worker/scripts/prod-tasks.ts` (it calls the worker's own pipeline code), then:

```bash
cd workers/senate_data_worker
npm run prod-data -- <task>            # dry run: reads production D1, prints what would change, writes nothing
npm run prod-data -- <task> --apply    # writes
```

`scripts/prod-data.mjs` runs the task in Node against production D1 through `wrangler d1 execute --remote` (this
machine's `wrangler login`; no admin token, no `wrangler dev`). Reads run as they come; writes are held and sent in
one `--file` before the next read, so 150 bills take ~30 s. Congress.gov calls use `CONGRESS_API_KEY` from `.dev.vars`.
Check a dry run's changes against Congress.gov before `--apply`. Expose the same task as a `/__pipeline/run/*` route
when the deployed worker should be able to run it too.

## Plain-language summaries

Every bill summary is written by `workers/senate_data_worker/src/digest/` from the bill's own text
(newest printed version from Congress.gov), with the CRS summary and floor votes as context. The
reader is someone deciding whether they would support the bill and whether their members voted the
way they would, so summaries lead with concrete effects on people and stay strictly neutral.

- **Prompt** `digest/prompt.ts` (`PROMPT_VERSION`, v3.4; recorded on each summary). "Who it affects" groups must be named in the sources or be the direct subject of a provision, never the agency that carries the bill out. An unnumbered list (counties, agencies, programs) is never totaled: the writer names a few or says what kind, and gives a count only when the text states one. Headlines are about the change, never the vote (the page shows it beside the headline); the checks block "House votes to…"-style headlines. A resolution's preamble ("Whereas" clauses) is kept in the text the writer and the checks read, under a PREAMBLE line, and the prompt treats it like findings: the sponsor's framing, attributed ("the resolution notes…"), never stated in the summary's own voice. Bills over ~30k tokens are split along their
  own divisions/titles (`bill-text-parse.ts`), summarized per part, then combined with a "What's
  inside" breakdown. Import-free, so `scripts/digest-eval` uses the same file.
- **Models** `digest/models.ts`: new bills → `openai/gpt-6-luna` (high effort) through OpenRouter's
  **Batch API** (half price, usually minutes). Bills that matter (floor vote or action, reported by
  committee, law, feed window, named in an executive post) → `anthropic/claude-sonnet-5` on the
  normal API (OpenRouter refuses Sonnet batches). Giant bills stay on Luna at every tier. Overrides:
  `DIGEST_NEW_MODEL`, `DIGEST_REWRITE_MODEL`. `DIGEST_REWRITE_MODEL` set to an Anthropic id (`claude-sonnet-5-5`,
  `claude-opus-5-5`, `claude-haiku-5-5`) sends rewrites to the Anthropic API directly (`digest/anthropic-client.ts`,
  `ANTHROPIC_API_KEY` secret, medium effort, no temperature, 8k output cap that the budget estimate assumes in full,
  priced from usage; not through AI Gateway). Without the key, rewrites stay on OpenRouter. Production sets
  `DIGEST_REWRITE_MODEL = "claude-sonnet-5-5"` in `[vars]` since 2026-10-17 (Dylan's pick after round 7). Not `OPENROUTER_MODEL`
  (that one is for the free-model features: confirmations, executive links).
- **Checks** `digest/checks.ts` run before anything is stored: a number the sources do not contain,
  a judging word, or an empty field blocks the summary; the writer retries once with the other model
  (Luna ↔ Sonnet; for long bills only the combine pass), and otherwise the current summary stays.
  Warnings are kept in `generator.warnings`. A judging word passes only as a term the bill defines (bill XML's
  `<term>`, which `billXmlToText` keeps quoted), a fixed term of art ("critical health care personnel", "historic preservation"), or a capitalized proper name or short title the sources spell the same way; the same words in the summary's own voice, and findings, stay blocked.
- **Provenance** `digest_json.generator` (worker-only, stripped from the feed): model, prompt version,
  tier, text version, `fingerprint` (hash of everything the summary was written from), `long`. The fingerprint
  carries `PROMPT_EPOCH` (v3), not the prompt version: a minor prompt change applies to new writes only; bump
  the epoch to have the sweep rewrite stored summaries as their bills come up (a site-wide rewrite costs dollars).
- **Queue** `digest_jobs` / `digest_batches` (`d1/digest-jobs.ts`). The hourly sweep
  (`pipeline/run-summary-sweep.ts`, its own `:35` cron) collects finished
  batches, discovers bills Congress.gov updated (all types, cursor in `pipeline_state`; only bills
  introduced in the last `DIGEST_NEW_BILL_DAYS` or already on the site), re-checks bills still waiting
  on text or CRS, rewrites a few bills that matter, and sends the rest to one Luna batch. A bill whose
  fingerprint is unchanged costs no model call. Writers elsewhere (feed, executive hydrate, public
  laws) only queue bills. Direct (normal API) writes are capped per run (`DIGEST_SYNC_WRITES_PER_RUN`,
  and none start after 10 minutes); each paid try is counted before it is made, and after
  `DIGEST_MAX_ATTEMPTS` failed tries on the same inputs a bill is **parked** until it changes.
  Long bills that matter go to the batch too (Luna at every tier).
- **AI Gateway**: normal-API calls (Sonnet rewrites, direct retries, long-bill parts) go through Cloudflare
  AI Gateway `trackcongress` (`OPENROUTER_BASE_URL` in `[vars]`, production only; `CF_AIG_TOKEN` secret for the
  authenticated gateway, sent to the gateway only). Its log id is stored as `generator.gateway_log_id`. Batch calls
  go straight to OpenRouter and are not in the gateway logs. Gateway retries, caching, rate and spend limits stay
  off: the worker has its own, and gateway refusals would count against bills.
- **Budget** `DIGEST_DAILY_BUDGET_USD` (set to $2 in `[vars]` since 2026-10-03; default $1 when unset), tracked in
  `pipeline_state` (`digest_spend:YYYY-MM-DD`). A batch's estimated cost counts when it is sent and
  the difference when it is collected. Over budget, the sweep waits for tomorrow. Every direct paid call (first try,
  the other model's retry, each slice of long-bill parts, each combine) is checked against its estimate first
  (`digest/cost.ts`, same formula as the batch estimate at normal-API prices); a write the budget cannot finish goes
  back to the queue with `last_error` "budget: $x left, needs ~$y", never parked. Its try is given back when nothing
  was sent; a paid first try whose fallback the budget blocked still counts (attempts count the model's failures).
  A direct call records its estimate before each attempt goes out (the client's spend hook) and settles the attempt
  that answered to its actual charge, so a timed-out retry the provider bills, or a worker killed mid-call, still
  counts; only a refusal that generated nothing (400/401/402/403/404/413/422/429) is taken back, never 408 or a 5xx.
  Records are one atomic upsert, on the UTC day the call started. A retry inside `chatCompletion` is not
  budget-checked again, so overshoot is bounded at one estimate per call.
- **Backfill** `POST /__pipeline/run/summary-backfill` (admin; **dry run unless `apply=1`**): returns
  bills, how many matter, estimated cost and days. `scope=site` queues the bills on the site without a
  current summary; `scope=congress` starts a walk over every bill of the Congress (cursor
  `digest_backfill_cursor`, by update day), which the sweep feeds a page at a time while fewer than 60
  jobs wait (constant `DIGEST_BACKFILL_QUEUE_FLOOR`). Backfill jobs are tagged (`digest_jobs.origin`),
  go after live ones, and may use at most half the day's budget (`DIGEST_BACKFILL_BUDGET_SHARE`), so new
  bills keep their summaries; raise `DIGEST_DAILY_BUDGET_USD` for the duration to go faster. Without it, summaries
  from before v3 are left alone unless the bill is queued for another reason.
- **Reader feedback**: removed before launch (no users yet). The `digest_feedback` table stays; nothing writes to it.
- **Judge** (eval rounds only, never production): Gemini 3.8 Flash, calibrated against Dylan's picks. Try
  another with `DIGEST_JUDGE_MODEL=<openrouter id>` (and `DIGEST_JUDGE_EFFORT=high|max` for reasoning models);
  results are written per model and never overwrite Gemini's. Tried 2026-09-27 on the same calibration set:
  DeepSeek V4.1 Flash ($0.18 vs $0.96) caught 1 of 8 planted "consider"→"require" errors and gave no verdict
  on 40% of calls. Muse Spark 1.3 max ($0.21) caught every planted number, vote and neutrality error and 6 of 8
  strength errors, but passed only 3 of Dylan's 5 round-2 picks on the run he reviewed (1 of 5 across all three
  runs; Gemini 5 of 5 either way): stricter on inferred wording ("stricter rules", "who it affects"). Use it as a
  second opinion on factual support. A stricter groups rule (fail a group unless the sources name it or it is the direct subject of a provision) was tried on round 6 (2026-10-04; `judge/round6-v3.4-judge-strict-groups.json`) and not adopted: it fails "California regulators", a group in Dylan's round-2 pick.
- **Remote eval rounds** (since 2026-11-27): the production worker writes eval outputs with its own OpenRouter key, so
  rounds need no key on the dev machine. `node scripts/digest-eval/remote.mjs estimate <round.json>` (free), then
  `request <round.json> --cap <usd>` writes a row to `eval_requests`; the one-minute cron (`* * * * *`,
  `eval/run-eval.ts`) writes each candidate's summary with the worker's `prepareBill`, v3.4 prompt and checks (CRS hidden
  from the model and the checks unless the round sets `crs: "given"`), stops at the cap, and stores replies in
  `eval_outputs`; `status` and `fetch <id>` bring them back to `artifacts/digest-eval/out/<round>/`. Single-pass bills
  only. It writes no digest and does not count against `DIGEST_DAILY_BUDGET_USD`. Bill sets: `bills-2026-11.json`
  (`tuning` for rounds, `heldout` only for the final pick).
  A candidate's `prompt` picks a prompt version from `eval/variants.ts` (`v3.4` production; `v4` adds a reader-focus
  block from Dylan's round-8 notes: outcome-first titles, the how and the when, fewer points; `v4-plan` and `v4-facts`
  add a thinking field the parser ignores). Judge rounds (`kind: "judge"`) compare two stored summaries, or one and the
  CRS summary, with the pairwise judge in `eval/judge.ts` (bill text only, never CRS, as its source).
  `scripts/digest-eval/judge-pairs.mjs` builds them (`calibrate` from a rating page's answers, `tournament` over a
  round) and scores them: both orders of every pair, a win only when both agree, Bradley–Terry with bootstrap intervals.
  Rating pages: `node scripts/digest-eval/build-rating-page.mjs <round.json> questions-2026-11.json <out.html>` builds a
  blind page (read one summary and answer the bill's question, then pick a favorite among CRS plus 3 rotated models;
  only summaries that passed the checks) to publish as an Artifact with the `db` capability; answers land in its
  `ratings` collection. Round 8 (6-model screen, $0.48): https://claude.ai/artifact/PmLURJ2y3SjUXu6FvRA3hB
  Round 9 (2026-11-27; 4 models × prompt versions, ranked by Dylan, `judge-pairs.mjs score-rankings`):
  https://claude.ai/artifact/PqSzMSmwwPguRKjE2Sugzz. Haiku 5.5 on v3.4 19–3 by model (12–0 on v3.4), Sonnet 5.5
  12–8, Muse 21–21, Luna 10–30; v3.4 beat every v4 version. Judges (v1 on round 8, v2 on round 9) agreed with his
  picks no better than chance (26–47% of decided pairs), so taste is decided by human rankings; judges only check
  facts. Reasoning models need room: Muse (8k cap) and Luna on v4 (12k) returned empty replies, so eval caps are 32k.
- **Evals** `scripts/digest-eval/` imports the worker's prompt and checks. `npm run digest:regress`
  (free) runs the checks over saved eval outputs and fails if a reviewer-picked summary would be
  blocked. Model rounds and the calibrated judge are in the same folder.
  A candidate with `api: "anthropic"` calls the Anthropic Messages API directly (`ANTHROPIC_API_KEY`, normal API,
  cost from its `price`); `round7.json` compares Sonnet 5 on OpenRouter with Sonnet 5.5, Opus 5.5 and Haiku 5.5 on
  Anthropic. Ran 2026-10-11 (judged by Gemini): Sonnet 5.5 12/12, Opus 5.5 12/12 at ~3.7x the cost, Haiku 5.5 11/12,
  Sonnet 5 9/12 (each failure claimed something the bill doesn't say). Sonnet 5.5 often runs past the length guidance (warnings only).
  Latest round `round6.json` (v3.4 before the preamble clause; round 5's bills plus H.R. 10217, a county-list
  heritage area; Luna + Sonnet, 2 runs, $0.27). Judged only with the stricter groups rule above, so the numbers are
  not comparable with earlier rounds: Luna 10/10 on round 5's bills (10/12 with H.R. 10217, where the trial judge
  failed "residents of listed counties"), with no county total and no agency as a group. Sonnet scored 4/12, but its
  drop is confounded with the judge change. It still totaled the counties ("35 Kentucky counties"; the checks block it
  and the retry goes to Luna), and the EPA is gone from H.R. 2140.

## Project structure

- `workers/senate_data_worker/src/pipeline/run-feed.ts` — ingestion orchestrator
- `workers/senate_data_worker/src/sources/` — House/Senate vote + Congress.gov clients
- `workers/senate_data_worker/src/digest/` — plain-language bill summaries (see above)
- `workers/senate_data_worker/src/synthesis/` — title fallbacks, confirmation rewrites, executive links + grounded summaries (`grounded-summary.ts`, `openrouter-chat.ts`, `llm-json.ts`; confirmation vote-context adapter in `confirmation-vote-context.ts`)
- `workers/senate_data_worker/src/storage/feed.ts` — feed read model
- `wrangler.toml` (repo root) — mirrors `workers/senate_data_worker/wrangler.toml` for Cloudflare Workers Builds
- `web/src/routes/Home.tsx` — the launch page, one column at every width: search, votes and summaries, committee schedule. It shows nothing from the `/stats/*` leaderboards, laws, confirmations or executive posts; those routes stay as public API
- `web/src/components/FeedRow.tsx` — collapsed feed row UI
- `web/src/components/BillSummary.tsx` — the only file that knows the summary format: reads the digest fields, and draws the headline, the short lead and the full summary for feed rows and search results
- `web/src/hooks/useFollows.ts` — people (primary sponsor, by bioguide id) and topics (policy areas) a reader follows, in localStorage `follows`. Matched in the browser and never sent to the server: the Following feed loads the whole feed (at most 50 bills) and filters it. `FeedScope.tsx` is the All | Following switch, `FollowPicker.tsx` the sheet
- `web/src/components/FeedRowDetail.tsx` — expanded feed row detail panel. The Share icon calls `shareBill` (`utils/billDeepLink.ts`): system share sheet with `{ title, url }`, else copy the link + `Link copied` toast (`lib/toast.ts`). Old `&quote=` links are stripped on arrival (`useFeedPagination`)
- `workers/senate_data_worker/src/http/og-card-model.ts`, `og-card-html.ts`, `og-image.ts`, `bill-og.ts` — the dynamic share card and `/?bill=` OG rewrite; `shared/og-card.ts` is the card model
- `web/src/utils/feedRowLabels.ts` — topic, event line, procedural detection, teaser helpers
- `web/src/components/ui/` — vendored shadcn/ui primitives (added via `components.json`; add new primitives with `npx shadcn@latest add <name>` from `web/`)
- `.cursor/skills/verify-congress-tracker/` — isolated UI verification helper (ports 5174/8788)

## Key rules

- Prefer commands in this file over guessing root-level npm scripts.
- Prefer existing shadcn/ui primitives in `web/src/components/ui/` over hand-rolled components.
- Inside `AnimatedSheet` panels, use `.sheet-section` / `.sheet-section-title` for section layout (the panel already supplies card chrome); shadcn `Card` is for standalone page surfaces, not nested inside sheets.
- Default to `npm test` for verification.
- Never commit secrets from `.dev.vars`.
- `FEED_MAX_BILLS` and the `DIGEST_*` caps are module constants in `workers/senate_data_worker/src/constants.ts`. `VOTE_LOOKBACK_DAYS` lives in `shared/feed-constants.ts` (worker re-exports; web imports for empty-state copy).
- Always `git fetch origin` before starting work on a fresh session.
- One fix per PR. When several PRs are in flight, use one `git worktree` per branch (recipe: `docs/LOCAL_DEVELOPMENT.md` → "Working several PRs at once").
- After `web/` work, follow the ship checklist above (tests → `qa:web` → thermonuclear review → preview URL). Never publish a preview URL without attempting QA and review first.
- After any UI change, always give the user the latest preview URL in chat so they can view the result in a browser.
