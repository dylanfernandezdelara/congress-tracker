import { originBillTypesSqlList } from "../../../../shared/bill-id";
import {
  partySqlAliases,
  type FeedChamberFilter,
  type FeedPartyFilter,
} from "../../../../shared/feed-filter-params";

/** Escape `\`, `%`, and `_` so LIKE matches them literally under ESCAPE '\'. */
export function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

export type FeedFilterOptions = {
  /**
   * Passage-vote chamber, or originating chamber for intro-only bills
   * (no passage votes yet).
   */
  chamber?: FeedChamberFilter;
  /** Two-letter primary-sponsor state code. */
  state?: string;
  /** Chamber of the primary sponsor (via members join). */
  sponsorChamber?: FeedChamberFilter;
  /** Exact primary-sponsor bioguide (or LOCAL seed id). */
  sponsor?: string;
  /** Case-insensitive substring on sponsor / member name. */
  sponsorQ?: string;
  /** Primary-sponsor party (D/R/I). */
  party?: FeedPartyFilter;
  /** Exact digest policy_area. */
  policy?: string;
};

/**
 * WHERE clause fragments for selectFeedBills / countFeedBills.
 * Filters combine with AND. Sponsor facets share one EXISTS so they apply to
 * the same primary sponsor.
 */
export function buildFeedFilterClause(options: FeedFilterOptions = {}): {
  sql: string;
  binds: Array<string | number>;
} {
  const clauses: string[] = [];
  const binds: Array<string | number> = [];

  if (options.chamber) {
    const originTypes = originBillTypesSqlList(options.chamber);
    // Passage-vote chamber, or intro-arm rows that originated in that chamber.
    clauses.push(`(
         EXISTS (
           SELECT 1 FROM votes v
           WHERE v.is_passage = 1
             AND v.chamber = ?
             AND v.bill_congress = combined.bill_congress
             AND UPPER(v.bill_type) = combined.bill_type
             AND v.bill_number = combined.bill_number
         )
         OR (
           combined.source = 'intro'
           AND combined.bill_type IN ${originTypes}
         )
       )`);
    binds.push(options.chamber);
  }

  const sponsorConditions: string[] = [];
  const sponsorBinds: Array<string | number> = [];
  let needsMemberJoin = false;

  if (options.state) {
    sponsorConditions.push("s.state = ?");
    sponsorBinds.push(options.state);
  }

  if (options.sponsorChamber) {
    needsMemberJoin = true;
    sponsorConditions.push("m.chamber = ?");
    sponsorBinds.push(options.sponsorChamber);
  }

  if (options.sponsor) {
    sponsorConditions.push("s.bioguide_id = ?");
    sponsorBinds.push(options.sponsor);
  }

  if (options.sponsorQ) {
    needsMemberJoin = true;
    const substring = `%${escapeLikePattern(options.sponsorQ.toLowerCase())}%`;
    sponsorConditions.push(`(
            (s.full_name IS NOT NULL AND LOWER(s.full_name) LIKE ? ESCAPE '\\')
            OR (m.name IS NOT NULL AND LOWER(m.name) LIKE ? ESCAPE '\\')
          )`);
    sponsorBinds.push(substring, substring);
  }

  if (options.party) {
    needsMemberJoin = true;
    const aliases = partySqlAliases(options.party);
    const placeholders = aliases.map(() => "?").join(", ");
    sponsorConditions.push(
      `UPPER(TRIM(COALESCE(NULLIF(m.party, ''), s.party, ''))) IN (${placeholders})`
    );
    sponsorBinds.push(...aliases);
  }

  if (sponsorConditions.length > 0) {
    const joinSql = needsMemberJoin
      ? "LEFT JOIN members m ON m.bioguide_id = s.bioguide_id"
      : "";
    clauses.push(`EXISTS (
         SELECT 1 FROM bill_sponsors s
         ${joinSql}
         WHERE s.is_primary = 1
           AND s.congress = combined.bill_congress
           AND UPPER(s.bill_type) = combined.bill_type
           AND s.bill_number = combined.bill_number
           AND ${sponsorConditions.join("\n           AND ")}
       )`);
    binds.push(...sponsorBinds);
  }

  if (options.policy) {
    clauses.push(`EXISTS (
         SELECT 1 FROM bill_digests d
         WHERE d.congress = combined.bill_congress
           AND UPPER(d.bill_type) = combined.bill_type
           AND d.number = combined.bill_number
           AND d.policy_area = ?
       )`);
    binds.push(options.policy);
  }

  return {
    sql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    binds,
  };
}
