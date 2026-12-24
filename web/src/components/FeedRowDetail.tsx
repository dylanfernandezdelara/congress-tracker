import type { ReactNode } from 'react'

import type { FeedItem, FeedPrimarySponsor } from '../api/types'
import { formatShortBillId } from '@congress-tracker/shared/bill-id'
import { shareBill } from '../utils/billDeepLink'
import { congressGovBillUrl } from '../utils/billLabels'
import { buildBillJourney } from '../utils/billJourney'
import { getBillLifecycleStages } from '../utils/billLifecycleStages'
import { isProceduralFeedItem } from '../utils/feedRowLabels'
import { primarySponsorDisplay } from '../utils/sponsorLabels'
import { togglePerson, toggleTopic, useFollows } from '../hooks/useFollows'
import { canOpenMemberProfile } from '../utils/memberProfileOpen'
import { useRollDefectors } from '../hooks/useRollDefectors'
import { BillPipeline } from './BillPipeline'
import { BillSummary } from './BillSummary'
import { BillTextChangesSection } from './BillTextChangesSection'
import { ShareIcon } from './ShareIcon'
import { FollowButton } from './FollowButton'
import { FeedRowExecutiveQuote } from './FeedRowExecutiveQuote'
import { MemberProfileTrigger } from './MemberProfileTrigger'
import { PassageVoteDetails } from './PassageVoteDetails'

type FeedRowDetailProps = {
  item: FeedItem
  /** Override for the share URL; defaults to the timeline deep link. */
  shareUrl?: string
}

function SponsorLine({ sponsor }: { sponsor: FeedPrimarySponsor }) {
  const display = primarySponsorDisplay(sponsor)
  if (!display) return null

  const nameEl: ReactNode = display.name ? (
    <MemberProfileTrigger
      seed={{
        bioguide_id: sponsor.bioguide_id,
        name: display.name,
        party: sponsor.party ?? '',
        state: sponsor.state,
      }}
      className="feed-row-sponsor-name"
    >
      {display.name}
    </MemberProfileTrigger>
  ) : null
  const metaEl = display.meta ? (
    <>
      {nameEl ? ' · ' : null}
      <span className="whitespace-nowrap">{display.meta}</span>
    </>
  ) : null

  return (
    <>
      {nameEl}
      {metaEl}
    </>
  )
}

/** Follow the bill's sponsor or its topic. */
function FollowBill({ item }: { item: FeedItem }) {
  const follows = useFollows()
  const { primary_sponsor: sponsor, policy_area: topic } = item
  const name = primarySponsorDisplay(sponsor)?.name
  const person =
    sponsor && name && canOpenMemberProfile(sponsor.bioguide_id)
      ? { id: sponsor.bioguide_id, name, party: sponsor.party ?? '', state: sponsor.state }
      : null
  if (!person && !topic) return null
  return (
    <div className="follow-options feed-row-follow">
      {person ? (
        <FollowButton
          verbose
          label={person.name}
          following={follows.people.some(({ id }) => id === person.id)}
          onToggle={() => togglePerson(person)}
        />
      ) : null}
      {topic ? (
        <FollowButton verbose label={topic} following={follows.topics.includes(topic)} onToggle={() => toggleTopic(topic)} />
      ) : null}
    </div>
  )
}

function ExecutiveContextSection({ item }: { item: FeedItem }) {
  const signals = item.executive_signals ?? []
  const related = item.related_executive_bills ?? []
  if (signals.length === 0) return null

  return (
    <section className="feed-row-detail-section feed-row-detail-section--executive">
      <h3 className="feed-row-detail-heading">Executive context</h3>
      <ul className="feed-row-executive-list">
        {signals.map((signal, index) => (
          <li key={signal.post_id} className="feed-row-executive-item">
            <FeedRowExecutiveQuote
              signal={signal}
              bill={item.bill}
              billHeadline={item.digest?.headline ?? null}
              relatedBills={index === 0 ? related : []}
            />
          </li>
        ))}
      </ul>
      <p className="feed-row-executive-disclaimer text-ui font-normal text-faint">
        Informal presidential statement — not recorded on Congress.gov.
      </p>
    </section>
  )
}

export function FeedRowDetail({ item, shareUrl }: FeedRowDetailProps) {
  const sourceUrl = congressGovBillUrl(item.bill.congress, item.bill.type, item.bill.number)
  const isProcedural = isProceduralFeedItem(item)
  const { stages, terminalStatus } = getBillLifecycleStages(item)
  const pipelineDetail =
    terminalStatus === 'became_law_unsigned' || terminalStatus === 'pending_signature'
      ? (stages.find((stage) => stage.key === 'outcome')?.detail ?? null)
      : null
  const defectorsByRoll = useRollDefectors(item.passage_votes)
  const sponsorDisplay = primarySponsorDisplay(item.primary_sponsor)
  const untalliedPassages = item.untallied_passages ?? []
  const hasVotes = item.passage_votes.length > 0 || untalliedPassages.length > 0
  const voteHistory = (
    <section className="feed-row-detail-section feed-row-detail-section--votes">
      <h3 className="feed-row-detail-heading">Vote history</h3>
      <PassageVoteDetails
        votes={item.passage_votes}
        defectorsByRoll={defectorsByRoll}
        untalliedPassages={untalliedPassages}
        companionVotes={item.companion_votes ?? []}
      />
    </section>
  )

  return (
    <div className="feed-row-detail">
      <div className="feed-row-detail-topbar">
        <div className="feed-row-detail-byline">
          {sponsorDisplay && item.primary_sponsor ? (
            <p className="feed-row-sponsor">
              <span className="feed-row-sponsor-label">Sponsored by</span>{' '}
              <SponsorLine sponsor={item.primary_sponsor} />
            </p>
          ) : null}
          <p data-feed-policy-area className="feed-row-policy-area">
            {[formatShortBillId(item.bill.type, item.bill.number), !isProcedural ? item.policy_area : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <button
          type="button"
          className="feed-row-share"
          onClick={() => {
            void shareBill(item, shareUrl)
          }}
          aria-label="Share"
          title="Share"
        >
          <ShareIcon />
        </button>
      </div>

      <FollowBill item={item} />

      <BillSummary item={item} textUrl={`${sourceUrl}/text`} />

      {item.text_changes ? <BillTextChangesSection changes={item.text_changes} /> : null}

      {/* The vote and who crossed party lines come before the journey: it's what readers open a passed bill for.
          Without a vote, "No floor vote yet" keeps its old place at the end, which already shows where the bill is. */}
      {hasVotes ? voteHistory : null}

      <BillPipeline
        stages={stages}
        detail={pipelineDetail}
        statusLabel={item.process?.current_label}
        journey={buildBillJourney(item)}
      />

      {isProcedural ? (
        <div className="feed-row-detail-chips">
          <span data-feed-policy-area className="feed-row-policy-area">
            Procedural
          </span>
        </div>
      ) : null}

      <ExecutiveContextSection item={item} />

      {hasVotes ? null : voteHistory}

      <footer className="feed-row-detail-footer">
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="congress-link"
        >
          Read on congress.gov ↗
        </a>
      </footer>
    </div>
  )
}
