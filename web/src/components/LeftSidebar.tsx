import { bioguidePhotoUrl } from '@congress-tracker/shared/member-photo'
import { crossVoteLabel } from '@congress-tracker/shared/cross-vote-label'

import type {
  DefectorEntry,
  DefectorsResponse,
  PortfolioEntry,
  PortfolioMovers,
  SessionStatsResponse,
} from '../api/types'
import type { UseAsyncDataResult } from '../hooks/useAsyncData'
import type { ChamberPair } from '../hooks/useStatsData'
import { formatShortBillId } from '@congress-tracker/shared/bill-id'

import type { MemberProfileSeed } from './MemberProfile'
import { MemberProfileTrigger } from './MemberProfileTrigger'

type LeftSidebarProps = {
  session: UseAsyncDataResult<SessionStatsResponse>
  defectors: UseAsyncDataResult<ChamberPair<DefectorsResponse | null>>
  portfolios: UseAsyncDataResult<ChamberPair<PortfolioMovers>>
  onRetry?: () => void
}

type MemberSpotlight = {
  bioguide_id: string
  name: string
  party: string
  state: string
  hook: string
  tone?: 'neutral' | 'gain' | 'loss'
  cross_vote_count: number
}

const MAX_SPOTLIGHTS = 3

function formatPartyState(party: string | null, state: string | null): string {
  if (party && state) return `${party}-${state}`
  return party ?? state ?? ''
}

function defectorHook(entry: DefectorEntry, when: string): string {
  const times = entry.cross_vote_count === 1 ? 'once' : `${entry.cross_vote_count} times`
  const lead = `Voted against their party ${times} ${when}`
  if (entry.recent_example) {
    const bill = formatShortBillId(entry.recent_example.bill_type, entry.recent_example.bill_number)
    return entry.cross_vote_count > 1 ? `${lead} · latest on ${bill}` : `${lead}, on ${bill}`
  }
  return lead
}

function portfolioHook(entry: PortfolioEntry, direction: 'gain' | 'loss'): string {
  const pct = Math.abs(entry.session_return_pct).toFixed(1)
  if (direction === 'gain') {
    return `Disclosed holdings est. up ${pct}% this session`
  }
  return `Disclosed holdings est. down ${pct}% this session`
}

/** `current` is the session the site is in; early in a new one the list may still be the previous session's. */
function buildSpotlights(
  source: DefectorsResponse | null | undefined,
  portfolios: PortfolioMovers | undefined,
  current: SessionStatsResponse | null,
): MemberSpotlight[] {
  const seen = new Set<string>()
  const spotlights: MemberSpotlight[] = []

  const isPrevious =
    source != null &&
    current != null &&
    (source.congress !== current.congress || source.session !== current.session)
  const when = isPrevious ? 'last session' : 'this session'

  for (const defector of source?.defectors ?? []) {
    if (spotlights.length >= MAX_SPOTLIGHTS) break
    seen.add(defector.bioguide_id)
    spotlights.push({
      bioguide_id: defector.bioguide_id,
      name: defector.name,
      party: defector.party,
      state: defector.state,
      hook: defectorHook(defector, when),
      tone: 'neutral',
      cross_vote_count: defector.cross_vote_count,
    })
  }

  const portfolioPeople: Array<{ entry: PortfolioEntry; direction: 'gain' | 'loss' }> = [
    ...(portfolios?.gainers ?? []).map((entry) => ({ entry, direction: 'gain' as const })),
    ...(portfolios?.losers ?? []).map((entry) => ({ entry, direction: 'loss' as const })),
  ]

  for (const { entry, direction } of portfolioPeople) {
    if (spotlights.length >= MAX_SPOTLIGHTS) break
    if (seen.has(entry.bioguide_id)) continue
    seen.add(entry.bioguide_id)
    spotlights.push({
      bioguide_id: entry.bioguide_id,
      name: entry.name,
      party: entry.party ?? '',
      state: entry.state ?? '',
      hook: portfolioHook(entry, direction),
      tone: direction === 'gain' ? 'gain' : 'loss',
      cross_vote_count: 0,
    })
  }

  return spotlights
}

function spotlightToSeed(member: MemberSpotlight): MemberProfileSeed {
  return {
    bioguide_id: member.bioguide_id,
    name: member.name,
    party: member.party,
    state: member.state,
    photo_url: bioguidePhotoUrl(member.bioguide_id) ?? '',
    cross_vote_count: member.cross_vote_count,
    cross_vote_label: crossVoteLabel(member.cross_vote_count),
  }
}

