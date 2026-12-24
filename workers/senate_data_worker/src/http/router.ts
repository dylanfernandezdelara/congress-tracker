import { getSummaryQueueHealth } from "../d1/digest-jobs";
import { type Env } from "../config";
import { congressNumber, sessionNumber } from "../config";
import { computeDefectors, computeRollDefectors } from "../analytics/defectors";
import { buildMemberProfile } from "../analytics/member-profile";
import { buildPortfolioMovers } from "../d1/disclosures";
import {
  getExecutivePostsPipelineFailure,
  getExecutivePostsPipelineScheduledSuccess,
  getExecutivePostsPipelineSuccess,
  getFeedPipelineFailure,
  getFeedPipelineScheduledSuccess,
  getFeedPipelineSkipped,
  getFeedPipelineSuccess,
  getLatestPassageVoteDate,
  getMissingDigestCount,
  getPlaceholderSummaryCount,
} from "../d1/pipeline-state";
import { runCommitteeMeetings } from "../pipeline/run-committee-meetings";
import { runDisclosuresPipeline } from "../pipeline/run-disclosures";
import { runExecutivePostsPipeline } from "../pipeline/run-executive-posts";
import { runSummarySweep } from "../pipeline/run-summary-sweep";
import { runSummaryBackfill } from "../pipeline/run-summary-backfill";
import { runDigestRefreshPipeline, parseDigestRefreshRequest } from "../pipeline/run-digest-refresh";
import { runFeedWithMemberVotes } from "../pipeline/run-feed-with-member-votes";
import { runMemberVotesPipeline } from "../pipeline/run-member-votes";
import { runMembersRosterPipeline } from "../pipeline/run-members-roster";
import { runSessionBackfillPipeline } from "../pipeline/run-session-backfill";
import {
  FEED_DEFAULT_PAGE_SIZE,
  FEED_MAX_BILLS,
  FEED_MAX_PAGE_SIZE,
  FEED_PIPELINE_CRON_UTC,
  FEED_PIPELINE_STALE_HOURS,
  EXECUTIVE_PIPELINE_STALE_HOURS,
  EXECUTIVE_POSTS_CRON_UTC,
  SENATE_VOTE_MENU_MAX_BYTES,
  DIGEST_SWEEP_ADMIN_MAX_BILLS,
} from "../constants";
import {
  normalizePolicyFilter,
  normalizeSponsorNameQuery,
  parseFeedChamberParam,
  parseFeedPartyParam,
  parseFeedStateParam,
  parseSponsorBioguideParam,
} from "../../../../shared/feed-filter-params";
import { parseBillQueryParam } from "../../../../shared/bill-id";
import type { BillResponse } from "../../../../shared/feed-api-types";
import type {
  MembersSearchResponse,
  PolicyAreasResponse,
} from "../../../../shared/stats-api-types";
import {
  MEMBER_SEARCH_DEFAULT_LIMIT,
  MEMBER_SEARCH_MAX_LIMIT,
} from "../constants";
import { searchMembers } from "../d1/members";
import { listPolicyAreas } from "../d1/policy-areas";
import { tryRewriteBillOg } from "./bill-og";
import { handleOgImageRoute, parseOgImagePath } from "./og-image";
import { buildIngestMonitorPayload, isIngestMonitorHealthy } from "./ingest-health";
import { lookupBill } from "../storage/bill";
import { buildSchedule } from "../storage/schedule";
import { searchBills } from "../storage/search";
import { buildFeedPage } from "../storage/feed";
import { buildExecutiveAlerts } from "../storage/executive";
import { buildTightnessStats } from "../storage/tightness-stats";
import { buildRecentConfirmations } from "../storage/recent-confirmations";
import { buildRecentLaws } from "../storage/recent-laws";
import { runProcessBackfillPipeline } from "../pipeline/run-process-backfill";
import { refreshBillProcessQueue } from "../pipeline/refresh-bill-process";
import { recheckStoredLaws } from "../pipeline/refresh-lifecycles";
import { buildSessionStats } from "../storage/session-stats";
import type {
  Chamber,
  DefectorsResponse,
  MemberProfileResponse,
  PortfoliosResponse,
  TightnessStatsResponse,
  RecentConfirmationsResponse,
  RecentLawsResponse,
  SessionStatsResponse,
  VoteDefectorsResponse,
} from "../types";
import { isPipelineBusyError, withPipelineLease } from "../d1/pipeline-lease";
import {
  purgeZoneEdgeCache,
  scheduleZoneEdgeCachePurge,
} from "./cache-purge";
import { authorizePipeline, isPreviewWorkerHost } from "./pipeline-auth";
import {
  buildCorsHeaders,
  buildJsonResponse,
  cacheHealth,
  cacheLatest,
  cacheNoStore,
} from "./responses";
import {
  getSenateVoteMenuCacheMeta,
  isSenateVoteMenuXml,
  writeSenateVoteMenuCache,
} from "../sources/senate-votes";

