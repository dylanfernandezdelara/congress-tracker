# Search bills

Search finds any bill the site has a summary of, in the feed or not, by word or bill number. Results replace the feed until the search is cleared; the committee schedule stays below.

## Sub-features

- `search-word` lists bills whose title or summary has the words.
- `search-number` finds a bill by number (`hr 1`, `S. 2`).
- `search-empty` says so when nothing matches.
- `search-clear` brings the feed back.

## How to get to it (user POV)

- Type in `Search bills` at the top of the page and press Enter, or open `/?q=energy`.

## Driving it with verify-congress-tracker

Preconditions:

- Doctor reports a seeded isolated feed.
- Viewport 1280×800; home is `/`.

- **By word.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser goto --path /`, `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser fill --role searchbox --name "Search bills" --value "energy"`, `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser press --key Enter` and `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser wait --role heading --name "House passes a broad energy permitting and production package" --nth 0`. The section heading is `Search results` and the URL has `q=energy`.
- **API agrees.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker api GET '/search/bills.json?q=energy'`.
- **Proof.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser snapshot --aria --path artifacts/verify/search-bills/match.aria.txt` and `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser screenshot --path artifacts/verify/search-bills/match.png`.
- **Clear.** Run `./.cursor/skills/verify-congress-tracker/bin/verify-congress-tracker browser click --role button --name "Clear search" --nth 0`. Heading `Votes and summaries` returns.

## Gotchas

- Results show no votes or status; opening one loads them.
- Opening a bill number that is not stored asks Congress.gov, which the isolated run has no key for.
