import { useSyncExternalStore } from 'react'

import { partyShortLabel } from '@congress-tracker/shared/party'

import type { FeedItem } from '../api/types'

export type FollowedPerson = { id: string; name: string; party: string; state: string }

/**
 * People and topics the reader follows. Kept in this browser (localStorage, like the theme) and matched here:
 * the list is never sent anywhere.
 */
export type Follows = {
  /** Members of Congress, by bioguide id. */
  people: FollowedPerson[]
  /** Policy areas, spelled as the data spells them. */
  topics: string[]
  /** The feed shows only followed bills. */
  only: boolean
}

const KEY = 'follows'
const NONE: Follows = { people: [], topics: [], only: false }

let raw: string | null = null
let current: Follows = NONE
const listeners = new Set<() => void>()

function parse(value: string | null): Follows {
  if (!value) return NONE
  try {
    const stored = JSON.parse(value) as Partial<Follows> | null
    return {
      people: (Array.isArray(stored?.people) ? stored.people : []).filter(
        (person) => [person?.id, person?.name, person?.party, person?.state].every((field) => typeof field === 'string'),
      ),
      topics: (Array.isArray(stored?.topics) ? stored.topics : []).filter((topic) => typeof topic === 'string'),
      only: stored?.only === true,
    }
  } catch {
    return NONE
  }
}

/** The same object until the stored text changes, as useSyncExternalStore needs. */
function read(): Follows {
  let next = raw
  try {
    next = localStorage.getItem(KEY)
  } catch {
    // Storage is blocked: choices last until the page closes.
  }
  if (next !== raw) {
    raw = next
    current = parse(next)
  }
  return current
}

function write(next: Follows) {
  raw = JSON.stringify(next)
  current = next
  try {
    localStorage.setItem(KEY, raw)
  } catch {
    // As above.
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export function togglePerson(person: FollowedPerson) {
  const { people, ...rest } = read()
  const kept = people.filter((other) => other.id !== person.id)
  write({ ...rest, people: kept.length < people.length ? kept : [...people, person] })
}

export function toggleTopic(topic: string) {
  const { topics, ...rest } = read()
  write({ ...rest, topics: topics.includes(topic) ? topics.filter((other) => other !== topic) : [...topics, topic] })
}

export function setFollowingOnly(only: boolean) {
  write({ ...read(), only })
}

export function useFollows(): Follows {
  return useSyncExternalStore(subscribe, read)
}

/** "Rep. Mark Takano (D-CA)" */
export function personLabel({ name, party, state }: FollowedPerson): string {
  const seat = [party && partyShortLabel(party), state].filter(Boolean).join('-')
  return seat ? `${name} (${seat})` : name
}

/** A followed person sponsors the bill, or it is in a followed topic. */
export function isFollowed(item: Pick<FeedItem, 'policy_area' | 'primary_sponsor'>, follows: Follows): boolean {
  return (
    (item.policy_area != null && follows.topics.includes(item.policy_area)) ||
    follows.people.some((person) => person.id === item.primary_sponsor?.bioguide_id)
  )
}
