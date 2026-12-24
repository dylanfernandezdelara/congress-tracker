import type { BillDigestContent } from "../../../../shared/digest-api-types";
import { ensureSchema } from "./schema";
import { normalizeBillType } from "../sources/bill-type";

export type { BillDigestContent };

/**
 * Marker on a digest built deterministically from bill metadata because the
 * OpenRouter rewrite returned nothing (or the run's rewrite budget was spent).
 * Stored in `digest_json` only; `parseStoredDigest` strips it so the public
 * feed contract stays `BillDigestContent`.
 */
export const DIGEST_SOURCE_TITLE_FALLBACK = "title_fallback";

/** How a summary was made. Worker-only: stripped from the public feed like the fallback marker. */
export interface DigestGenerator {
  /** OpenRouter model id. */
  model: string;
  /** Prompt version (digest/prompt.ts PROMPT_VERSION). */
  prompt_version: string;
  /** "new": first summary of a bill (Luna, batch). "rewrite": a bill that matters, rewritten by Sonnet. */
  tier: "new" | "rewrite";
  /** Bill text version the summary read, or null when written from the CRS summary or title. */
  text_version: string | null;
  /** Hash of everything the summary was written from; unchanged inputs are never re-summarized. */
  fingerprint: string;
  /** Written part by part (a bill too long for one pass). */
  long: boolean;
  /** AI Gateway log of the call that wrote it (normal API calls through the gateway only). */
  gateway_log_id?: string;
  /** Pre-store check warnings (not blocking), kept for the evals. */
  warnings?: string[];
  /**
   * The facts the model was given, minus the bill and CRS text (both re-fetchable from Congress.gov by the versions
   * named here). Lets a summary be traced to its sources and the evals rerun on exactly what production sent.
   */
  inputs?: DigestInputsRecord;
  generated_at: string;
}

export interface DigestInputsRecord {
  title: string | null;
  sponsor: string | null;
  status: { stage: string; label: string };
  votes: Array<{ chamber: string; vote_date: string | null; result: string; yeas: number | null; nays: number | null; how?: string }>;
  committees: string[];
  policy_area: string | null;
  text_version: { type: string; date: string | null } | null;
  crs_version: string | null;
  basis: "text" | "crs" | "title_only";
}

/** `digest_json` shape: public content plus worker-only markers. */
export interface StoredBillDigest extends BillDigestContent {
  source?: typeof DIGEST_SOURCE_TITLE_FALLBACK;
  generator?: DigestGenerator;
}

function parseStoredDigestJson(json: string | null): StoredBillDigest | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as StoredBillDigest;
    if (!parsed.headline || !parsed.what_it_does) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseStoredDigest(json: string | null): BillDigestContent | null {
  const parsed = parseStoredDigestJson(json);
  if (!parsed) return null;
  const { source: _source, generator: _generator, ...content } = parsed;
  return content;
}

export function isTitleFallbackDigest(json: string | null): boolean {
  return parseStoredDigestJson(json)?.source === DIGEST_SOURCE_TITLE_FALLBACK;
}

export interface DigestRow {
  congress: number;
  bill_type: string;
  number: number;
  title: string | null;
  policy_area: string | null;
  raw_summary_text: string | null;
  digest_json: string | null;
}

export async function upsertDigest(
  db: D1Database,
  params: {
    congress: number;
    billType: string;
    number: number;
    title: string | null;
    policyArea: string | null;
    rawSummaryText: string | null;
    digest: StoredBillDigest | null;
    /** When digest is null, keep this JSON instead of tombstoning the row. */
    preserveDigestJson?: string | null;
  }
): Promise<void> {
  await ensureSchema(db);
  const now = new Date().toISOString();
  const digestJson = params.digest
    ? JSON.stringify(params.digest)
    : (params.preserveDigestJson ?? null);
  await db
    .prepare(
      `INSERT INTO bill_digests (
        congress, bill_type, number, title, policy_area,
        raw_summary_text, digest_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(congress, bill_type, number) DO UPDATE SET
        title = excluded.title,
        policy_area = excluded.policy_area,
        raw_summary_text = excluded.raw_summary_text,
        digest_json = excluded.digest_json,
        updated_at = excluded.updated_at`
    )
    .bind(
      params.congress,
      normalizeBillType(params.billType),
      params.number,
      params.title,
      params.policyArea,
      params.rawSummaryText,
      digestJson,
      now,
      now
    )
    .run();
}