function MemberSpotlightCard({ member }: { member: MemberSpotlight }) {
  const meta = formatPartyState(member.party || null, member.state || null)

  return (
    <article className="member-spotlight">
      <div className="member-spotlight-header">
        <MemberProfileTrigger seed={spotlightToSeed(member)} className="member-spotlight-name">
          {member.name}
        </MemberProfileTrigger>
        {meta ? <span className="member-spotlight-party">{meta}</span> : null}
      </div>
      <p
        className={
          member.tone === 'gain'
            ? 'member-spotlight-hook text-pass'
            : member.tone === 'loss'
              ? 'member-spotlight-hook text-fail'
              : 'member-spotlight-hook'
        }
      >
        {member.hook}
      </p>
    </article>
  )
}

function ChamberSection({
  title,
  session,
  defectors,
  portfolios,
  defectorsLoading,
  portfoliosLoading,
  defectorsError,
  portfoliosError,
}: {
  title: 'House' | 'Senate'
  session: SessionStatsResponse | null
  defectors: DefectorsResponse | null | undefined
  portfolios: PortfolioMovers | undefined
  defectorsLoading: boolean
  portfoliosLoading: boolean
  defectorsError: string | null
  portfoliosError: string | null
}) {
  const spotlights = buildSpotlights(
    defectorsError ? null : defectors,
    portfoliosError ? undefined : portfolios,
    session,
  )
  const loading = defectorsLoading || portfoliosLoading

  return (
    <section className="sidebar-chamber">
      <h2 className="sidebar-kicker">{title}</h2>

      {loading && spotlights.length === 0 ? (
        <p className="member-spotlight-empty">Loading members…</p>
      ) : null}
      {defectorsError ? (
        <p className="member-spotlight-empty text-fail">{defectorsError}</p>
      ) : null}
      {portfoliosError ? (
        <p className="member-spotlight-empty text-fail">{portfoliosError}</p>
      ) : null}
      {!loading && spotlights.length === 0 && !defectorsError && !portfoliosError ? (
        <p className="member-spotlight-empty">
          No member highlights yet. Check back after the next data refresh.
        </p>
      ) : null}
      {spotlights.length > 0 ? (
        <div className="member-spotlight-list">
          {spotlights.map((member) => (
            <MemberSpotlightCard key={member.bioguide_id} member={member} />
          ))}
        </div>
      ) : null}
    </section>
  )
}

export function LeftSidebar({ session, defectors, portfolios, onRetry }: LeftSidebarProps) {
  const coverage =
    session.data && session.data.house.date_range.last
      ? `${session.data.congress}th Congress, ${session.data.session}${ordinal(session.data.session)} session`
      : null

  // The disclosure caveat belongs to portfolio spotlights; with only party-vote spotlights it explains nothing.
  const showsPortfolio = (['house', 'senate'] as const).some((chamber) =>
    buildSpotlights(defectors.data?.[chamber], portfolios.data?.[chamber], session.data).some(
      (member) => member.tone !== 'neutral',
    ),
  )
  const disclaimer = showsPortfolio
    ? (portfolios.data?.house.disclaimer ?? portfolios.data?.senate.disclaimer)
    : null
  const hasMemberDataError = Boolean(
    defectors.error ||
      portfolios.error ||
      defectors.data?.houseError ||
      defectors.data?.senateError ||
      portfolios.data?.houseError ||
      portfolios.data?.senateError,
  )

  return (
    <div className="sidebar-panel space-y-5">
      {coverage && !session.isLoading ? (
        <p className="sidebar-coverage">{coverage}</p>
      ) : null}
      {session.error && onRetry ? (
        <button type="button" className="ghost-button text-xs" onClick={onRetry}>
          Retry sidebar
        </button>
      ) : null}
      {!session.error && hasMemberDataError && onRetry ? (
        <button type="button" className="ghost-button text-xs" onClick={onRetry}>
          Retry member data
        </button>
      ) : null}
      <ChamberSection
        title="House"
        session={session.data}
        defectors={defectors.data?.house}
        portfolios={portfolios.data?.house}
        defectorsLoading={defectors.isLoading}
        portfoliosLoading={portfolios.isLoading}
        defectorsError={defectors.error ?? defectors.data?.houseError ?? null}
        portfoliosError={portfolios.error ?? portfolios.data?.houseError ?? null}
      />
      <div className="border-t border-border" />
      <ChamberSection
        title="Senate"
        session={session.data}
        defectors={defectors.data?.senate}
        portfolios={portfolios.data?.senate}
        defectorsLoading={defectors.isLoading}
        portfoliosLoading={portfolios.isLoading}
        defectorsError={defectors.error ?? defectors.data?.senateError ?? null}
        portfoliosError={portfolios.error ?? portfolios.data?.senateError ?? null}
      />
      {disclaimer ? <p className="sidebar-disclaimer">{disclaimer}</p> : null}
    </div>
  )
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return s[(v - 20) % 10] ?? s[v] ?? s[0]
}
