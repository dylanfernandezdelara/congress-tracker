import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "./config";
import { resetSchemaFlag } from "./d1/schema";
import { handleFetch } from "./http/router";
import { runFeedWithMemberVotes } from "./pipeline/run-feed-with-member-votes";
import * as senateFetch from "./sources/senate-fetch";
import { sqliteD1 } from "./test/sqlite-d1";

/**
 * The 119th -> 120th changeover, end to end: the real daily pipeline and the real HTTP routes over SQLite, with the
 * clock moved and only the network stubbed. No CONGRESS / SESSION pins, as in production.
 */

type SenateState = "copy_of_119" | "missing" | "blocked" | "voting";
interface World {
  senate120: SenateState;
  /** senate.gov refuses everything. */
  senateDown: boolean;
  /** Congress.gov lists the 120th's votes and members (otherwise its lists are empty, as on 2026-12-24). */
  congress120: boolean;
  /** Congress.gov answers 404 for the 120th instead of empty lists. */
  congress120Missing: boolean;
}

const HOUSE_SEATS = 435;
const STATES = "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ");

const menu = (congress: number, session: number, year: number, votes: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><vote_summary><congress>${congress}</congress><session>${session}</session>` +
  `<congress_year>${year}</congress_year><votes>${votes}</votes></vote_summary>`;
const menuVote = (n: string, date: string, issue: string) =>
  `<vote><vote_number>${n}</vote_number><vote_date>${date}</vote_date><issue>${issue}</issue>` +
  `<question>On Passage of the Bill</question><result>Passed</result>` +
  `<vote_tally><yeas>52</yeas><nays>47</nays></vote_tally><title>T</title></vote>`;
const MENU_119 = menu(119, 2, 2026, menuVote("00300", "17-Dec", "S. 2"));
const MENU_120 = menu(120, 1, 2027, menuVote("00001", "07-Jan", "S. 5"));

/** House seat i in the 119th is H0000i; in the 120th the first 50 are new people. Senators do not change. */
function roster(congress: number) {
  const house = Array.from({ length: HOUSE_SEATS }, (_, i) => ({
    bioguideId: congress === 120 && i < 50 ? `N${String(i).padStart(6, "0")}` : `H${String(i).padStart(6, "0")}`,
    name: `House${i}, Pat`,
    partyName: i < (congress === 120 ? 230 : 215) ? "Democratic" : "Republican",
    state: "Texas",
    district: i + 1,
    terms: { item: [{ chamber: "House of Representatives", startYear: 2025 }] },
  }));
  const senate = Array.from({ length: 100 }, (_, i) => ({
    bioguideId: `S${String(i).padStart(6, "0")}`,
    name: `Senator${i}, Pat`,
    partyName: i < 47 ? "Democratic" : "Republican",
    state: "Ohio",
    terms: { item: [{ chamber: "Senate", startYear: 2021 }] },
  }));
  return [...house, ...senate];
}

const houseVote = (congress: number, session: number, roll: number, date: string, bill: number) => ({
  congress,
  sessionNumber: session,
  rollCallNumber: roll,
  legislationType: "HR",
  legislationNumber: String(bill),
  result: "Passed",
  startDate: `${date}T12:00:00-05:00`,
  voteQuestion: "On Passage",
  votePartyTotal: [
    { yeaTotal: 220, nayTotal: 5 },
    { yeaTotal: 0, nayTotal: 205 },
  ],
});

function respond(url: URL, world: World): Response {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const xml = (body: string, status = 200) => new Response(body, { status });
  const path = url.pathname;

  if (url.hostname.endsWith("senate.gov")) {
    if (world.senateDown) return xml("Access Denied", 403);
    if (path.endsWith("/vote_menu_119_2.xml")) return xml(MENU_119);
    if (path.endsWith("/vote_menu_120_1.xml")) {
      if (world.senate120 === "copy_of_119") return xml(MENU_119);
      if (world.senate120 === "voting") return xml(MENU_120);
      if (world.senate120 === "blocked") return xml("Access Denied", 403);
      return xml("<html><title>U.S. Senate: 404 Error Page</title></html>");
    }
    return xml("not found", 404);
  }

  if (url.hostname === "api.congress.gov") {
    const about120 = /\/120(\/|$)/.test(path);
    if (about120 && world.congress120Missing) return json({ error: "not found" }, 404);
    const vote119 = houseVote(119, 2, 400, "2026-12-17", 7000);
    const vote120 = houseVote(120, 1, 3, "2027-01-06", 30);
    if (path === "/v3/house-vote/119/2") return json({ houseRollCallVotes: [vote119] });
    if (path === "/v3/house-vote/120/1") return json({ houseRollCallVotes: world.congress120 ? [vote120] : [] });
    if (path === "/v3/house-vote/119/2/400") return json({ houseRollCallVote: vote119 });
    if (path === "/v3/house-vote/120/1/3") return json({ houseRollCallVote: vote120 });
    const members = path.match(/^\/v3\/house-vote\/(\d+)\/\d\/\d+\/members$/);
    if (members) {
      return json({
        houseRollCallVoteMemberVotes: {
          results: roster(Number(members[1])).slice(0, HOUSE_SEATS).map((m, i) => ({
            bioguideID: m.bioguideId,
            firstName: "Pat",
            lastName: `House${i}`,
            voteCast: m.partyName === "Republican" || i === 60 ? "Yea" : "Nay",
            voteParty: m.partyName === "Republican" ? "R" : "D",
            voteState: "TX",
          })),
        },
      });
    }
    if (path === "/v3/member/congress/119") return json({ members: roster(119) });
    if (path === "/v3/member/congress/120") return json({ members: world.congress120 ? roster(120) : [] });
    if (/^\/v3\/bill\/\d+(\/[a-z]+)?$/.test(path)) return json({ bills: [] });
    if (/^\/v3\/law\/\d+\/pub$/.test(path)) return json({ bills: [] });
    const bill = path.match(/^\/v3\/bill\/(\d+)\/([a-z]+)\/(\d+)$/);
    if (bill) {
      return json({
        bill: {
          congress: Number(bill[1]),
          type: bill[2]!.toUpperCase(),
          number: bill[3],
          title: `Bill ${bill[2]}${bill[3]} of the ${bill[1]}th`,
          introducedDate: "2026-06-01",
          latestAction: { actionDate: "2026-12-17", text: "Passed." },
          sponsors: [{ bioguideId: "H000060", fullName: "Rep. House60", party: "D", state: "TX" }],
        },
      });
    }
    // Summaries, actions, text and so on: known bill, nothing listed.
    if (/^\/v3\/bill\/\d+\/[a-z]+\/\d+\/[a-z]+$/.test(path)) return json({});
    return json({}, 404);
  }
  return new Response("not found", { status: 404 });
}

let dir: string;
let env: Env;
let world: World;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "changeover-"));
  env = { DB: sqliteD1(join(dir, "t.sqlite")), CONGRESS_API_KEY: "k", ALLOWED_ORIGIN: "*" } as Env;
  world = { senate120: "copy_of_119", senateDown: false, congress120: false, congress120Missing: false };
  resetSchemaFlag();
  vi.useFakeTimers({ toFake: ["Date"] });
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  // Retry back-off without the waiting.
  const realSetTimeout = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (fn: () => void) => realSetTimeout(fn, 0));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
    respond(new URL(input instanceof Request ? input.url : String(input)), world)
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

/** The 10:00 UTC cron on `day`, in a fresh isolate. */
async function dailyRun(day: string) {
  vi.setSystemTime(new Date(`${day}T10:00:00Z`));
  // #269 replaces this per-isolate latch with one per run, and drops the helper.
  (senateFetch as { resetSenatePlainFetchLatchForTests?: () => void }).resetSenatePlainFetchLatchForTests?.();
  const result = await runFeedWithMemberVotes(env, { trigger: "scheduled" });
  // Stand-in for the hourly sweep: an undrained queue is its own /health problem, tested elsewhere.
  await env.DB.prepare("DELETE FROM digest_jobs").run();
  return result;
}

async function get(path: string): Promise<any> {
  const res = await handleFetch(new Request(`https://trackcongress.org${path}`), env);
  const body = (await res.json()) as any;
  return body;
}