export async function getDigest(
  db: D1Database,
  congress: number,
  billType: string,
  number: number
): Promise<DigestRow | null> {
  await ensureSchema(db);
  return db
    .prepare(
      `SELECT congress, bill_type, number, title, policy_area, raw_summary_text, digest_json
       FROM bill_digests
       WHERE congress = ? AND UPPER(bill_type) = ? AND number = ?`
    )
    .bind(congress, normalizeBillType(billType), number)
    .first<DigestRow>();
}

export type DigestBillKey = {
  congress: number;
  billType: string;
  number: number;
};

export function digestMapKey(congress: number, billType: string, number: number): string {
  return `${congress}:${normalizeBillType(billType)}:${number}`;
}

/** D1 caps bound parameters; each bill uses 3 binds in the OR tuple query. */
const DIGEST_LOOKUP_CHUNK = 30;

/** Bulk-read digests keyed by `congress:TYPE:number`. */
export async function getDigestsForBills(
  db: D1Database,
  bills: DigestBillKey[]
): Promise<Map<string, DigestRow>> {
  await ensureSchema(db);
  const map = new Map<string, DigestRow>();
  if (bills.length === 0) return map;

  const unique = new Map<string, DigestBillKey>();
  for (const bill of bills) {
    unique.set(digestMapKey(bill.congress, bill.billType, bill.number), {
      congress: bill.congress,
      billType: normalizeBillType(bill.billType),
      number: bill.number,
    });
  }
  const list = [...unique.values()];

  for (let i = 0; i < list.length; i += DIGEST_LOOKUP_CHUNK) {
    const chunk = list.slice(i, i + DIGEST_LOOKUP_CHUNK);
    const clauses = chunk
      .map(() => "(congress = ? AND UPPER(bill_type) = ? AND number = ?)")
      .join(" OR ");
    const binds: Array<string | number> = [];
    for (const bill of chunk) {
      binds.push(bill.congress, bill.billType, bill.number);
    }
    const { results } = await db
      .prepare(
        `SELECT congress, bill_type, number, title, policy_area, raw_summary_text, digest_json
         FROM bill_digests
         WHERE ${clauses}`
      )
      .bind(...binds)
      .all<DigestRow>();

    for (const row of results ?? []) {
      map.set(digestMapKey(row.congress, row.bill_type, row.number), {
        ...row,
        bill_type: normalizeBillType(row.bill_type),
      });
    }
  }
  return map;
}

export async function selectDigestBillRefs(
  db: D1Database,
  congress: number,
  limit = 250
): Promise<Array<{ congress: number; type: string; number: number }>> {
  await ensureSchema(db);
  const { results } = await db
    .prepare(
      `SELECT congress, bill_type, number
       FROM bill_digests
       WHERE congress = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .bind(congress, limit)
    .all<{ congress: number; bill_type: string; number: number }>();
  return (results ?? []).map((row) => ({
    congress: row.congress,
    type: normalizeBillType(row.bill_type),
    number: row.number,
  }));
}

/** The generator record of a stored summary, or null for summaries written before v3. */
export function storedGenerator(json: string | null): DigestGenerator | null {
  return parseStoredDigestJson(json)?.generator ?? null;
}

/**
 * Whether a bill should be queued for a (better) summary: it has none from the current writer, or it matters now
 * and its summary is a first pass. Changed inputs are found by the hourly sweep's fingerprint check instead.
 */
export function wantsSummary(json: string | null, tier: DigestGenerator["tier"]): boolean {
  const generator = storedGenerator(json);
  if (!generator) return true;
  return tier === "rewrite" && generator.tier !== "rewrite" && !generator.long;
}
