import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../config";
import type { PreparedBill } from "./prepare";

const mockChat = vi.fn();
const mockUpsert = vi.fn();
const mockBudgetLeft = vi.fn();
const mockRecordSpend = vi.fn();

// The real client records an estimate before each attempt and settles to the actual charge on a reply
// (openrouter-client.test.ts); here a reply records its actual cost through the hook, which nets the same.
vi.mock("./openrouter-client", () => ({
  AccountError: class AccountError extends Error {},
  chatCompletion: async (...args: unknown[]) => {
    const result = await mockChat(...args);
    const spend = args[3] as { record: (usd: number) => Promise<void> } | undefined;
    if (spend && result) await spend.record(result.usage.cost);
    return result;
  },
}));
vi.mock("../d1/digests", () => ({ upsertDigest: (...args: unknown[]) => mockUpsert(...args) }));
vi.mock("./budget", () => ({
  budgetLeft: (...args: unknown[]) => mockBudgetLeft(...args),
  recordSpend: (...args: unknown[]) => mockRecordSpend(...args),
}));

import { AccountError } from "./openrouter-client";
import { PROMPT_VERSION } from "./prompt";
import { combineWithFallback, writeSummary } from "./write";

const env = { DB: {} as D1Database } as Env;
const SONNET = "anthropic/claude-sonnet-5";
const LUNA = "openai/gpt-6-luna";

function prepared(overrides: Partial<PreparedBill> = {}): PreparedBill {
  return {
    ref: { congress: 119, type: "HR", number: 1 },
    input: {
      congress: 119,
      type: "HR",
      number: 1,
      title: "Airline Fee Fairness Act",
      sponsorName: null,
      status: { stage: "introduced", label: "Introduced" },
      committees: [],
      policyArea: null,
      votes: [],
      crs: null,
      textVersion: { type: "Introduced in House", date: "2026-09-01" },
      text: "SEC. 2. Fees\nCaps fees at $45,000,000,000.",
    },
    parts: [],
    totalTokens: 100,
    basis: "text",
    checkSources: { type: "HR", title: "Airline Fee Fairness Act", crsText: null, text: "SEC. 2. Fees\nCaps fees at $45,000,000,000.", statusLabel: "Introduced — not law" },
    fingerprint: "fp1",
    bundle: { title: "Airline Fee Fairness Act", policyArea: null, rawSummaryText: null, introducedDate: null, sponsors: [] },
    ...overrides,
  };
}

const good = JSON.stringify({
  headline: "Bill would cap airline fees at what the service costs",
  what_it_does: "Caps airline fees.",
  key_points: [{ text: "Caps fees at $45 billion", section: "Sec. 2" }],
});
const invented = JSON.stringify({
  headline: "Bill would cap airline fees at $60 billion",
  what_it_does: "Caps airline fees.",
  key_points: [{ text: "Caps fees", section: null }],
});
const reply = (content: string | null, cost = 0.01) => ({
  content,
  usage: { cost, promptTokens: 1, completionTokens: 1 },
  generationId: "g",
  gatewayLogId: "01LOG",
});
const modelOf = (call: number) => (mockChat.mock.calls[call]![1] as { id: string }).id;

