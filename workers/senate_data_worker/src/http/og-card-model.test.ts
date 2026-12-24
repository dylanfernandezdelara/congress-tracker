import { describe, expect, it } from "vitest";

import type { FeedItem } from "../../../../shared/feed-api-types";
import { buildStatusLine, formatCardDate, ogCardModelFromItem } from "./og-card-model";

const DIGEST = {
  headline: "House passes a permitting package",
  what_it_does: "Speeds permits.",
  key_points: [],
  terms_explained: [],
};

const VOTE = {
  chamber: "House" as const,
  congress: 119,
  session: 2,
  roll_number: 400,
  question: "On Passage",
  result: "Passed",
  yeas: 219,
  nays: 213,
  date: "2026-09-03",
};

const HR1 = { congress: 119, type: "HR", number: 1, title: "One Big Bill Act, and for other purposes" };

function feedItem(overrides: Partial<FeedItem> = {}): FeedItem {
  return {
    bill: HR1,
    policy_area: null,
    digest: DIGEST,
    raw_summary_text: null,
    passage_votes: [],
    latest_passage_date: null,
    latest_activity_date: "",
    lifecycle: null,
    ...overrides,
  };
}

function lifecycle(dates: { became_law_date?: string; vetoed_date?: string }): FeedItem["lifecycle"] {
  return {
    introduced_date: null,
    presented_date: null,
    signed_date: null,
    vetoed_date: null,
    became_law_date: null,
    law_kind: null,
    public_law: null,
    latest_action_date: null,
    latest_action_text: null,
    derived: { status: null, day_of_ten: null, deadline_date: null, becomes_law_on: null },
    ...dates,
  };
}

describe("og card model", () => {
  const STATUS_VOTE = { ...VOTE, vote_date: VOTE.date };

  it("formats card dates and status lines", () => {
    expect(formatCardDate("2026-09-03T00:00:00Z")).toBe("Sep 3, 2026");
    expect(formatCardDate(null)).toBeNull();
    expect(buildStatusLine({ latestVote: STATUS_VOTE, becameLawDate: null, vetoedDate: null })).toBe(
      "Passed House 219–213 · Sep 3, 2026"
    );
    expect(
      buildStatusLine({ latestVote: { ...STATUS_VOTE, result: "Failed" }, becameLawDate: null, vetoedDate: null })
    ).toBe("Failed House 219–213 · Sep 3, 2026");
    expect(buildStatusLine({ latestVote: STATUS_VOTE, becameLawDate: "2026-09-08", vetoedDate: null })).toBe(
      "Became law · Sep 8, 2026"
    );
    expect(buildStatusLine({ latestVote: null, becameLawDate: null, vetoedDate: "2026-09-08" })).toBe(
      "Vetoed · Sep 8, 2026"
    );
    expect(buildStatusLine({ latestVote: null, becameLawDate: null, vetoedDate: null })).toBe(
      "Introduced · In committee"
    );
  });

  it("assembles headline, outcome, tally, and status from the bill", () => {
    expect(ogCardModelFromItem(feedItem({ passage_votes: [VOTE] }))).toEqual({
      bill_label: "H.R. 1",
      docket: "H.R. 1 · 119th Congress",
      headline: "House passes a permitting package",
      outcome: "passed",
      outcome_label: "Passed House",
      outcome_date: null,
      status_line: "Passed House 219–213 · Sep 3, 2026",
      tally: { chamber: "House", yeas: 219, nays: 213, party_splits: [] },
      two_thirds: false,
    });
  });

  it("uses the trimmed title when there is no summary, and says In committee without votes", () => {
    expect(ogCardModelFromItem(feedItem({ digest: null }))).toMatchObject({
      headline: "One Big Bill Act",
      outcome: "no_vote",
      outcome_label: "In committee",
      outcome_date: null,
      tally: null,
      two_thirds: false,
    });
  });

  it("says a bill passed when it passed by voice vote after its last roll call, and draws no counts", () => {
    const voice = { chamber: "Senate" as const, date: "2026-10-01", result: "Passed" as const, how: "voice" as const };
    expect(ogCardModelFromItem(feedItem({ passage_votes: [VOTE], untallied_passages: [voice] }))).toMatchObject({
      outcome: "passed",
      outcome_label: "Passed Senate",
      status_line: "Passed Senate by voice vote · Oct 1, 2026",
      tally: null,
    });
    expect(
      ogCardModelFromItem(feedItem({ passage_votes: [VOTE], untallied_passages: [{ ...voice, date: "2026-08-01" }] }))
    ).toMatchObject({ outcome_label: "Passed House", tally: { yeas: 219 } });
  });

  it("puts enactment ahead of the vote, with its date and no tally", () => {
    const item = feedItem({ passage_votes: [VOTE], lifecycle: lifecycle({ became_law_date: "2025-07-04" }) });
    expect(ogCardModelFromItem(item)).toMatchObject({
      outcome: "law",
      outcome_label: "Became law",
      outcome_date: "Jul 4, 2025",
      tally: null,
    });
  });

  it("shows a veto with its date", () => {
    const item = feedItem({ passage_votes: [VOTE], lifecycle: lifecycle({ vetoed_date: "2026-09-08" }) });
    expect(ogCardModelFromItem(item)).toMatchObject({
      outcome: "vetoed",
      outcome_label: "Vetoed",
      outcome_date: "Sep 8, 2026",
      tally: null,
    });
  });

  it("marks a failed vote, and one that needed two-thirds", () => {
    const suspension = { ...VOTE, question: "On Motion to Suspend the Rules and Pass", result: "Failed", yeas: 212, nays: 206 };
    expect(ogCardModelFromItem(feedItem({ passage_votes: [suspension] }))).toMatchObject({
      outcome: "failed",
      outcome_label: "Failed House",
      two_thirds: true,
      tally: { yeas: 212, nays: 206 },
    });
    const override = { ...VOTE, chamber: "Senate" as const, question: "On Overriding the Veto" };
    expect(ogCardModelFromItem(feedItem({ passage_votes: [override] }))).toMatchObject({
      outcome_label: "Passed Senate",
      two_thirds: true,
    });
  });

  it("treats a constitutional amendment as a two-thirds vote on any question", () => {
    const amendment = {
      congress: 119,
      type: "HJRES",
      number: 1,
      title: "Proposing an amendment to the Constitution of the United States relative to the Supreme Court.",
    };
    expect(ogCardModelFromItem(feedItem({ bill: amendment, passage_votes: [VOTE] }))).toMatchObject({
      two_thirds: true,
      bill_label: "H.J.Res. 1",
    });
    expect(ogCardModelFromItem(feedItem({ passage_votes: [VOTE] }))).toMatchObject({ two_thirds: false });
  });
});
