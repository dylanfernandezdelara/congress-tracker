# Follow people and topics

A reader follows members of Congress and policy topics, and switches the feed from `All` to `Following`. Follows are kept in this browser only.

## Sub-features

- `follow-pick` follows a topic or a member in the picker.
- `follow-filter` shows only followed bills under `Following`.
- `follow-empty` says what to do when nothing is followed or nothing matches.

## How to get to it (user POV)

- Choose `Choose what to follow` beside the `All` / `Following` switch.
- Choose `Follow …` in an expanded bill.

## Driving it with verify-congress-tracker

Preconditions:

- Doctor reports a seeded isolated feed.
- Viewport 1280×800; home is `/`.

- **Pick a topic.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser goto --path /`, `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser click --role button --name "Choose what to follow"`, `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser click --role button --name "Follow Energy" --exact` and `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser click --role button --name "Done"`.
- **Filter.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser click --role radio --name "Following"` and `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser wait --role heading --name "House passes a broad energy permitting and production package"`. The public-lands headline is gone and the count reads `1 bill you follow`.
- **Restore.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser click --role radio --name "All"`. Every sample bill returns.
- **Proof.** After Filter, run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser snapshot --aria --path artifacts/verify/follow/following.aria.txt` and `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser screenshot --path artifacts/verify/follow/following.png`.

## Gotchas

- Follows live in localStorage (`follows`) and are never sent to the server, so no request proves them.
- Following a person shows bills they sponsored, not how they voted.