describe("writeSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetLeft.mockResolvedValue(1);
  });

  it("writes a rewrite with Sonnet and stores it with its provenance", async () => {
    mockChat.mockResolvedValue(reply(good));

    const outcome = await writeSummary(env, prepared(), "rewrite");

    expect(outcome).toMatchObject({ status: "stored", model: SONNET, cost: 0.01 });
    expect(modelOf(0)).toBe(SONNET);
    const stored = mockUpsert.mock.calls[0]![1].digest;
    expect(stored.basis).toBe("text");
    expect(stored.generator).toMatchObject({
      model: SONNET,
      prompt_version: PROMPT_VERSION,
      tier: "rewrite",
      fingerprint: "fp1",
      long: false,
      gateway_log_id: "01LOG",
    });
    // The facts the model was given are kept with the summary, without the bill text.
    expect(stored.generator.inputs).toMatchObject({ title: "Airline Fee Fairness Act", basis: "text" });
    expect(JSON.stringify(stored.generator.inputs)).not.toContain("Caps fees");
    expect(mockRecordSpend).toHaveBeenCalledWith(env, 0.01, expect.any(Date));
    // Every paid call carries its estimate, recorded before the request goes out.
    expect(mockChat.mock.calls[0]![3]).toMatchObject({ estimate: expect.any(Number) });
    expect((mockChat.mock.calls[0]![3] as { estimate: number }).estimate).toBeGreaterThan(0);
  });

  it("retries a reply the checks reject with the other model, and keeps the bill's summary if both fail", async () => {
    mockChat.mockResolvedValueOnce(reply(invented)).mockResolvedValueOnce(reply(good, 0.001));

    const outcome = await writeSummary(env, prepared(), "rewrite");

    expect([modelOf(0), modelOf(1)]).toEqual([SONNET, LUNA]);
    expect(outcome).toMatchObject({ status: "stored", model: LUNA, cost: 0.011 });

    vi.clearAllMocks();
    mockBudgetLeft.mockResolvedValue(1);
    mockChat.mockResolvedValue(reply(invented));
    const failed = await writeSummary(env, prepared(), "new");
    expect(failed).toMatchObject({ status: "rejected", reasons: ["number not in sources: 60000000000"] });
    expect(mockChat).toHaveBeenCalledTimes(2);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("reads a long bill part by part with Luna, then combines; a rejected combine is retried alone", async () => {
    const parts = [
      { label: "Title I — Fees", text: "SEC. 101. Fees\nCaps fees at $45,000,000,000.", tokens: 20_000 },
      { label: "Title II — Reports", text: "SEC. 201. Reports\nA report.", tokens: 20_000 },
    ];
    const long = prepared({
      parts,
      totalTokens: 40_000,
      input: { ...prepared().input, text: null },
      checkSources: { ...prepared().checkSources, text: parts.map((p) => p.text).join("\n\n") },
    });
    const note = JSON.stringify({ part: "Fees", summary: "Caps fees", changes: [] });
    const combined = JSON.stringify({
      headline: "Law caps airline fees and requires reports",
      what_it_does: "Caps fees.",
      key_points: [{ text: "Caps fees at $45 billion", section: "Sec. 101" }],
      inside: [{ part: "Fees", summary: "Caps fees", section: "Title I" }],
    });
    mockChat
      .mockResolvedValueOnce(reply(note))
      .mockResolvedValueOnce(reply(note))
      .mockResolvedValueOnce(reply(invented))
      .mockResolvedValueOnce(reply(combined));

    const outcome = await writeSummary(env, long, "rewrite");

    expect(mockChat.mock.calls.map((_, i) => modelOf(i))).toEqual([LUNA, LUNA, LUNA, SONNET]);
    expect(outcome.status).toBe("stored");
    const stored = mockUpsert.mock.calls[0]![1].digest;
    expect(stored.generator.long).toBe(true);
    expect(stored.inside[0].share).toBe(50);
  });

  it("reports an account error in a long bill's parts as the account's, not as missing notes", async () => {
    const parts = Array.from({ length: 2 }, (_, i) => ({ label: `Title ${i + 1} — P`, text: `SEC. ${i + 1}. P\nx`, tokens: 20_000 }));
    mockChat.mockRejectedValue(new AccountError("OpenRouter account: Insufficient credits"));
    const outcome = await writeSummary(env, prepared({ parts, totalTokens: 40_000 }), "rewrite");
    expect(outcome).toMatchObject({ status: "failed", account: true, reason: "OpenRouter account: Insufficient credits" });
  });

  it("will not combine a long bill missing notes for too many of its parts", async () => {
    const parts = Array.from({ length: 5 }, (_, i) => ({ label: `Title ${i + 1} — P`, text: `SEC. ${i + 1}. P\nx`, tokens: 8_000 }));
    const long = prepared({ parts, totalTokens: 40_000, input: { ...prepared().input, text: null } });
    const note = JSON.stringify({ part: "P", summary: "s", changes: [] });
    mockChat.mockImplementation(async (_env, _model, messages: { user: string }) =>
      reply(/PART: Title [123] /.test(messages.user) ? note : null)
    );

    const outcome = await writeSummary(env, long, "new");

    expect(outcome).toMatchObject({ status: "failed", reason: "notes for 3 of 5 parts" });
    expect(mockChat).toHaveBeenCalledTimes(5);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("keeps the last model's summary with a warning when its only problem is a vote headline", async () => {
    const voteHeadline = JSON.stringify({
      headline: "House votes to cap airline fees at what the service costs",
      what_it_does: "Caps airline fees.",
      key_points: [{ text: "Caps fees at $45 billion", section: "Sec. 2" }],
    });
    mockChat.mockResolvedValue(reply(voteHeadline));

    const outcome = await writeSummary(env, prepared(), "rewrite");

    expect(mockChat).toHaveBeenCalledTimes(2);
    expect(outcome).toMatchObject({ status: "stored", model: LUNA, warnings: ["headline mentions the vote"] });
    expect(mockUpsert.mock.calls[0]![1].digest.generator.warnings).toContain("headline mentions the vote");
  });

  it("does nothing once the day's budget is spent", async () => {
    mockBudgetLeft.mockResolvedValue(0);

    expect(await writeSummary(env, prepared(), "rewrite")).toEqual({
      status: "over_budget",
      cost: 0,
      sent: false,
      reason: expect.stringMatching(/^budget: \$0\.000 left, needs ~\$0\.0\d\d$/),
    });
    expect(mockChat).not.toHaveBeenCalled();
  });

  it("checks the budget again before the fallback, and stops without calling it when the first try used it up", async () => {
    mockBudgetLeft.mockResolvedValueOnce(1).mockResolvedValueOnce(0.0001);
    mockChat.mockResolvedValueOnce(reply(invented, 0.02));

    const outcome = await writeSummary(env, prepared(), "rewrite");

    expect(mockChat).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ status: "over_budget", cost: 0.02, sent: true, reason: expect.stringMatching(/^budget: \$0\.000 left, needs ~\$/) });
    expect(mockRecordSpend).toHaveBeenCalledWith(env, 0.02, expect.any(Date));
  });

  it("records a call's correction on the day its estimate was charged, even after midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-04T23:59:59.000Z"));
      mockChat.mockImplementationOnce(async (_env, _model, _messages, spend: { estimate: number; record: (usd: number) => Promise<void> }) => {
        await spend.record(spend.estimate);
        vi.setSystemTime(new Date("2026-10-05T00:00:30.000Z"));
        await spend.record(0.01 - spend.estimate);
        return reply(good, 0);
      });

      await writeSummary(env, prepared(), "rewrite");

      // The estimate and its correction (the test mock's own zero-cost record rides along on the same day).
      const days = mockRecordSpend.mock.calls.filter((c) => c[1] !== 0).map((c) => (c[2] as Date).toISOString().slice(0, 10));
      expect(days).toEqual(["2026-10-04", "2026-10-04"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports both models' charges when both replies are rejected", async () => {
    mockChat.mockResolvedValueOnce(reply(invented, 0.02)).mockResolvedValueOnce(reply(invented, 0.003));

    const outcome = await writeSummary(env, prepared(), "rewrite");

    expect(outcome).toMatchObject({ status: "rejected", model: SONNET });
    expect(outcome.cost).toBeCloseTo(0.023, 6);
  });

  it("stops a long bill's parts when the budget runs short, keeping what the sent slices cost", async () => {
    const parts = Array.from({ length: 5 }, (_, i) => ({ label: `Title ${i + 1} — P`, text: `SEC. ${i + 1}. P\nx`, tokens: 8_000 }));
    const long = prepared({ parts, totalTokens: 40_000, input: { ...prepared().input, text: null } });
    mockBudgetLeft.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    mockChat.mockResolvedValue(reply(JSON.stringify({ part: "P", summary: "s", changes: [] }), 0.001));

    const outcome = await writeSummary(env, long, "new");

    // The first slice (four parts) went out; the fifth part was never sent, and nothing was combined.
    expect(mockChat).toHaveBeenCalledTimes(4);
    expect(outcome).toMatchObject({ status: "over_budget", sent: true });
    expect(outcome.cost).toBeCloseTo(0.004, 6);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("reports a provider failure without storing anything", async () => {
    mockChat.mockRejectedValue(new Error("HTTP 502"));

    expect(await writeSummary(env, prepared(), "new")).toEqual({ status: "failed", cost: 0, reason: "HTTP 502", account: false });
    expect(mockUpsert).not.toHaveBeenCalled();
  });
});

describe("combineWithFallback", () => {
  const parts = [
    { label: "Title I — Fees", text: "SEC. 101. Fees\nCaps fees at $45,000,000,000.", tokens: 20_000 },
    { label: "Title II — Reports", text: "SEC. 201. Reports\nA report.", tokens: 20_000 },
  ];
  const long = () =>
    prepared({
      parts,
      totalTokens: 40_000,
      input: { ...prepared().input, text: null },
      checkSources: { ...prepared().checkSources, text: parts.map((p) => p.text).join("\n\n") },
    });
  const notes = [{ part: "Fees" }, { part: "Reports" }];
  const luna = { id: LUNA, maxTokens: 12_000, batchPrice: { input: 0.05, output: 0.25 } };

  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetLeft.mockResolvedValue(1);
  });

  it("skips the combine when the budget cannot cover it, without calling the model", async () => {
    mockBudgetLeft.mockResolvedValue(0);

    const outcome = await combineWithFallback(env, long(), { tier: "new", model: luna, notes, priorCost: 0.01 });

    expect(mockChat).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ status: "over_budget", cost: 0.01, sent: false, reason: expect.stringMatching(/^budget: \$0\.000 left, needs ~\$/) });
  });

  it("checks the budget again before the other model's combine", async () => {
    mockBudgetLeft.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    mockChat.mockResolvedValueOnce(reply(invented, 0.002));

    const outcome = await combineWithFallback(env, long(), { tier: "new", model: luna, notes, priorCost: 0 });

    expect(mockChat).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ status: "over_budget", cost: 0.002, sent: true });
  });

  it("retries a rejected combine with the other model on the same notes, and reports both charges if it is rejected too", async () => {
    mockChat.mockResolvedValueOnce(reply(invented, 0.002)).mockResolvedValueOnce(reply(invented, 0.03));

    const outcome = await combineWithFallback(env, long(), { tier: "rewrite", model: luna, notes, priorCost: 0.01 });

    expect([modelOf(0), modelOf(1)]).toEqual([LUNA, SONNET]);
    expect(outcome).toMatchObject({ status: "rejected", model: LUNA });
    expect(outcome.cost).toBeCloseTo(0.042, 6);
    expect(mockRecordSpend.mock.calls.map((c) => c[1])).toEqual([0.002, 0.03]);
  });
});
