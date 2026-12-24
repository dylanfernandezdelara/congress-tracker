import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../config";
import { upsertDigest } from "../d1/digests";
import { ensureSchema, resetSchemaFlag } from "../d1/schema";
import { createMockEnv } from "../http/test-fixtures";
import type { MeetingDetail } from "../sources/committee-meetings";
import { buildSchedule } from "../storage/schedule";
import { sqliteD1 } from "../test/sqlite-d1";
import { runCommitteeMeetings } from "./run-committee-meetings";

const NOW = new Date("2026-12-10T15:00:00Z");
const dir = mkdtempSync(path.join(tmpdir(), "meetings-"));
const db = sqliteD1(path.join(dir, "db.sqlite"));
const env = createMockEnv({ DB: db, CONGRESS_API_KEY: "k" }) as unknown as Env;

type Fake = { chamber?: string; updated?: string; detail: MeetingDetail | number };

/** Congress.gov with these meetings, listed two a page. A number is the HTTP status its detail answers with. */
function stubCongress(meetings: Record<string, Fake>) {
  const read: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const id = url.pathname.match(/committee-meeting\/119\/\w+\/(\w+)$/)?.[1];
    if (id) {
      read.push(id);
      const { detail } = meetings[id]!;
      return typeof detail === "number" ? new Response("{}", { status: detail }) : Response.json({ committeeMeeting: detail });
    }
    expect(url.pathname).toBe("/v3/committee-meeting/119");
    expect(url.searchParams.get("fromDateTime")).toBe("2026-09-11T15:00:00Z");
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const all = Object.entries(meetings);
    return Response.json({
      committeeMeetings: all.slice(offset, offset + 2).map(([eventId, m]) => ({
        eventId, chamber: m.chamber ?? "House", updateDate: m.updated ?? "2026-12-01T00:00:00Z",
      })),
      pagination: offset + 2 < all.length
        ? { next: `https://api.congress.gov/v3/committee-meeting/119?offset=${offset + 2}&fromDateTime=2026-09-11T15:00:00Z` }
        : {},
    });
  }));
  return read;
}

const detail = (date: string, title: string, extra: MeetingDetail = {}): MeetingDetail => ({
  date, title, type: "Hearing", meetingStatus: "Scheduled",
  committees: [{ name: "House Rules" }], location: { building: "Capitol (House side", room: "H-313" }, ...extra,
});