/** How long a reader waits for Congress.gov on a bill the site does not keep current (usually about a second). */
const BILL_LIVE_TIMEOUT_MS = 10_000;

type JsonFn = (body: unknown, init?: ResponseInit) => Response;

type RouteContext = {
  request: Request;
  env: Env;
  url: URL;
  json: JsonFn;
  ctx?: Pick<ExecutionContext, "waitUntil">;
};

async function loadIngestMonitor(env: Env) {
  const congress = congressNumber(env);
  const session = sessionNumber(env);
  const [
    latestPassageVoteDate,
    missingDigestCount,
    placeholderSummaryCount,
    lastSuccess,
    lastScheduledSuccess,
    lastFailure,
    lastSkipped,
    executiveLastSuccess,
    executiveLastScheduledSuccess,
    executiveLastFailure,
    senateVoteMenuCache,
    summaryQueue,
  ] = await Promise.all([
    getLatestPassageVoteDate(env),
    getMissingDigestCount(env),
    getPlaceholderSummaryCount(env),
    getFeedPipelineSuccess(env.DB),
    getFeedPipelineScheduledSuccess(env.DB),
    getFeedPipelineFailure(env.DB),
    getFeedPipelineSkipped(env.DB),
    getExecutivePostsPipelineSuccess(env.DB),
    getExecutivePostsPipelineScheduledSuccess(env.DB),
    getExecutivePostsPipelineFailure(env.DB),
    getSenateVoteMenuCacheMeta(env.DB, congress, session),
    getSummaryQueueHealth(env.DB).catch(() => undefined),
  ]);

  return buildIngestMonitorPayload({
    now: new Date(),
    staleAfterHours: FEED_PIPELINE_STALE_HOURS,
    dailyCronUtc: FEED_PIPELINE_CRON_UTC,
    latestPassageVoteDate,
    missingDigestCount,
    summaryQueue,
    placeholderSummaryCount,
    lastSuccess,
    lastScheduledSuccess,
    lastFailure,
    lastSkipped,
    senateVoteMenuCache,
    executive: {
      staleAfterHours: EXECUTIVE_PIPELINE_STALE_HOURS,
      hourlyCronUtc: EXECUTIVE_POSTS_CRON_UTC,
      lastSuccess: executiveLastSuccess,
      lastScheduledSuccess: executiveLastScheduledSuccess,
      lastFailure: executiveLastFailure,
    },
  });
}

async function healthResponse(env: Env, json: JsonFn): Promise<Response> {
  let ingest: Awaited<ReturnType<typeof loadIngestMonitor>> | undefined;
  let dataError: string | undefined;

  try {
    ingest = await loadIngestMonitor(env);
  } catch (err: unknown) {
    console.error("health_route_error", err);
    dataError = "data_unavailable";
  }

  return json(
    {
      status: ingest && !isIngestMonitorHealthy(ingest.status) ? "degraded" : "ok",
      timestamp: new Date().toISOString(),
      congress: env.CONGRESS,
      session: env.SESSION,
      data: {
        ingest,
        ...(dataError ? { error: dataError } : {}),
      },
    },
    { status: 200, headers: { "Cache-Control": cacheHealth } }
  );
}

async function ingestMonitorResponse(env: Env, json: JsonFn): Promise<Response> {
  try {
    const ingest = await loadIngestMonitor(env);
    return json(
      {
        as_of: new Date().toISOString(),
        ingest,
        alerting: {
          cloudflare_logs: "Filter Workers Observability for event feed_pipeline_failed or origin scheduled.",
          external_monitor:
            "Poll GET /health or /debug/ingest.json and page on failed|stale|unknown. Treat sustained degraded (Senate cache fallback) as a known tracked condition, not a pager storm.",
        },
      },
      { status: 200, headers: { "Cache-Control": cacheNoStore } }
    );
  } catch {
    return json(
      { error: "ingest_monitor_unavailable", message: "Could not load ingest monitor data." },
      { status: 500, headers: { "Cache-Control": cacheNoStore } }
    );
  }
}

