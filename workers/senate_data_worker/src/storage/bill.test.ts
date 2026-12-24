import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { Env } from "../config";
import { upsertDigest } from "../d1/digests";
import { upsertLifecycle } from "../d1/lifecycle";
import { ensureSchema, resetSchemaFlag } from "../d1/schema";
import { createMockEnv } from "../http/test-fixtures";
import { sqliteD1 } from "../test/sqlite-d1";
import type { BillRef } from "../types";
import { lookupBill } from "./bill";

const NOW = new Date("2027-02-01T12:00:00.000Z");
const dir = mkdtempSync(path.join(tmpdir(), "bill-lookup-"));
const db = sqliteD1(path.join(dir, "db.sqlite"));
const env = createMockEnv({ DB: db }) as unknown as Env;

type LiveBill = { detail: object; actions?: object[]; summaries?: object[]; committees?: object[] };

/** Congress.gov with exactly these bills (`119/hr/3000`); anything else is its 404. Nothing else may be called. */
function stubCongress(bills: Record<string, LiveBill>, remaining = "19000") {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.hostname !== "api.congress.gov") throw new Error(`unexpected request to ${url.hostname}`);
    const [, key, list] = url.pathname.match(/^\/v3\/bill\/(\d+\/[a-z]+\/\d+)(?:\/(\w+))?$/) ?? [];
    const bill = bills[key!];
    if (!bill) return new Response("{}", { status: 404 });
    const body = list ? { [list]: bill[list as "actions"] ?? [] } : { bill: bill.detail };
    return Response.json(body, { headers: { "x-ratelimit-remaining": remaining } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function memoryCache() {
  const store = new Map<string, Response>();
  return {
    store,
    match: async (key: Request) => store.get(key.url)?.clone(),
    put: async (key: Request, value: Response) => void store.set(key.url, value),
  };
}

const lookup = (ref: BillRef, extra: Partial<Parameters<typeof lookupBill>[2]> = {}) =>
  lookupBill(env, ref, { origin: "https://trackcongress.org", liveTimeoutMs: 1000, now: NOW, ...extra });

async function counts() {
  const out: Record<string, number> = {};
  for (const table of ["bill_digests", "bill_lifecycle", "bill_sponsors", "votes", "digest_jobs"]) {
    out[table] = (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
  }
  return out;
}

const HR3000: LiveBill = {
  detail: {
    title: "Caring for Seniors Act",
    introducedDate: "2025-04-24",
    policyArea: { name: "Health" },
    sponsors: [{ bioguideId: "F000466", fullName: "Rep. Fitzpatrick, Brian K. [R-PA-1]", party: "R", state: "PA" }],
  },
  actions: [{ actionDate: "2025-04-24", type: "IntroReferral", text: "Introduced in House" }],
};

const digest = { headline: "Stored headline", what_it_does: "Stored summary.", key_points: [], terms_explained: [] };
const noDates = {
  presentedDate: null, signedDate: null, vetoedDate: null, becameLawDate: null, lawKind: null, publicLaw: null,
  latestActionDate: null, latestActionText: null,
};

describe("lookupBill", () => {
  beforeAll(async () => {
    resetSchemaFlag();
    await ensureSchema(db);
    const row = { congress: 119, billType: "HR", policyArea: null, rawSummaryText: null, digest };
    await upsertDigest(db, { ...row, number: 22, title: "SAVE Act" });
    await upsertDigest(db, { ...row, number: 7, title: "Current Act" });
    await upsertLifecycle(db, { congress: 119, billType: "HR", billNumber: 7, introducedDate: "2026-12-01", ...noDates });
    // upsertLifecycle stamps the real clock; pin it next to NOW.
    await db.prepare("UPDATE bill_lifecycle SET updated_at = ?").bind("2027-02-01T10:00:00.000Z").run();
  }, 30_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  afterEach(() => vi.unstubAllGlobals());

  it("answers from D1 alone for a bill the ingest keeps current", async () => {
    const fetchMock = stubCongress({});
    const result = await lookup({ congress: 119, type: "HR", number: 7 });
    expect(result).toMatchObject({
      status: "found",
      status_checked: true,
      item: { bill: { title: "Current Act" }, digest: { headline: "Stored headline" }, latest_activity_date: "2026-12-01" },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads a bill D1 has never seen, with no summary, and writes nothing", async () => {
    const before = await counts();
    const fetchMock = stubCongress({ "119/hr/3000": HR3000 });
    const result = await lookup({ congress: 119, type: "HR", number: 3000 });
    expect(result).toMatchObject({
      status: "found",
      status_checked: true,
      item: {
        bill: { congress: 119, type: "HR", number: 3000, title: "Caring for Seniors Act" },
        digest: null,
        raw_summary_text: null,
        policy_area: "Health",
        primary_sponsor: { bioguide_id: "F000466" },
        passage_votes: [],
        latest_activity_date: "2025-04-24",
        lifecycle: { introduced_date: "2025-04-24" },
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(await counts()).toEqual(before);
  });

  it("keeps the stored summary and takes votes and status from Congress.gov when the stored row is not current", async () => {
    stubCongress({
      "119/hr/22": {
        detail: { title: "SAVE Act", introducedDate: "2025-01-03" },
        committees: [
          { name: "House Administration Committee", systemCode: "hsha00", chamber: "House", activities: [{ name: "Reported by", date: "2025-04-01T00:00:00Z" }] },
        ],
        actions: [
          {
            actionDate: "2025-04-10",
            type: "Floor",
            text: "Passed/agreed to in House: On passage Passed by the Yeas and Nays: 220 - 208 (Roll no. 102).",
            recordedVotes: [{ chamber: "House", rollNumber: 102, sessionNumber: 1 }],
          },
          { actionDate: "2025-01-03", type: "IntroReferral", text: "Introduced in House" },
        ],
      },
    });
    const result = await lookup({ congress: 119, type: "HR", number: 22 });
    if (result.status !== "found") throw new Error(result.status);
    expect(result.item.digest?.headline).toBe("Stored headline");
    expect(result.item.passage_votes).toMatchObject([
      { chamber: "House", session: 1, roll_number: 102, yeas: 220, nays: 208, date: "2025-04-10", result: "Passed" },
    ]);
    expect(result.item.untallied_passages).toBeUndefined();
    // The chamber already voted, so the committee's "waiting for a chamber vote" is not repeated.
    expect(result.item.process?.current_label).toBeNull();
  });

  it("reports a voice-vote passage that has no roll call", async () => {
    stubCongress({
      "119/s/351": {
        detail: { title: "STEWARD Act of 2025", introducedDate: "2025-01-30" },
        actions: [
          { actionDate: "2025-11-20", type: "Floor", text: "Passed/agreed to in Senate: Passed Senate without amendment by Voice Vote." },
        ],
      },
    });
    expect(await lookup({ congress: 119, type: "S", number: 351 })).toMatchObject({
      item: {
        passage_votes: [],
        untallied_passages: [{ chamber: "Senate", date: "2025-11-20", result: "Passed", how: "voice" }],
        latest_activity_date: "2025-11-20",
      },
    });
  });

  it("says not_found only when Congress.gov has no such bill", async () => {
    stubCongress({});
    expect(await lookup({ congress: 119, type: "HR", number: 99999 })).toEqual({ status: "not_found" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    expect(await lookup({ congress: 119, type: "HR", number: 99999 })).toEqual({ status: "unavailable" });
  });

  it("falls back to what D1 has, marked unchecked, when Congress.gov fails or is slow", async () => {
    const ref = { congress: 119, type: "HR", number: 22 };
    const stored = { status: "found", status_checked: false, item: { digest: { headline: "Stored headline" } } };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    expect(await lookup(ref)).toMatchObject(stored);
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    expect(await lookup(ref, { liveTimeoutMs: 20 })).toMatchObject(stored);
  });

  it("caches answers and misses, never a failure", async () => {
    const cache = memoryCache();
    const options = { cache: cache as unknown as Cache };
    const fetchMock = stubCongress({ "119/hr/3000": HR3000 });
    const ref = { congress: 119, type: "HR", number: 3000 };
    const first = await lookup(ref, options);
    expect(await lookup(ref, options)).toEqual(JSON.parse(JSON.stringify(first)));
    expect(fetchMock).toHaveBeenCalledTimes(4);

    await lookup({ congress: 119, type: "HR", number: 99999 }, options);
    const afterMiss = fetchMock.mock.calls.length;
    expect(await lookup({ congress: 119, type: "HR", number: 99999 }, options)).toEqual({ status: "not_found" });
    expect(fetchMock).toHaveBeenCalledTimes(afterMiss);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 503 })));
    await lookup({ congress: 119, type: "HR", number: 3001 }, options);
    expect([...cache.store.keys()]).toHaveLength(2);
  });

  // Last: the pause outlives the test in module state.
  it("stops on-demand reads while the shared Congress.gov key runs low", async () => {
    const ref = { congress: 119, type: "HR", number: 3000 };
    stubCongress({ "119/hr/3000": HR3000 }, "100");
    expect((await lookup(ref)).status).toBe("found");
    const paused = stubCongress({ "119/hr/3000": HR3000 });
    expect(await lookup(ref)).toEqual({ status: "unavailable" });
    expect(paused).not.toHaveBeenCalled();
  });
});
