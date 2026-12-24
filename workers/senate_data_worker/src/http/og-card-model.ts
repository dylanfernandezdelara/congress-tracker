import {
  assembleOgCardModel,
  buildStatusLine,
  formatCardDate,
  type OgCardModel,
} from "../../../../shared/og-card";
import type { FeedItem } from "../../../../shared/feed-api-types";
import { decidingUntalliedPassage } from "../../../../shared/untallied-passage";

export { buildStatusLine, formatCardDate };

/** The share-card model for one bill: headline, newest passage with party splits, enactment or veto dates. */
export function ogCardModelFromItem(item: FeedItem): OgCardModel {
  const latestVote = item.passage_votes[0] ?? null;
  return assembleOgCardModel({
    bill: item.bill,
    digestHeadline: item.digest?.headline,
    officialTitle: item.bill.title,
    latestVote: latestVote ? { ...latestVote, vote_date: latestVote.date } : null,
    untalliedPassage: decidingUntalliedPassage(item),
    partySplits: latestVote?.party_splits ?? [],
    becameLawDate: item.lifecycle?.became_law_date,
    vetoedDate: item.lifecycle?.vetoed_date,
  });
}