function parseChamber(value: string | null): Chamber | null {
  return parseFeedChamberParam(value);
}

function parseOptionalParam<T>(
  raw: string | null,
  parse: (value: string) => T | null,
  message: string
): { ok: true; value: T | undefined } | { ok: false; message: string } {
  if (raw === null || raw === "") return { ok: true, value: undefined };
  const parsed = parse(raw);
  if (!parsed) return { ok: false, message };
  return { ok: true, value: parsed };
}

function parseStatsLimit(url: URL, fallback = 5, max = 20): number {
  return Math.min(
    max,
    Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? String(fallback), 10) || fallback)
  );
}

function parseFeedLimit(url: URL): number {
  return Math.min(
    FEED_MAX_PAGE_SIZE,
    Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? String(FEED_DEFAULT_PAGE_SIZE), 10) || FEED_DEFAULT_PAGE_SIZE)
  );
}

function parseFeedOffset(url: URL, limit: number): number {
  const offset = Math.max(
    0,
    Number.parseInt(url.searchParams.get("offset") ?? "0", 10) || 0
  );
  const maxOffset = Math.max(0, FEED_MAX_BILLS - limit);
  return Math.min(offset, maxOffset);
}

function parseRollNumber(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

async function handleStatsJson<T>(
  json: JsonFn,
  load: () => Promise<T>,
  errorMessage: string
): Promise<Response> {
  try {
    return json(await load(), {
      status: 200,
      headers: { "Cache-Control": cacheLatest },
    });
  } catch (err: unknown) {
    console.error("stats_route_error", err);
    return json({ error: "stats_error", message: errorMessage }, { status: 500 });
  }
}

const PIPELINE_ADMIN_HEADERS = { "Cache-Control": cacheNoStore };

/** Shared POST + auth gate for admin pipeline routes. Returns an error Response or null. */
function rejectUnauthorizedPipelinePost(
  request: Request,
  env: Env,
  json: JsonFn
): Response | null {
  if (request.method !== "POST") {
    return json(
      { error: "method_not_allowed" },
      { status: 405, headers: PIPELINE_ADMIN_HEADERS }
    );
  }
  if (!authorizePipeline(request, env)) {
    const hostname = new URL(request.url).hostname;
    const error = isPreviewWorkerHost(hostname)
      ? "preview_pipeline_writes_disabled"
      : "unauthorized";
    return json({ error }, { status: 401, headers: PIPELINE_ADMIN_HEADERS });
  }
  return null;
}

async function handlePipelineRoute<T extends object>(
  request: Request,
  env: Env,
  json: JsonFn,
  run: () => Promise<T>,
  ctx?: Pick<ExecutionContext, "waitUntil">
): Promise<Response> {
  const denied = rejectUnauthorizedPipelinePost(request, env, json);
  if (denied) return denied;
  try {
    const result = await withPipelineLease(env.DB, run);
    // D1 writes do not invalidate CDN-cached feed/stats JSON.
    scheduleZoneEdgeCachePurge(env, ctx);
    return json({ ok: true, ...result }, { headers: PIPELINE_ADMIN_HEADERS });
  } catch (err: unknown) {
    if (isPipelineBusyError(err)) {
      return json(
        { ok: false, error: "pipeline_busy", message: "Another pipeline run is in progress" },
        { status: 409, headers: PIPELINE_ADMIN_HEADERS }
      );
    }
    console.error("pipeline_route_error", err);
    return json(
      { ok: false, error: "pipeline_failed" },
      { status: 500, headers: PIPELINE_ADMIN_HEADERS }
    );
  }
}

async function handlePurgeCacheRoute(
  request: Request,
  env: Env,
  json: JsonFn
): Promise<Response> {
  const denied = rejectUnauthorizedPipelinePost(request, env, json);
  if (denied) return denied;
  const result = await purgeZoneEdgeCache(env);
  if (result.ok) {
    return json(
      { ok: true, purged: true, mode: result.mode },
      { headers: PIPELINE_ADMIN_HEADERS }
    );
  }
  if (result.skipped) {
    return json(
      { ok: false, purged: false, skipped: true, reason: result.reason },
      { status: 503, headers: PIPELINE_ADMIN_HEADERS }
    );
  }
  return json(
    { ok: false, purged: false, reason: result.reason },
    { status: 502, headers: PIPELINE_ADMIN_HEADERS }
  );
}

/**
 * Admin refresh for the Senate LIS vote menu cache.
 * Senate.gov Akamai often 403s Cloudflare Worker egress; Cursor/ops hosts can
 * still fetch the XML and POST it here so cron fallback stays current.
 *
 * Body: raw XML (`application/xml` / `text/xml` / `text/plain`) or JSON `{ "xml": "..." }`.
 * Query: `run_feed=1` to chain a feed ingest after the cache write.
 */
async function handleSenateVoteMenuRoute(
  request: Request,
  env: Env,
  url: URL,
  json: JsonFn,
  ctx?: Pick<ExecutionContext, "waitUntil">
): Promise<Response> {
  // Auth/method gate before buffering the (potentially large) menu body.
  // handlePipelineRoute re-checks auth; that double-check is intentional.
  const denied = rejectUnauthorizedPipelinePost(request, env, json);
  if (denied) return denied;

  const payloadTooLarge = () =>
    json(
      {
        ok: false,
        error: "payload_too_large",
        message: `Senate vote menu body exceeds ${SENATE_VOTE_MENU_MAX_BYTES} bytes.`,
      },
      { status: 413, headers: PIPELINE_ADMIN_HEADERS }
    );

  // Require Content-Length so we can reject oversized bodies before buffering.
  // Chunked/missing length would otherwise force a full read (authenticated DoS).
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader === null || lengthHeader.trim() === "") {
    return json(
      {
        ok: false,
        error: "content_length_required",
        message: "Content-Length header is required for Senate vote menu uploads.",
      },
      { status: 411, headers: PIPELINE_ADMIN_HEADERS }
    );
  }
  const declaredLength = Number.parseInt(lengthHeader, 10);
  if (!Number.isFinite(declaredLength) || declaredLength < 0) {
    return json(
      { ok: false, error: "invalid_content_length", message: "Content-Length must be a non-negative integer." },
      { status: 400, headers: PIPELINE_ADMIN_HEADERS }
    );
  }
  if (declaredLength > SENATE_VOTE_MENU_MAX_BYTES) {
    return payloadTooLarge();
  }

  const contentType = request.headers.get("content-type") ?? "";
  let xml = "";
  try {
    if (contentType.includes("application/json")) {
      const body = (await request.json()) as { xml?: unknown };
      if (typeof body.xml === "string") xml = body.xml;
    } else {
      xml = await request.text();
    }
  } catch {
    return json(
      { ok: false, error: "invalid_body", message: "Could not read request body." },
      { status: 400, headers: PIPELINE_ADMIN_HEADERS }
    );
  }

  // Defense in depth if Content-Length was understated.
  if (new TextEncoder().encode(xml).byteLength > SENATE_VOTE_MENU_MAX_BYTES) {
    return payloadTooLarge();
  }

  const congress = congressNumber(env);
  const session = sessionNumber(env);
  if (!isSenateVoteMenuXml(xml, { congress, session })) {
    return json(
      {
        ok: false,
        error: "invalid_senate_vote_menu",
        message:
          "Body must be Senate LIS vote_menu XML for this Worker's congress/session (vote_summary with vote_number rows).",
      },
      { status: 400, headers: PIPELINE_ADMIN_HEADERS }
    );
  }

  const runFeed = url.searchParams.get("run_feed") === "1";
  return handlePipelineRoute(
    request,
    env,
    json,
    async () => {
      const fetchedAt = await writeSenateVoteMenuCache(env.DB, congress, session, xml);
      if (!runFeed) {
        return { congress, session, fetched_at: fetchedAt, run_feed: false };
      }
      const feed = await runFeedWithMemberVotes(env, { trigger: "admin" });
      return { congress, session, fetched_at: fetchedAt, run_feed: true, feed };
    },
    ctx
  );
}

