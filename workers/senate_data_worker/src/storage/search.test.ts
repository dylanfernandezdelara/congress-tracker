import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Env } from "../config";
import { upsertDigest, type StoredBillDigest } from "../d1/digests";
import { resetSchemaFlag } from "../d1/schema";
import { createMockEnv } from "../http/test-fixtures";
import { sqliteD1 } from "../test/sqlite-d1";
import { searchBills, searchTerms } from "./search";

const dir = mkdtempSync(path.join(tmpdir(), "search-"));
const db = sqliteD1(path.join(dir, "db.sqlite"));
const env = createMockEnv({ DB: db }) as unknown as Env;

const digest = (headline: string, what: string, extra: Partial<StoredBillDigest> = {}): StoredBillDigest =>
  ({ headline, what_it_does: what, key_points: [], terms_explained: [], ...extra }) as StoredBillDigest;

const bill = (
  number: number,
  title: string,
  summary: StoredBillDigest | null,
  more: { crs?: string; policy?: string; congress?: number; type?: string } = {}
) =>
  upsertDigest(db, {
    congress: more.congress ?? 119,
    billType: more.type ?? "HR",
    number,
    title,
    policyArea: more.policy ?? null,
    rawSummaryText: more.crs ?? null,
    digest: summary,
  });

const numbers = async (q: string) => (await searchBills(env, q)).items.map((item) => item.bill.number);

beforeAll(async () => {
  resetSchemaFlag();
  await bill(1, "Vets Act", digest("Veterans would get faster care", "Shortens waits at clinics."));
  await bill(2, "Clinic Act", digest("Clinics would open longer", "Adds hours.", { key_points: ["Covers veterans (and spouses)."] }));
  await bill(3, "Chip Act", digest("Bill would license AI chip exports", "Needs licenses."));
  await bill(4, "Aid Act", digest("Aid would rise", "They said it helps air travel."), { policy: "Taxation" });
  await bill(5, "Placeholder Act about llamas", digest("Placeholder Act about llamas", "x", { source: "title_fallback" }));
  await bill(6, "Haiti Act", digest("Haiti Act", "x", { source: "title_fallback" }), { crs: "Extends trade rules for Haiti." });
  await bill(7, "Old Act", digest("An older bill", "Something."), { congress: 118 });
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("searchTerms", () => {
  it("drops filler words and plurals", () => {
    expect(searchTerms("the taxes on Families, and veterans' health")).toEqual(["tax", "famil", "veteran", "health"]);
    expect(searchTerms("class")).toEqual(["class"]);
  });
  it("keeps filler words when there is nothing else", () => {
    expect(searchTerms("what will this do")).toEqual(["what", "will", "this", "do"]);
  });
});

describe("searchBills", () => {
  it("ranks a headline match over one deeper in the summary", async () => {
    expect(await numbers("veterans")).toEqual([1, 2]);
  });

  it("matches short words whole, so AI does not find aid, air or said", async () => {
    expect(await numbers("AI")).toEqual([3]);
  });

  it("finds a topic, and CRS text behind a placeholder, but not a bill with only a placeholder", async () => {
    expect(await numbers("tax")).toEqual([4]);
    expect(await numbers("haiti")).toEqual([6]);
    expect(await numbers("llamas")).toEqual([]);
  });

  it("needs both of two words, and lets a longer query miss one", async () => {
    expect(await numbers("veterans chip")).toEqual([]);
    expect(await numbers("faster care veterans unicorn")).toEqual([1]);
  });

  it.each(["hr 3000", "H.R. 3000", "HR3000"])("reads %s as a bill number even when the bill is not stored", async (q) => {
    const found = await searchBills(env, q);
    expect(found.is_bill_number).toBe(true);
    expect(found.items).toEqual([
      { bill: { congress: 119, type: "HR", number: 3000, title: null }, policy_area: null, digest: null, raw_summary_text: null },
    ]);
  });

  it("also offers the same number from another Congress when the site has it", async () => {
    const found = await searchBills(env, "hr 7");
    expect(found.items.map((item) => `${item.bill.congress}-${item.bill.number}`)).toEqual(["119-7", "118-7"]);
  });

  it("treats quotes and wildcards as text, and an empty query as no results", async () => {
    expect(await numbers("%' OR 1=1 --")).toEqual([]);
    expect(await numbers("  ")).toEqual([]);
    expect(await numbers("?!")).toEqual([]);
  });

  it("never sends how a summary was made", async () => {
    expect(JSON.stringify(await searchBills(env, "haiti"))).not.toContain("title_fallback");
  });
});
