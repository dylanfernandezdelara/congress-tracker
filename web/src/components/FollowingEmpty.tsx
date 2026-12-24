import { useSearchParams } from 'react-router-dom'

import { VOTE_LOOKBACK_DAYS } from '@congress-tracker/shared/feed-constants'

import { personLabel, type Follows } from '../hooks/useFollows'
import { MemberProfileTrigger } from './MemberProfileTrigger'

/** The Following feed with nothing in it: why, and where the followed people and topics can still be read. */
export function FollowingEmpty({ follows, onChoose }: { follows: Follows; onChoose: () => void }) {
  const [, setParams] = useSearchParams()
  if (follows.people.length + follows.topics.length === 0) {
    return (
      <div className="home-feed-empty">
        <p className="text-ui font-normal text-faint">
          Follow a member of Congress or a topic, and this shows only their bills. Saved in this browser, no account.
        </p>
        <button type="button" className="ghost-button" onClick={onChoose}>
          Choose people and topics
        </button>
      </div>
    )
  }
  return (
    <div className="home-feed-empty">
      <p className="text-ui font-normal text-faint">
        Nothing in the last {VOTE_LOOKBACK_DAYS} days from the people and topics you follow. Look further back:
      </p>
      <div className="follow-options">
        {follows.topics.map((topic) => (
          <button key={topic} type="button" className="follow-link" onClick={() => setParams({ q: topic })}>
            Search {topic}
          </button>
        ))}
        {follows.people.map((person) => (
          <MemberProfileTrigger
            key={person.id}
            seed={{ bioguide_id: person.id, name: person.name, party: person.party, state: person.state }}
            className="follow-link"
          >
            {personLabel(person)}
          </MemberProfileTrigger>
        ))}
      </div>
    </div>
  )
}
