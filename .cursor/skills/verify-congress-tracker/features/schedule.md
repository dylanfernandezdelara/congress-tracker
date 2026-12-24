# Committee schedule

Below the feed, the page lists committee hearings and meetings from Congress.gov: today, upcoming, and the last 45 days. A bill Congress.gov lists on a meeting opens its summary when the site has one.

## Sub-features

- `schedule-parts` shows `Today, …`, `Upcoming` and `Past 45 days`.
- `schedule-bill` opens the meeting's bill in the feed from its headline.

## How to get to it (user POV)

- Choose `Schedule` in the header, or scroll below the feed.

## Driving it with verify-congress-tracker

Preconditions:

- Doctor reports a seeded isolated feed.
- Viewport 1280×800; home is `/`.

- **Jump there.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser goto --path /`, `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser click --role link --name "Schedule"` and `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser wait --role region --name "Committee schedule"`. The three sample meetings are listed.
- **API agrees.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker api GET '/schedule/meetings.json'`. `upcoming` and `past` hold the same meetings.
- **Proof.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser snapshot --aria --path artifacts/verify/schedule/schedule.aria.txt` and `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser screenshot --path artifacts/verify/schedule/schedule.png`.

## Gotchas

- Days are Washington days, so "today" can differ from the machine's date.
- The section stays below search results too, so the header link always works.