const PIPELINE_ROUTES: Record<string, (ctx: RouteContext) => Promise<object>> = {
  "/__pipeline/run/feed": ({ env }) => runFeedWithMemberVotes(env, { trigger: "admin" }),
  "/__pipeline/run/digest-refresh": ({ env, url }) => {
    const bills = parseDigestRefreshRequest(url, env);
    return runDigestRefreshPipeline(env, bills);
  },
  "/__pipeline/run/session-backfill": ({ env }) => runSessionBackfillPipeline(env),
  "/__pipeline/run/member-votes": ({ env }) => runMemberVotesPipeline(env),
  "/__pipeline/run/members-roster": ({ env }) => runMembersRosterPipeline(env),
  "/__pipeline/run/disclosures": ({ env }) => runDisclosuresPipeline(env),
  "/__pipeline/run/executive-posts": ({ env }) =>
    runExecutivePostsPipeline(env, { trigger: "admin" }),
  "/__pipeline/run/committee-meetings": ({ env }) => runCommitteeMeetings(env),
  "/__pipeline/run/process-backfill": ({ env }) => runProcessBackfillPipeline(env),
  "/__pipeline/run/process-refresh": ({ env }) => refreshBillProcessQueue(env),
  // One-time repair of laws stored by an earlier parser. Dry run unless ?apply=1; ?limit= per call (default 40, max 200).
  "/__pipeline/run/lifecycle-recheck": ({ env, url }) => {
    const requested = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, 200) : 40;
    return recheckStoredLaws(env, { limit, apply: url.searchParams.get("apply") === "1", trigger: "admin" });
  },
  // Summaries for older bills. Dry run unless ?apply=1: ?scope=site (bills on the site, queued now) or
  // ?scope=congress (every bill of the Congress, walked by the hourly sweep). Returns counts and estimated cost.
  "/__pipeline/run/summary-backfill": ({ env, url }) => {
    const scope = url.searchParams.get("scope") === "congress" ? "congress" : "site";
    const limit = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
    return runSummaryBackfill(env, {
      scope,
      apply: url.searchParams.get("apply") === "1",
      ...(Number.isFinite(limit) && limit > 0 ? { limit } : {}),
    });
  },
  // Clears the headline backlog faster than the hourly sweep; ?limit= up to the admin cap.
  "/__pipeline/run/summary-sweep": ({ env, url }) => {
    const requested = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
    const limit = Number.isFinite(requested) && requested > 0
      ? Math.min(requested, DIGEST_SWEEP_ADMIN_MAX_BILLS)
      : DIGEST_SWEEP_ADMIN_MAX_BILLS;
    return runSummarySweep(env, { rewrites: limit, batchBills: limit });
  },
};

