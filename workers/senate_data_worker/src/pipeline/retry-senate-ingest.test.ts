import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../d1/pipeline-state", () => ({ getFeedPipelineSuccess: vi.fn() }));
vi.mock("../sources/senate-votes", () => ({ canReadLiveSenateVoteMenu: vi.fn() }));
vi.mock("./run-feed-with-member-votes", () => ({ runFeedWithMemberVotes: vi.fn(async () => ({})) }));

import { getFeedPipelineSuccess } from "../d1/pipeline-state";
import { canReadLiveSenateVoteMenu } from "../sources/senate-votes";
import { retryMissedSenateIngest } from "./retry-senate-ingest";
import { runFeedWithMemberVotes } from "./run-feed-with-member-votes";

const env = { DB: {} } as never;
const lastRun = (...chamber_warnings: string[]) =>
  vi.mocked(getFeedPipelineSuccess).mockResolvedValue({ chamber_warnings } as never);

describe("retryMissedSenateIngest", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does nothing after a clean run, or one with only House trouble", async () => {
    lastRun();
    expect(await retryMissedSenateIngest(env)).toBe(false);
    lastRun("House ingest skipped: HTTP 500");
    expect(await retryMissedSenateIngest(env)).toBe(false);
    expect(canReadLiveSenateVoteMenu).not.toHaveBeenCalled();
  });

  it.each(["Senate ingest skipped: HTTP 403", "Senate vote menu served from D1 cache after live fetch failed: HTTP 403"])(
    "after %s, runs the feed again only once senate.gov can be read",
    async (warning) => {
      lastRun(warning);
      vi.mocked(canReadLiveSenateVoteMenu).mockResolvedValueOnce(false);
      expect(await retryMissedSenateIngest(env)).toBe(false);
      expect(runFeedWithMemberVotes).not.toHaveBeenCalled();

      vi.mocked(canReadLiveSenateVoteMenu).mockResolvedValueOnce(true);
      expect(await retryMissedSenateIngest(env)).toBe(true);
      expect(runFeedWithMemberVotes).toHaveBeenCalledWith(env, { trigger: "scheduled" });
    }
  );
});
