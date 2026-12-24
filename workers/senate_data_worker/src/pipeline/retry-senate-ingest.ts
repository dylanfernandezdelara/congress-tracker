import type { Env } from "../config";
import { getFeedPipelineSuccess } from "../d1/pipeline-state";
import { canReadLiveSenateVoteMenu } from "../sources/senate-votes";
import { runFeedWithMemberVotes } from "./run-feed-with-member-votes";

/** The last feed run got no live Senate votes: it skipped the chamber, or used the stored copy of the vote menu. */
const missedSenate = (warning: string) => /^Senate (ingest skipped:|vote menu served from D1 cache)/.test(warning);

/**
 * Hourly second chance for the daily feed run when senate.gov could not be read. The one-request menu check comes
 * first, so an outage costs one request an hour and not a full feed run. Returns whether the feed ran again.
 */
export async function retryMissedSenateIngest(env: Env): Promise<boolean> {
  const last = await getFeedPipelineSuccess(env.DB);
  if (!last?.chamber_warnings?.some(missedSenate)) return false;
  if (!(await canReadLiveSenateVoteMenu(env))) return false;
  await runFeedWithMemberVotes(env, { trigger: "scheduled" });
  return true;
}