const GET_ROUTES: Record<string, (ctx: RouteContext) => Promise<Response>> = {
  "/health": ({ env, json }) => healthResponse(env, json),
  "/debug/ingest.json": ({ env, json }) => ingestMonitorResponse(env, json),
  "/feed/latest.json": async ({ env, url, json }) => {
    const chamber = parseOptionalParam(
      url.searchParams.get("chamber"),
      parseChamber,
      "chamber must be House or Senate"
    );
    if (!chamber.ok) {
      return json({ error: "bad_request", message: chamber.message }, { status: 400 });
    }
    const state = parseOptionalParam(
      url.searchParams.get("state"),
      parseFeedStateParam,
      "state must be a 2-letter US state, DC, or territory code"
    );
    if (!state.ok) {
      return json({ error: "bad_request", message: state.message }, { status: 400 });
    }
    const sponsorChamber = parseOptionalParam(
      url.searchParams.get("sponsor_chamber"),
      parseChamber,
      "sponsor_chamber must be House or Senate"
    );
    if (!sponsorChamber.ok) {
      return json({ error: "bad_request", message: sponsorChamber.message }, { status: 400 });
    }
    const party = parseOptionalParam(
      url.searchParams.get("party"),
      parseFeedPartyParam,
      "party must be D, R, or I"
    );
    if (!party.ok) {
      return json({ error: "bad_request", message: party.message }, { status: 400 });
    }
    const sponsor = parseOptionalParam(
      url.searchParams.get("sponsor"),
      parseSponsorBioguideParam,
      "sponsor must be a bioguide id (or LOCAL seed id)"
    );
    if (!sponsor.ok) {
      return json({ error: "bad_request", message: sponsor.message }, { status: 400 });
    }

    // Exact sponsor wins over free-text name (mirrors web URL writer).
    const sponsorQ = sponsor.value
      ? undefined
      : normalizeSponsorNameQuery(url.searchParams.get("sponsor_q"));
    const policy = normalizePolicyFilter(url.searchParams.get("policy"));

    try {
      const limit = parseFeedLimit(url);
      const offset = parseFeedOffset(url, limit);
      const feed = await buildFeedPage(env, {
        limit,
        offset,
        chamber: chamber.value,
        state: state.value,
        sponsorChamber: sponsorChamber.value,
        sponsor: sponsor.value,
        sponsorQ,
        party: party.value,
        policy,
      });
      return json(feed, {
        status: 200,
        headers: { "Cache-Control": cacheLatest },
      });
    } catch (err: unknown) {
      console.error("feed_route_error", err);
      return json({ error: "feed_error", message: "feed unavailable" }, { status: 500 });
    }
  },
  // Bills the site has a summary of, by keyword or bill number. D1 only.
  "/search/bills.json": async ({ env, url, json }) => {
    try {
      const body = await searchBills(env, url.searchParams.get("q"));
      return json(body, { status: 200, headers: { "Cache-Control": cacheLatest } });
    } catch (err: unknown) {
      console.error("search_route_error", err);
      return json({ error: "search_error", message: "search unavailable" }, { status: 500 });
    }
  },
  // Committee hearings and meetings: today, upcoming and past. D1 only.
  "/schedule/meetings.json": async ({ env, url, json }) => {
    const requested = Number.parseInt(url.searchParams.get("past_offset") ?? "", 10);
    const pastOffset = Number.isFinite(requested) && requested > 0 ? requested : 0;
    try {
      const body = await buildSchedule(env, { pastOffset });
      return json(body, { status: 200, headers: { "Cache-Control": cacheLatest } });
    } catch (err: unknown) {
      console.error("schedule_route_error", err);
      return json({ error: "schedule_error", message: "schedule unavailable" }, { status: 500 });
    }
  },
  // One bill by id, in the feed or not. Reads only: never writes D1, queues a summary, or calls a model.
  "/feed/bill.json": async ({ env, url, json, ctx }) => {
    const ref = parseBillQueryParam(url.searchParams.get("bill"));
    if (!ref) {
      return json(
        { error: "bad_request", message: "bill must look like 119-hr-1" },
        { status: 400 }
      );
    }
    const noStore = { headers: { "Cache-Control": cacheNoStore } };
    try {
      const found = await lookupBill(env, ref, { origin: url.origin, liveTimeoutMs: BILL_LIVE_TIMEOUT_MS, ctx });
      if (found.status === "not_found") {
        return json({ error: "not_found", message: "Congress.gov has no such bill" }, { status: 404, ...noStore });
      }
      if (found.status === "unavailable") {
        return json({ error: "bill_unavailable", message: "Congress.gov did not answer" }, { status: 503, ...noStore });
      }
      const body: BillResponse = { item: found.item, status_checked: found.status_checked };
      return json(body, {
        status: 200,
        headers: { "Cache-Control": found.status_checked ? cacheLatest : cacheNoStore },
      });
    } catch (err: unknown) {
      console.error("bill_route_error", err);
      return json({ error: "bill_error", message: "bill unavailable" }, { status: 500, ...noStore });
    }
  },
  "/executive/alerts.json": async ({ env, json }) => {
    try {
      const alerts = await buildExecutiveAlerts(env);
      return json(alerts, {
        status: 200,
        headers: { "Cache-Control": cacheLatest },
      });
    } catch {
      return json({ error: "executive_error", message: "executive alerts unavailable" }, { status: 500 });
    }
  },
  "/feed/vote-defectors.json": async ({ env, url, json }) => {
    const chamber = parseChamber(url.searchParams.get("chamber"));
    const rollCongress = Number.parseInt(url.searchParams.get("congress") ?? "", 10);
    const rollSession = Number.parseInt(url.searchParams.get("session") ?? "", 10);
    const rollNumber = parseRollNumber(url.searchParams.get("roll_number"));
    if (!chamber || !Number.isFinite(rollCongress) || !Number.isFinite(rollSession) || rollNumber === null) {
      return json(
        {
          error: "bad_request",
          message: "chamber, congress, session, and roll_number are required",
        },
        { status: 400 }
      );
    }
    try {
      const { defectors, party_splits, member_votes_available } = await computeRollDefectors(
        env.DB,
        {
          chamber,
          congress: rollCongress,
          session: rollSession,
          roll_number: rollNumber,
        }
      );
      const body: VoteDefectorsResponse = {
        chamber,
        congress: rollCongress,
        session: rollSession,
        roll_number: rollNumber,
        defectors,
        party_splits,
        member_votes_available,
        as_of: new Date().toISOString(),
      };
      return json(body, {
        status: 200,
        headers: { "Cache-Control": cacheLatest },
      });
    } catch {
      return json({ error: "feed_error", message: "vote defectors unavailable" }, { status: 500 });
    }
  },
  "/stats/session.json": ({ env, json }) => {
    const congress = congressNumber(env);
    const session = sessionNumber(env);
    const asOf = new Date().toISOString();
    return handleStatsJson(
      json,
      async (): Promise<SessionStatsResponse> => {
        const stats = await buildSessionStats(env.DB, congress, session);
        return { congress, session, ...stats, as_of: asOf };
      },
      "session stats unavailable"
    );
  },
  "/stats/tightness.json": ({ env, json }) => {
    const congress = congressNumber(env);
    const session = sessionNumber(env);
    const asOf = new Date().toISOString();
    return handleStatsJson(
      json,
      async (): Promise<TightnessStatsResponse> =>
        buildTightnessStats(env, congress, session, asOf),
      "tightness stats unavailable"
    );
  },
  "/stats/defectors.json": ({ env, url, json }) => {
    const congress = congressNumber(env);
    const session = sessionNumber(env);
    const asOf = new Date().toISOString();
    const chamber = parseChamber(url.searchParams.get("chamber"));
    if (!chamber) {
      return Promise.resolve(
        json({ error: "bad_request", message: "chamber must be House or Senate" }, { status: 400 })
      );
    }
    const limit = parseStatsLimit(url);
    return handleStatsJson(
      json,
      async (): Promise<DefectorsResponse> => {
        const defectors = await computeDefectors(env.DB, congress, session, chamber, limit);
        return { chamber, congress, session, defectors, as_of: asOf };
      },
      "defectors unavailable"
    );
  },
  "/stats/members.json": async ({ env, url, json }) => {
    const q = normalizeSponsorNameQuery(url.searchParams.get("q")) ?? "";
    const chamber = parseOptionalParam(
      url.searchParams.get("chamber"),
      parseChamber,
      "chamber must be House or Senate"
    );
    if (!chamber.ok) {
      return json({ error: "bad_request", message: chamber.message }, { status: 400 });
    }
    const state = parseOptionalParam(
      url.searchParams.get("state"),
      parseFeedStateParam,
      "state must be a 2-letter US state, DC, or territory code"
    );
    if (!state.ok) {
      return json({ error: "bad_request", message: state.message }, { status: 400 });
    }
    const limit = Math.min(
      MEMBER_SEARCH_MAX_LIMIT,
      Math.max(
        1,
        Number.parseInt(
          url.searchParams.get("limit") ?? String(MEMBER_SEARCH_DEFAULT_LIMIT),
          10
        ) || MEMBER_SEARCH_DEFAULT_LIMIT
      )
    );
    return handleStatsJson(
      json,
      async (): Promise<MembersSearchResponse> => {
        const items = await searchMembers(env.DB, {
          q,
          chamber: chamber.value,
          state: state.value,
          limit,
        });
        return { items, q, limit };
      },
      "member search unavailable"
    );
  },
  "/stats/policy-areas.json": ({ env, json }) =>
    handleStatsJson(
      json,
      async (): Promise<PolicyAreasResponse> => {
        const items = await listPolicyAreas(env.DB);
        return { items };
      },
      "policy areas unavailable"
    ),
  "/stats/member.json": async ({ env, url, json }) => {
    const congress = congressNumber(env);
    const session = sessionNumber(env);
    const bioguideId =
      url.searchParams.get("bioguide_id")?.trim() ||
      url.searchParams.get("bioguide")?.trim() ||
      "";
    if (!bioguideId) {
      return json(
        { error: "bad_request", message: "bioguide or bioguide_id is required" },
        { status: 400 }
      );
    }
    try {
      const profile = await buildMemberProfile(env.DB, congress, session, bioguideId);
      if (!profile) {
        return json(
          { error: "not_found", message: "member not found" },
          { status: 404, headers: { "Cache-Control": cacheNoStore } }
        );
      }
      return json(profile satisfies MemberProfileResponse, {
        status: 200,
        headers: { "Cache-Control": cacheLatest },
      });
    } catch (err: unknown) {
      console.error("member_route_error", err);
      return json(
        { error: "stats_error", message: "member profile unavailable" },
        { status: 500, headers: { "Cache-Control": cacheNoStore } }
      );
    }
  },
  "/stats/portfolios.json": ({ env, url, json }) => {
    const congress = congressNumber(env);
    const session = sessionNumber(env);
    const asOf = new Date().toISOString();
    const chamber = parseChamber(url.searchParams.get("chamber"));
    if (!chamber) {
      return Promise.resolve(
        json({ error: "bad_request", message: "chamber must be House or Senate" }, { status: 400 })
      );
    }
    const limit = parseStatsLimit(url);
    return handleStatsJson(
      json,
      async (): Promise<PortfoliosResponse> => {
        const movers = await buildPortfolioMovers(env.DB, chamber, limit);
        return { chamber, congress, session, ...movers, as_of: asOf };
      },
      "portfolio stats unavailable"
    );
  },
  "/stats/recent-laws.json": ({ env, url, json }) => {
    const congress = congressNumber(env);
    const session = sessionNumber(env);
    const asOf = new Date().toISOString();
    const limit = parseStatsLimit(url, 5, 10);
    return handleStatsJson(
      json,
      async (): Promise<RecentLawsResponse> => buildRecentLaws(env, congress, session, limit, asOf),
      "recent laws unavailable"
    );
  },
  "/stats/recent-confirmations.json": ({ env, url, json }) => {
    const congress = congressNumber(env);
    const session = sessionNumber(env);
    const asOf = new Date().toISOString();
    const limit = parseStatsLimit(url, 5, 10);
    return handleStatsJson(
      json,
      async (): Promise<RecentConfirmationsResponse> =>
        buildRecentConfirmations(env, congress, session, limit, asOf),
      "recent confirmations unavailable"
    );
  },
};

