# Launch plan

The single list of what ships before trackcongress.org is announced. Every session reads this first, checks production `/health`, and updates the status here when an item lands (strike it through with the PR number). Plan docs elsewhere in `docs/` are background, not the list.

Started 2026-10-17. Rewritten 2026-12-14 after the midterms passed and the list went two months without an update.

## Status (2026-12-23)

**Not ready to announce.** Summaries are stalled (P0-1) and the product items below are not built yet.

- Proposed target: **announce the week of Monday 2027-01-04**, with the opening of the 120th Congress (2027-01-03) as the hook. *Awaiting Dylan's decision (D1).*
- Dylan set the product direction on 2026-12-14 (below). It adds sharing overlays, following, hearings, donations and analytics, so the list was re-cut the same day.
- 2026-12-23: site audit (#247) merged and live; #246 closed; #233 rebased and waiting on the Stripe link. Dylan gave Claude standing permission to merge.
- 2026-12-24: Milestone 2, the simple launch page, is built as four stacked PRs, not merged: search (#278), committee schedule (#279), follow people and topics (#280), and one column without the old panels (the PR on top of #280). It covers the feed half of F2 (following filters the feed; it does not yet show how followed members voted).
- `/health` now reports `placeholder_summary_count` (11 on 2026-12-23).

## How this runs

- **Claude runs the list:** sequencing, rebases, PRs, verification, production checks, and keeping this file true.
- **Dylan decides:** scope, dates, spend, anything that touches accounts or secrets, and merges where `AGENTS.md` requires it.
- Each session starts with: production `/health`, open PRs, this file. Each ends with this file updated.
- Nothing new enters "Must ship" without something leaving it.

## What the site is for (Dylan, 2026-12-14)

The core is **knowing what Congress is doing, and getting it on the first read.** You open the site, see what Congress and the members you care about did, and understand it without a second pass. The test for any explanation: the reader thinks "I really get it this time."

Four things carry that:

1. **Plain English, built from the ground up.** Explain what a thing is before what changed. No jargon left unexplained.
2. **Made to be shared.** Every bill, vote, quote and hearing moment can leave the site as something good-looking enough to post: an image with a transparent background to lay over your own photo or video on Instagram or TikTok (the way Strava exports a run), and a link that previews well. This is the growth plan, so the cards are designed work, not a screenshot.
3. **Exact words, with the source.** First-party material (what a member actually said, how they actually voted) is shown exactly and linked to where it came from. Our writing (summaries) is labelled as ours. A quote is only called exact when it has been checked against the official record or the recording.
4. **The people you follow.** Follow members; the top of the site shows what they did since you last came, including hearings they led or sat in.

Then **hearings**: what was said in committee, transcribed, summarized, and watchable by the moment. Example: tech and AI leaders testifying.

Mobile is where most people will open a shared link, so it is the default surface, not a port.

## Decisions waiting on Dylan

| # | Decision | Recommendation |
|---|---|---|
| D1 | Launch date and hook | Week of 2027-01-04, new Congress as the hook. Hearings ship as one worked example, not full coverage (see H1). |
| D2 | Summaries account | Add OpenRouter credits (P0-1); the account ran out around 2026-12-13. Consider auto top-up. |
| D3 | Stripe | Done: donations go to DFDL Studio. Open: monthly option, yes or no. |
| D8 | Rewrite model | Move rewrites to Haiku 5.5 ($2). |
| D4 | Analytics | PostHog (events, funnels, feature flags, A/B tests in one). Create the project and send the project key; it is a public key. Run it without cookies so the site needs no consent banner. Turbopuffer is a search database, not analytics. |
| D5 | Old-bill coverage | Whole-Congress summary backfill (~$20). Decide after S1 lands. |
| D6 | Stale PRs | Done: #246 closed, #248 parked, #233 revived as $1. #244 and #245 still open. |
| D7 | Which hearing first | Name the AI-leaders hearing you have in mind (committee and rough date) for H1. |

## P0: production is broken

Nothing else matters until these are green. `/health` must report `ok` for seven days running before the announcement.

- [ ] **P0-1 Summaries are stalled.** Nothing written since 2026-12-15; 1,018 jobs queued on 2026-12-23. Read from `digest_jobs` in production that day, two causes:
  - **OpenRouter is out of credits** ("requested up to 8000 tokens, but can only afford 1585"). Sonnet rewrites stopped after 2026-12-12, the cheaper new-bill model after 2026-12-15. Fix: Dylan adds credits. 109 jobs carry this error and 710 have never been tried.
  - **115 rewrites parked with "claude-sonnet-5-5 is not a valid model ID"**, dated 2026-12-18 to 12-22. The worker sends `anthropic/claude-sonnet-5.5`, which OpenRouter still lists and which wrote 20 summaries a day until 2026-12-12, so the cause is not yet known. Re-test with one bill once credits exist; parked jobs need un-parking afterwards (a production write).
  - Before launch: an alert when the summary queue stalls, and a low-credit warning. `/health` showed this for eight days and nobody was told.
- [ ] **P0-2 Senate votes come from a stale cache.** senate.gov returns 403 to the Worker and the Browser Rendering fallback is failing too. Cache was 65 hours old on 2026-12-14 and expires at 168. Short term: `npm run refresh:senate-menu`. Before launch: a fetch path that does not need a person. Owner: Claude.
- [ ] **P0-3 Congress rollover.** `CONGRESS = "119"` and `SESSION = "2"` are fixed in `wrangler.toml`; the 120th Congress starts 2027-01-03. The site has never been through a rollover. First pass (2026-12-18):
  - **Safe:** stored rows and share links carry their own Congress (`/?bill=119-hr-1`), nothing in `web/` hardcodes 119, and the feed is selected by date, so 119th items stay in the feed until they age out.
  - **Breaks on the switch:** the one config pair drives about 30 ingest files and 80 queries. Everything scoped to "this Congress and session" goes empty at once: member profiles and their stats, session stats, closest votes, cross-party voters, chamber composition, recent laws.
  - **Stops updating:** 119th bills are no longer refreshed after the switch, but the President can still sign them into January.
  - **Roster:** members who left stay in the table and new members arrive; profiles for departed members need a decision.
  - **Next:** decide between a short overlap (keep refreshing the 119th for two weeks while ingesting the 120th) and a hard switch with "last Congress" fallbacks on the empty panels. Owner: Claude.
## Must ship

### Merge what is already written

- [x] ~~**M1 Site audit (#247).**~~ Merged and live 2026-12-23: one status line per feed row, the party-line fix with per-party counts, mobile order, bill detail fixes, summary feedback removed. `npm test` and `qa:web` (8 of 8) passed; the review pass and `qa:sheets` were not run.

### Sharing (the growth plan)

- [ ] **S1 Bill links work for any bill,** not just the 45-day feed. Load the bill by id when it is not in the feed. After rollover this covers every 119th Congress bill. Built 2026-12-24 (`GET /feed/bill.json`); tick once merged and checked in production.
- [ ] **S2 Share cards with a transparent background.** From a bill or a vote: "Share" → pick a card → a PNG at story size (1080×1920) and square, transparent or on the site's paper color, with the site name and short link on it. On phones it goes through the system share sheet (Instagram, TikTok, Messages); on desktop it downloads. First cards: the bill in one sentence, the vote result with the party split, how one member voted. Built on the existing card renderer (`og-card`). Four directions for a vote card and two for a quote card are on the "Track Congress share cards" canvas (2026-12-18) for Dylan to choose from.
- [ ] **S3 Exact-quote cards.** Same export for a quote, with the speaker, date and source on the card and a link to the moment. Sources at launch: the H1 hearing and the statements the site already ingests. Rule: no quote card from an unchecked machine transcript.
- [ ] **S4 Shared link check on real apps:** iMessage, WhatsApp, X, Slack, and an Instagram and TikTok story using an S2 card. Owner: Dylan (needs real devices); Claude prepares the links.

### Follow

- [ ] **F1 Member profile has its own URL** (`/?member=<bioguide>`).
- [ ] **F2 Follow members.** A follow button on every member; the list is kept in the browser (no accounts). The top of the home page shows what the people you follow did since your last visit: votes, bills sponsored, and hearings once they exist.
- [ ] **F3 Find your members.** Pick a state (pre-filled from `request.cf.regionCode`, no prompt) → its senators and House members, with "follow all". This is how a new visitor gets a following list in one tap.

### Plain English

- [ ] **E1 Show `terms_explained`** under "What it does". The writer already produces it.
- [ ] **E2 "Get it on the first read" check.** Read the 20 bills at the top of the feed as a newcomer; anything that needs a second pass goes back through the writer. The judged evals (round 9) are the regression check.

### Hearings

- [ ] **H1 One hearing, done end to end** (D7): the page has a plain-English overview, the main moments each with an exact quote and a "watch this moment" link that starts the official video at that time, and the full transcript to read. Video is embedded from the committee's own stream (committee video is government work); C-SPAN's recordings are theirs, so those are linked, not clipped or re-hosted. Transcript from the stream's captions or a transcription model, with speakers labelled and quotes checked against the audio before they are shown as exact. This proves the format; the pipeline that does it for every hearing is after launch.

### Money and measurement

- [x] ~~**$1 Donations.**~~ Live 2026-12-23 (#233): the footer line links to a one-time, pay-what-you-want Stripe Payment Link on the DFDL Studio account ($5 suggested, $1 minimum, no tax collection). Still open: a more visible "Buy me a coffee" button, and a monthly option if Dylan wants one.
- [ ] **$2 Summary spend (Dylan, 2026-12-23: be token efficient).** The site's only running cost is summaries, and the account ran dry without warning.
  - Report spend per day and cost per summary by model, from `digest_spend:*` in `pipeline_state` and the stored `generator` data.
  - Clear the backlog (1,018 queued on 2026-12-23) inside the $2 daily cap rather than raising it; batch lane first, since it is half price.
  - Decision for Dylan: move rewrites from Sonnet 5.5 ($2 in, $10 out per million tokens) to Haiku 5.5 ($0.10, $0.50). Haiku ranked first in his round 9 rankings (19–3) at about a twentieth of the price.
  - Skip work that changes nothing: confirm unchanged bills cost no call, and stop retrying jobs that fail on account errors.
  - Alert on low credits and on a stalled queue (also in P0-1).
- [ ] **A1 Analytics.** PostHog on the web app (D4): page views, bill opened, member opened, follow, share started, share completed by card type, donate clicked. Feature flags come with it for later A/B tests.

### Mobile and basics

- [ ] **B1 No hover-only information.** The `title=` tooltips are unreachable on touch.
- [ ] **B2 Real-phone pass** at 320 and 390px: open a shared link → read the bill → follow the sponsor → share a card.
- [ ] **B3 Search basics.** Meta description on the home page; `/sitemap.xml` currently returns the app page.

### Tooling

- [ ] **T1 Nothing blocks the work.** Wrangler on this machine is signed in with full scopes and production secrets are listable, so Cloudflare itself is not the block. Still to confirm: preview deploys from a branch, live log tailing, AI Gateway logs, and read-only queries against production D1 (blocked on 2026-12-14 by Claude Code's own permission check, not by Cloudflare).

## Cut (after launch)

- **Hearings for every committee, automatically** (ingest the schedule, transcribe, summarize, cut moments). H1 proves the format first.
- **Hearing alerts for followed members and topics** ("Congress invited AI leaders to testify"). Needs the hearing schedule ingest above.
- **Accounts, email or push for follows.** Following stays in the browser at launch.
- **Profile shows all sponsored bills.** Was must-ship; F2 covers the recent ones.
- **Member OG card.** S2 cards cover sharing a member's vote.
- **Astryx filter panel and React 19 (#248).**
- **2026 midterms guide (#246).** Election day was 2026-11-03. Remove `shared/elections-2026/` in a cleanup PR.
- Zip/address → district lookup.
- Full vote history per member; attendance; procedural and amendment votes.
- Discussion or reactions on bills.
- Prompt v3.5 (`SUMMARIES_NEXT_STEPS.md`). Executive signals (`EXECUTIVE_SIGNALS_PLAN.md`). Disclosures with real data.

## Sequence

| Week | Work |
|---|---|
| Dec 14–20 | P0-1, P0-2. Merge M1. P0-3 investigation. T1. A1 and $1 as soon as the key and link exist. S2 design directions for Dylan. |
| Dec 21–27 | S1, F1, F2, E1. S2 build. H1 transcript and draft page. |
| Dec 28–Jan 3 | F3, S3, H1 finished, B1, B3, E2. Rollover switch on Jan 3 (P0-3). |
| Jan 4–10 | S4, B2 on real phones. Seven green days on `/health`. Announce. |

## Risks

- **The list is full.** Three weeks, over the holidays, with production currently broken. If the date has to hold, the order to drop things is: H1, S3, F3. If scope has to hold, the date moves to the week of Jan 18. Decide on Dec 27.
- **Rollover lands in launch week.** If P0-3 turns up real work, the date moves; decide by Dec 20.
- **A wrong "exact" quote is the worst thing the site can publish.** Machine transcripts mishear words and mislabel speakers. Hence the checking rule in S3 and H1.
- **Share cards need taste.** If the cards are not something people want on their story, the growth plan does not work. Budget real design time; do not ship the first draft.
- **Summaries depend on one account.** Add an alert, not just a `/health` field, before the announcement.
- **Senate.gov blocking** has been open since 2026-06-29 and is still handled by hand.
