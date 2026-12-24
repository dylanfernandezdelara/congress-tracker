import type { FeedItem, FeedUntalliedPassage } from './feed-api-types'

/** The newest passage without a count, when no recorded vote came after it: then it is what last happened. */
export function decidingUntalliedPassage(
  item: Pick<FeedItem, 'passage_votes' | 'untallied_passages'>,
): FeedUntalliedPassage | null {
  const newest = (item.untallied_passages ?? []).reduce<FeedUntalliedPassage | null>(
    (latest, passage) => (!latest || passage.date > latest.date ? passage : latest),
    null,
  )
  if (!newest) return null
  return item.passage_votes.some((vote) => vote.date >= newest.date) ? null : newest
}

/** `by voice vote`, `by unanimous consent`, or null when the method is not known. */
export function untalliedMethod(passage: Pick<FeedUntalliedPassage, 'how'>): string | null {
  if (passage.how === 'voice') return 'by voice vote'
  if (passage.how === 'unanimous_consent') return 'by unanimous consent'
  return null
}
