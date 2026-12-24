import { useEffect, useId, useState } from 'react'

import { fetchMembersSearch, fetchPolicyAreas } from '../api/client'
import type { MemberSearchItem } from '../api/types'
import { personLabel, togglePerson, toggleTopic, useFollows, type FollowedPerson } from '../hooks/useFollows'
import { useAsyncData } from '../hooks/useAsyncData'
import { AnimatedSheet } from './AnimatedSheet'
import { Input } from './dfdl/input'
import { FollowButton } from './FollowButton'

const SEARCH_DEBOUNCE_MS = 220
const MAX_RESULTS = 8

function toPerson(member: MemberSearchItem): FollowedPerson {
  const title = member.chamber === 'Senate' ? 'Sen.' : 'Rep.'
  return { id: member.bioguide_id, name: `${title} ${member.name}`, party: member.party, state: member.state }
}

/** Sheet to choose the people and topics to follow. */
export function FollowPicker({ onClose }: { onClose: () => void }) {
  const titleId = useId()
  const inputId = useId()
  const follows = useFollows()
  const [name, setName] = useState('')
  const [found, setFound] = useState<{ q: string; members: MemberSearchItem[] | null } | null>(null)
  const areas = useAsyncData({
    deps: [],
    load: fetchPolicyAreas,
    mapError: () => "Couldn't load the topics. Close this and try again.",
  })

  const q = name.trim()
  useEffect(() => {
    if (q.length < 2) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      fetchMembersSearch({ q, limit: MAX_RESULTS })
        .then((res) => !cancelled && setFound({ q, members: res.items }))
        .catch(() => !cancelled && setFound({ q, members: null }))
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [q])

  const results = q.length >= 2 && found?.q === q ? found : null
  const followedIds = new Set(follows.people.map((person) => person.id))
  const matches = (results?.members ?? []).filter((member) => !followedIds.has(member.bioguide_id)).map(toPerson)
  // A followed topic stays listed, so it can be dropped, even if the data stops using it.
  const topics = [...new Set([...(areas.data?.items ?? []), ...follows.topics])].sort()

  return (
    <AnimatedSheet open selectionKey={0} onClose={onClose} titleId={titleId} closeLabel="Done" footerDismiss>
      <h2 id={titleId} className="sheet-title">
        Follow people and topics
      </h2>
      <p className="sheet-muted">Saved in this browser only. No account needed.</p>

      <section className="sheet-section" aria-label="People">
        <h3 className="sheet-section-title">People</h3>
        <p className="sheet-muted">Shows the bills they sponsor.</p>
        {follows.people.length > 0 ? (
          <div className="follow-options" role="group" aria-label="People you follow">
            {follows.people.map((person) => (
              <FollowButton key={person.id} label={personLabel(person)} following onToggle={() => togglePerson(person)} />
            ))}
          </div>
        ) : null}
        <label className="visually-hidden" htmlFor={inputId}>
          Find a member of Congress
        </label>
        <Input
          variant="box"
          id={inputId}
          type="search"
          className="feed-search-input"
          placeholder="Find a member by name"
          autoComplete="off"
          spellCheck={false}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div role="status">
          {results?.members === null ? <p className="sheet-muted">Couldn&apos;t search right now.</p> : null}
          {results?.members?.length === 0 ? <p className="sheet-muted">No member matches “{q}”.</p> : null}
        </div>
        {matches.length > 0 ? (
          <div className="follow-options" role="group" aria-label="Matching members">
            {matches.map((person) => (
              <FollowButton key={person.id} label={personLabel(person)} following={false} onToggle={() => togglePerson(person)} />
            ))}
          </div>
        ) : null}
      </section>

      <section className="sheet-section" aria-label="Topics">
        <h3 className="sheet-section-title">Topics</h3>
        {areas.error ? <p className="sheet-muted">{areas.error}</p> : null}
        {areas.isLoading && !areas.data ? <p className="sheet-muted">Loading…</p> : null}
        <div className="follow-options">
          {topics.map((topic) => (
            <FollowButton
              key={topic}
              label={topic}
              following={follows.topics.includes(topic)}
              onToggle={() => toggleTopic(topic)}
            />
          ))}
        </div>
      </section>
    </AnimatedSheet>
  )
}
