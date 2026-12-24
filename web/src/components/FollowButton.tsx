type FollowButtonProps = {
  /** What is followed: a topic or a person's name. */
  label: string
  following: boolean
  onToggle: () => void
  /** Say "Follow" in the button too, where nothing around it does. */
  verbose?: boolean
}

/** Follow or unfollow one person or topic. */
export function FollowButton({ label, following, onToggle, verbose = false }: FollowButtonProps) {
  return (
    <button type="button" className="follow-button" aria-pressed={following} aria-label={`Follow ${label}`} onClick={onToggle}>
      <span aria-hidden="true">{following ? '✓' : '+'}</span>
      <span>{verbose ? `${following ? 'Following' : 'Follow'} ${label}` : label}</span>
    </button>
  )
}
