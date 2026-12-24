import { setFollowingOnly, useFollows } from '../hooks/useFollows'
import { SegmentedControl, SegmentedControlItem } from './dfdl/segmented-control'

/** All bills or only followed ones, at the top of the feed. */
export function FeedScope({ onChoose }: { onChoose: () => void }) {
  const follows = useFollows()
  return (
    <div className="feed-scope">
      <SegmentedControl
        variant="underline"
        aria-label="Bills to show"
        value={follows.only ? 'following' : 'all'}
        onValueChange={(next) => setFollowingOnly(next === 'following')}
      >
        <SegmentedControlItem value="all">All</SegmentedControlItem>
        <SegmentedControlItem value="following">Following</SegmentedControlItem>
      </SegmentedControl>
      <button type="button" className="feed-scope-choose" aria-haspopup="dialog" onClick={onChoose}>
        Choose what to follow
      </button>
    </div>
  )
}