const ingestStatus = async () => {
  const health = await get("/health");
  return { congress: health.congress, session: health.session, status: health.data.ingest.status };
};

async function votesByCongress() {
  const { results } = await env.DB.prepare(
    "SELECT congress, chamber, COUNT(*) AS n FROM votes WHERE is_passage = 1 GROUP BY congress, chamber ORDER BY congress, chamber"
  ).all<{ congress: number; chamber: string; n: number }>();
  return results.map((r) => `${r.congress} ${r.chamber} ${r.n}`);
}

async function putInCommittee(bill: { type: string; number: number }) {
  await env.DB.prepare(
    `INSERT INTO bill_committee_events (congress, bill_type, bill_number, system_code, activity_at, activity_raw, chamber, committee_name, activity_key)
     VALUES (119, ?, ?, 'ssga00', '2026-12-18', 'Referred To', 'Senate', 'Homeland Security Committee', 'sent')`
  ).bind(bill.type, bill.number).run();
}

describe("119th to 120th Congress changeover", { timeout: 60_000 }, () => {
  it("flips by the clock, stays up while the 120th is empty, then fills in", async () => {
    // Jan 2: still the 119th.
    await dailyRun("2027-01-02");
    expect(await ingestStatus()).toMatchObject({ congress: "119", session: "2" });
    await putInCommittee({ type: "HR", number: 7000 });
    const committeeLabel = async () =>
      (await get("/feed/latest.json?limit=50")).items.find((i: any) => i.bill.number === 7000).process.current_label;
    expect(await committeeLabel()).toMatch(/waiting for the committee to act/);
    const before = await ingestStatus();
    expect(await votesByCongress()).toEqual(["119 House 1", "119 Senate 1"]);

    // Jan 3: the 10:00 UTC run is before noon in Washington; the numbers change at 17:00 UTC.
    await dailyRun("2027-01-03");
    expect(await ingestStatus()).toMatchObject({ congress: "119" });
    vi.setSystemTime(new Date("2027-01-03T17:00:00Z"));
    expect(await ingestStatus()).toEqual({ congress: "120", session: "1", status: before.status });

    // Jan 4: first run of the 120th. Its lists are empty and its Senate menu is a copy of the 119th's.
    const jan4 = await dailyRun("2027-01-04");
    expect(jan4.chamberWarnings).toEqual([]);
    expect(await ingestStatus()).toEqual({ congress: "120", session: "1", status: before.status });
    expect(await votesByCongress()).toEqual(["119 House 1", "119 Senate 1"]);

    const feed = await get("/feed/latest.json?limit=50");
    expect(feed.items.map((i: any) => `${i.bill.congress} ${i.bill.type} ${i.bill.number}`).sort()).toEqual([
      "119 HR 7000",
      "119 S 2",
    ]);
    expect(await committeeLabel()).toBe("No further action: the 119th Congress has ended");
    expect((await get("/stats/tightness.json")).senate_waiting).toEqual([]);
    const session = await get("/stats/session.json");
    expect(session).toMatchObject({ congress: 120, session: 1 });
    expect(session.house).toMatchObject({ passage_vote_count: 0, latest_passage_vote_date: "2026-12-17" });
    expect(session.composition.house).toMatchObject({ total: 435, majority_party: "R", roster_congress: 119 });
    expect(await get("/stats/defectors.json?chamber=House")).toMatchObject({
      congress: 119,
      session: 2,
      defectors: [{ bioguide_id: "H000060" }],
    });
    expect(await get("/stats/member.json?bioguide=H000060")).toMatchObject({
      congress: 119,
      votes_cast: 1,
      sponsored_bills_total: 2,
    });

    // Jan 10: the 120th has voted and its members are listed.
    world = { ...world, senate120: "voting", congress120: true };
    await dailyRun("2027-01-10");
    expect(await ingestStatus()).toEqual({ congress: "120", session: "1", status: before.status });
    expect(await votesByCongress()).toEqual(["119 House 1", "119 Senate 1", "120 House 1", "120 Senate 1"]);
    const after = await get("/stats/session.json");
    expect(after.house).toMatchObject({ passage_vote_count: 1, latest_passage_vote_date: "2027-01-06" });
    expect(after.composition.house).toMatchObject({ total: 435, majority_party: "D" });
    expect(after.composition.house.roster_congress).toBeUndefined();
    // Old bills stay, and a departed member keeps a profile.
    expect((await get("/feed/latest.json?limit=50")).total).toBe(4);
    expect(await get("/stats/member.json?bioguide=H000010")).toMatchObject({ congress: 119, votes_cast: 1, former: true });
    const found = (await get("/stats/members.json?q=house10&limit=2")).items;
    expect(found.map((m: any) => [m.bioguide_id, m.former ?? false])).toEqual(
      expect.arrayContaining([["H000010", true], ["N000010", false]])
    );
    expect(await get("/stats/member.json?bioguide=H000060")).toMatchObject({ congress: 120, votes_cast: 1 });
  });

  it("does not page while the 120th answers 404", async () => {
    await dailyRun("2027-01-02");
    const before = (await ingestStatus()).status;
    world = { ...world, senate120: "missing", congress120Missing: true };
    const run = await dailyRun("2027-01-04");
    expect(await votesByCongress()).toEqual(["119 House 1", "119 Senate 1"]);
    expect(run.chamberWarnings).toEqual([]);
    expect((await ingestStatus()).status).toBe(before);
  });

  it("still reports a real Senate outage in the first days", async () => {
    await dailyRun("2027-01-02");
    world = { ...world, senateDown: true };
    await dailyRun("2027-01-04");
    expect((await ingestStatus()).status).toBe("degraded");
    // The saved menu is too old to stand in after six days.
    await dailyRun("2027-01-10");
    expect((await ingestStatus()).status).toBe("failed");
  });

  it("is degraded, not failed, when only the new menu is refused before its first vote", async () => {
    await dailyRun("2027-01-02");
    world = { ...world, senate120: "blocked" };
    await dailyRun("2027-01-04");
    expect((await ingestStatus()).status).toBe("degraded");
  });
});