beforeAll(async () => {
  resetSchemaFlag();
  await ensureSchema(db);
  const digest = (headline: string, source?: "title_fallback") =>
    ({ headline, what_it_does: "x", key_points: [], terms_explained: [], ...(source ? { source } : {}) });
  const store = (number: number, d: ReturnType<typeof digest>) =>
    upsertDigest(db, { congress: 119, billType: "HR", number, title: `Bill ${number}`, policyArea: null, rawSummaryText: null, digest: d });
  await store(1, digest("Bill would fund bridges"));
  await store(2, digest("Placeholder", "title_fallback"));
});
beforeEach(async () => {
  await db.prepare("DELETE FROM committee_meetings").run();
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("committee schedule", () => {
  it("splits meetings by the day in Washington, not the UTC day", async () => {
    stubCongress({
      a: { detail: detail("2026-12-10T01:00:00Z", "Evening before") }, // 8 PM on Dec 9 in Washington
      b: { detail: detail("2026-12-10T19:00:00Z", "This afternoon") },
      c: { detail: detail("2026-12-11T02:00:00Z", "This evening") },
      d: { detail: detail("2026-12-14T15:00:00Z", "Next week") },
      e: { detail: detail("2026-11-02T15:00:00Z", "Last month") },
      f: { detail: detail("2026-10-20T15:00:00Z", "Further back than the votes") },
    });
    expect(await runCommitteeMeetings(env, NOW)).toEqual({ listed: 6, stored: 6, failed: 0, remaining: 0 });
    const schedule = await buildSchedule(env, { pastOffset: 0, now: NOW });
    expect(schedule.upcoming.map((m) => [m.day, m.title])).toEqual([
      ["2026-12-10", "This afternoon"], ["2026-12-10", "This evening"], ["2026-12-14", "Next week"],
    ]);
    expect(schedule.past.map((m) => m.title)).toEqual(["Evening before", "Last month"]);
    expect(schedule).toMatchObject({ has_more_past: false, checked_at: NOW.toISOString() });
    expect((await buildSchedule(env, { pastOffset: 1, now: NOW })).past.map((m) => m.title)).toEqual(["Last month"]);
  });

  it("links only bills Congress.gov lists on the meeting that have a summary", async () => {
    const bills = [1, 2, 3].map((number) => ({ congress: 119, type: "HR", number: String(number) }));
    stubCongress({
      a: { detail: detail("2026-12-11T15:00:00Z", "Markup of H.R. 1", { relatedItems: { bills } }) },
      b: { detail: detail("2026-12-12T15:00:00Z", "Hearing on H.R. 1, which is only named in the title") },
    });
    await runCommitteeMeetings(env, NOW);
    const [listed, named] = (await buildSchedule(env, { pastOffset: 0, now: NOW })).upcoming;
    expect(listed).toMatchObject({
      bill_count: 3,
      bills: [{ congress: 119, type: "HR", number: 1, headline: "Bill would fund bridges" }],
      url: "https://www.congress.gov/event/119th-Congress/house-event/a",
      location: "Capitol (House side), H-313",
    });
    expect(named).toMatchObject({ bill_count: 0, bills: [] });
  });

  it("reads a meeting again only when Congress.gov changed it, and shows the change", async () => {
    const meetings: Record<string, Fake> = {
      a: { detail: detail("2026-12-11T15:00:00Z", "A") }, b: { detail: detail("2026-12-12T15:00:00Z", "B") },
    };
    stubCongress(meetings);
    await runCommitteeMeetings(env, NOW);
    meetings.b = { updated: "2026-12-09T00:00:00Z", detail: detail("2026-12-12T15:00:00Z", "B", { meetingStatus: "Canceled" }) };
    const read = stubCongress(meetings);
    await runCommitteeMeetings(env, NOW);
    expect(read).toEqual(["b"]);
    expect((await buildSchedule(env, { pastOffset: 0, now: NOW })).upcoming.map((m) => m.status)).toEqual(["scheduled", "canceled"]);
  });

  it("keeps the rest when one meeting cannot be read, and tries it again next run", async () => {
    const meetings: Record<string, Fake> = { a: { detail: 500 }, b: { detail: detail("2026-12-12T15:00:00Z", "B") } };
    stubCongress(meetings);
    expect(await runCommitteeMeetings(env, NOW)).toMatchObject({ stored: 1, failed: 1 });
    meetings.a = { detail: detail("2026-12-11T15:00:00Z", "A") };
    expect(stubCongress(meetings)).toEqual([]);
    expect(await runCommitteeMeetings(env, NOW)).toMatchObject({ stored: 1, failed: 0 });
  });

  it("stops when the shared key is out of requests", async () => {
    stubCongress({ a: { detail: 429 } });
    await expect(runCommitteeMeetings(env, NOW)).rejects.toThrow("HTTP 429");
  });

  it("reads field-hearing addresses, joint meetings, and a day with no time", async () => {
    stubCongress({
      a: {
        chamber: "NoChamber",
        detail: detail("2026-12-11T05:00:00Z", "  Field\n hearing ", {
          location: { address: '{"building_name": "Vast", "city": "Oklahoma City", "state": "OK"}' },
          committees: [{ name: "Joint Economic Committee" }, {}],
        }),
      },
    });
    await runCommitteeMeetings(env, NOW);
    expect((await buildSchedule(env, { pastOffset: 0, now: NOW })).upcoming[0]).toMatchObject({
      chamber: null, day: "2026-12-11", starts_at: null, title: "Field hearing",
      location: "Vast, Oklahoma City, OK", committees: ["Joint Economic Committee"],
      url: "https://www.congress.gov/event/119th-Congress/joint-event/a",
    });
  });
});
