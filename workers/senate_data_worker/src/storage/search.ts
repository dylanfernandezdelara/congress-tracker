/**
 * Keyword search over the bills the site has a summary of: our plain-English one, or the official CRS one.
 *
 * A plain scan, no full-text index: 2,658 bills take about 140 ms in production D1 (2026-12-24), and D1 cannot export a
 * database that holds FTS tables, which `npm run sync:preview-db` needs. Revisit if the table grows tenfold.
 *
 * Results carry no status or votes. D1 does not know the current status of most bills outside the feed (see
 * storage/bill.ts), so the page opens a result through `/feed/bill.json` instead of showing a stale one here.
 */
import type { SearchResponse, SearchResult } from "../../../../shared/feed-api-types";
import { congressNumber, type Env } from "../config";
import { SEARCH_MAX_RESULTS, SEARCH_QUERY_MAX_LENGTH } from "../constants";
import { DIGEST_SOURCE_TITLE_FALLBACK, parseStoredDigest, type DigestRow } from "../d1/digests";
import { ensureSchema } from "../d1/schema";
import { normalizeBillType } from "../sources/bill-type";
import { parseBillQuery } from "../sources/parse-bill-query";

const MAX_TERMS = 6;
const STOPWORDS = new Set(
  "a an and are about as at bill bills by do does for from how in into is it law laws of on or that the their this to what which who will with would".split(" ")
);

/** The summary fields searched, as they are stored in `digest_json`. Change with the summary format. */
const SUMMARY_JSON_PATHS = ["$.what_it_does", "$.key_points", "$.who_it_affects", "$.inside"];

/** "taxes" → "tax", "families" → "famil", "veterans" → "veteran": terms match word starts, so this finds both forms. */
function dropPlural(word: string): string {
  if (word.length < 4 || word.endsWith("ss")) return word;
  return word.replace(/ies$|(?<=x|ch|sh|ss)es$|s$/, "");
}

/** The words of the query worth looking for. */
export function searchTerms(query: string): string[] {
  const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const useful = words.filter((word) => word.length > 1 && !STOPWORDS.has(word));
  return [...new Set(useful.length > 0 ? useful.map(dropPlural) : words)].slice(0, MAX_TERMS);
}

/** Punctuation to spaces and a space at both ends, so ` word` means "a word starts here". */
function wordsSql(expression: string): string {
  const separators = [`'"'`, "'('", "')'", "'-'", "'/'", "','", "'.'", "';'", "':'", "'’'", "'“'", "'”'", "char(10)"];
  const spaced = separators.reduce((sql, separator) => `replace(${sql}, ${separator}, ' ')`, expression);
  return `' ' || lower(${spaced}) || ' '`;
}

const DIGEST_JSON = "CASE WHEN json_valid(d.digest_json) THEN d.digest_json END";
const jsonText = (path: string) => `COALESCE(json_extract(${DIGEST_JSON}, '${path}'), '')`;

/** Bills with something to read: a written summary, or CRS text behind a title-only placeholder. */
const HAS_SUMMARY_SQL = `(
  COALESCE(TRIM(d.raw_summary_text), '') <> ''
  OR (${jsonText("$.what_it_does")} <> '' AND ${jsonText("$.source")} <> '${DIGEST_SOURCE_TITLE_FALLBACK}')
)`;

export function searchSql(terms: string[]): { sql: string; binds: string[] } {
  // One or two letters ("AI", "VA") must be the whole word; longer terms may start one ("tax" finds "taxation").
  const binds = terms.map((term) => (term.length < 3 ? ` ${term} ` : ` ${term}`));
  const has = (field: string, i: number) => `instr(${field}, ?${i + 1}) > 0`;
  const matched = terms
    .map((_, i) => `(${["head", "topic", "body", "crs"].map((f) => has(f, i)).join(" OR ")})`)
    .join(" + ");
  const score = terms
    .map((_, i) => `(${has("head", i)}) * 8 + (${has("topic", i)}) * 4 + (${has("body", i)}) * 3 + (${has("crs", i)})`)
    .join(" + ");
  return {
    // Three or more words: a bill may miss one of them, so a full sentence still finds something.
    sql: `WITH text AS MATERIALIZED (
  SELECT d.congress, d.bill_type, d.number, d.updated_at,
    ${wordsSql(`COALESCE(d.title, '') || ' ' || ${jsonText("$.headline")}`)} AS head,
    ${wordsSql("COALESCE(d.policy_area, '')")} AS topic,
    ${wordsSql(SUMMARY_JSON_PATHS.map(jsonText).join(" || ' ' || "))} AS body,
    ${wordsSql("COALESCE(d.raw_summary_text, '')")} AS crs
  FROM bill_digests d
  WHERE ${HAS_SUMMARY_SQL}
), ranked AS MATERIALIZED (
  SELECT congress, bill_type, number, updated_at, ${matched} AS matched, ${score} AS score FROM text
)
SELECT d.congress, d.bill_type, d.number, d.title, d.policy_area, d.raw_summary_text, d.digest_json
FROM ranked r
JOIN bill_digests d ON d.congress = r.congress AND d.bill_type = r.bill_type AND d.number = r.number
WHERE r.matched >= ${terms.length < 3 ? terms.length : terms.length - 1}
ORDER BY r.score + 4 * EXISTS (
    SELECT 1 FROM votes v
    WHERE v.is_passage = 1 AND v.bill_congress = r.congress AND v.bill_type = r.bill_type AND v.bill_number = r.number
  ) DESC, r.updated_at DESC
LIMIT ${SEARCH_MAX_RESULTS + 1}`,
    binds,
  };
}

function toResult(row: DigestRow): SearchResult {
  const digest = parseStoredDigest(row.digest_json);
  return {
    bill: { congress: row.congress, type: normalizeBillType(row.bill_type), number: row.number, title: row.title },
    policy_area: row.policy_area,
    digest,
    // Sent only when it is what the reader will see: the full record loads when a result is opened.
    raw_summary_text: digest ? null : row.raw_summary_text,
  };
}

export async function searchBills(env: Env, rawQuery: string | null): Promise<SearchResponse> {
  await ensureSchema(env.DB);
  const q = (rawQuery ?? "").trim().slice(0, SEARCH_QUERY_MAX_LENGTH);

  // "hr 3000": that bill, in this Congress, whether or not D1 has it, then any earlier Congress's bill we have.
  const ref = parseBillQuery(q, congressNumber(env));
  if (ref) {
    const { results } = await env.DB.prepare(
      `SELECT congress, bill_type, number, title, policy_area, raw_summary_text, digest_json
       FROM bill_digests WHERE UPPER(bill_type) = ?1 AND number = ?2 ORDER BY congress DESC`
    )
      .bind(ref.type, ref.number)
      .all<DigestRow>();
    const stored = (results ?? []).map(toResult);
    const current: SearchResult = stored.find((item) => item.bill.congress === ref.congress) ?? {
      bill: { ...ref, title: null },
      policy_area: null,
      digest: null,
      raw_summary_text: null,
    };
    return { q, is_bill_number: true, items: [current, ...stored.filter((item) => item !== current)], has_more: false };
  }

  const terms = searchTerms(q);
  if (terms.length === 0) return { q, is_bill_number: false, items: [], has_more: false };
  const { sql, binds } = searchSql(terms);
  const { results } = await env.DB.prepare(sql).bind(...binds).all<DigestRow>();
  const rows = results ?? [];
  return {
    q,
    is_bill_number: false,
    items: rows.slice(0, SEARCH_MAX_RESULTS).map(toResult),
    has_more: rows.length > SEARCH_MAX_RESULTS,
  };
}