/**
 * Public read API: /health, /feed/*, /search/*, /schedule/*, /stats/*.
 * Admin: POST /__pipeline/run/*
 */
export async function handlePublicFetch(
  request: Request,
  env: Env,
  ctx?: Pick<ExecutionContext, "waitUntil">
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const corsHeaders = buildCorsHeaders(env, request.headers.get("Origin"));
  const json: JsonFn = (body, init) => buildJsonResponse(body, corsHeaders, init);
  const notFound = (path: string) =>
    json({ error: "not_found", message: "Resource not found", path }, { status: 404 });
  const routeCtx: RouteContext = { request, env, url, json, ctx };

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (pathname === "/__pipeline/purge-cache") {
    return handlePurgeCacheRoute(request, env, json);
  }

  if (pathname === "/__pipeline/senate-vote-menu") {
    return handleSenateVoteMenuRoute(request, env, url, json, ctx);
  }

  const pipeline = PIPELINE_ROUTES[pathname];
  if (pipeline) {
    return handlePipelineRoute(request, env, json, () => pipeline(routeCtx), ctx);
  }

  if (request.method !== "GET") {
    return json({ error: "method_not_allowed", message: "Only GET requests are allowed" }, { status: 405 });
  }

  const getRoute = GET_ROUTES[pathname];
  if (getRoute) {
    return getRoute(routeCtx);
  }

  if (parseOgImagePath(pathname)) {
    return handleOgImageRoute({ request, env, url, ctx });
  }

  if (env.ASSETS && !isApiPath(pathname)) {
    const rewritten = await tryRewriteBillOg(request, env, ctx);
    if (rewritten) return rewritten;
    return env.ASSETS.fetch(request);
  }

  return notFound(pathname);
}

const API_PATH_PREFIXES = [
  "/health",
  "/debug/",
  "/feed/",
  "/search/",
  "/schedule/",
  "/stats/",
  "/executive/",
  "/share/",
  "/og/",
  "/__pipeline/",
];

function isApiPath(pathname: string): boolean {
  return API_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

/** HTTP entry for the unified worker. */
export async function handleFetch(
  request: Request,
  env: Env,
  ctx?: ExecutionContext
): Promise<Response> {
  return handlePublicFetch(request, env, ctx);
}
