/** Bump when adding DDL or one-shot migrations. */
export const SCHEMA_VERSION = 18;

const SCHEMA_VERSION_KEY = "schema_version";

export const SCHEMA_DDL = [
  `CREATE TABLE IF NOT EXISTS votes (
  chamber TEXT NOT NULL,
  congress INTEGER NOT NULL,
  session INTEGER NOT NULL,
  roll_number INTEGER NOT NULL,
  bill_congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  question TEXT NOT NULL,
  result TEXT NOT NULL,
  yeas INTEGER NOT NULL,
  nays INTEGER NOT NULL,
  vote_date TEXT NOT NULL,
  is_passage INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (chamber, congress, session, roll_number)
)`,
  `CREATE TABLE IF NOT EXISTS bill_digests (
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT,
  policy_area TEXT,
  raw_summary_text TEXT,
  digest_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (congress, bill_type, number)
)`,
  `CREATE TABLE IF NOT EXISTS members (
  bioguide_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  chamber TEXT NOT NULL,
  party TEXT,
  state TEXT,
  district INTEGER,
  updated_at TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS member_votes (
  chamber TEXT NOT NULL,
  congress INTEGER NOT NULL,
  session INTEGER NOT NULL,
  roll_number INTEGER NOT NULL,
  bioguide_id TEXT NOT NULL,
  position TEXT NOT NULL,
  PRIMARY KEY (chamber, congress, session, roll_number, bioguide_id)
)`,
  `CREATE TABLE IF NOT EXISTS member_session_stats (
  bioguide_id TEXT NOT NULL,
  congress INTEGER NOT NULL,
  session INTEGER NOT NULL,
  votes_cast INTEGER NOT NULL,
  yea_count INTEGER NOT NULL,
  nay_count INTEGER NOT NULL,
  cross_vote_count INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (bioguide_id, congress, session)
)`,
  `CREATE TABLE IF NOT EXISTS member_cross_votes (
  chamber TEXT NOT NULL,
  congress INTEGER NOT NULL,
  session INTEGER NOT NULL,
  roll_number INTEGER NOT NULL,
  bioguide_id TEXT NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  bill_congress INTEGER NOT NULL,
  vote_date TEXT NOT NULL,
  position TEXT NOT NULL,
  party_line TEXT NOT NULL,
  margin INTEGER NOT NULL,
  PRIMARY KEY (chamber, congress, session, roll_number, bioguide_id)
)`,
  `CREATE TABLE IF NOT EXISTS financial_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bioguide_id TEXT NOT NULL,
  ticker TEXT,
  asset_description TEXT,
  transaction_type TEXT NOT NULL,
  amount_min INTEGER,
  amount_max INTEGER,
  transaction_date TEXT NOT NULL,
  filed_date TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS portfolio_snapshots (
  bioguide_id TEXT NOT NULL,
  as_of_date TEXT NOT NULL,
  estimated_value_usd REAL,
  session_return_pct REAL NOT NULL,
  PRIMARY KEY (bioguide_id, as_of_date)
)`,
  `CREATE TABLE IF NOT EXISTS pipeline_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS notable_vote_blurbs (
  chamber TEXT NOT NULL,
  congress INTEGER NOT NULL,
  session INTEGER NOT NULL,
  roll_number INTEGER NOT NULL,
  why_it_matters TEXT NOT NULL,
  detection_method TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (chamber, congress, session, roll_number)
)`,
  `CREATE TABLE IF NOT EXISTS bill_text_changes (
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  summary_version TEXT,
  summary_version_date TEXT,
  latest_version TEXT,
  latest_version_date TEXT,
  added_json TEXT,
  more_added_count INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (congress, bill_type, bill_number)
)`,
  `CREATE TABLE IF NOT EXISTS bill_lifecycle (
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  introduced_date TEXT,
  presented_date TEXT,
  signed_date TEXT,
  vetoed_date TEXT,
  became_law_date TEXT,
  law_kind TEXT,
  public_law TEXT,
  latest_action_date TEXT,
  latest_action_text TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (congress, bill_type, bill_number)
)`,
  `CREATE TABLE IF NOT EXISTS executive_posts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  source_url TEXT NOT NULL,
  archive_url TEXT,
  summary TEXT,
  raw_json TEXT,
  ingested_at TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS executive_post_bills (
  post_id TEXT NOT NULL,
  bill_congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  link_method TEXT NOT NULL,
  role TEXT NOT NULL,
  confidence REAL NOT NULL,
  rationale TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (post_id, bill_congress, bill_type, bill_number),
  FOREIGN KEY (post_id) REFERENCES executive_posts(id)
)`,
  `CREATE INDEX IF NOT EXISTS idx_executive_posts_posted ON executive_posts (posted_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_executive_post_bills_bill ON executive_post_bills (bill_congress, bill_type, bill_number)`,
  `CREATE INDEX IF NOT EXISTS idx_votes_passage_date ON votes (is_passage, vote_date)`,
  `CREATE INDEX IF NOT EXISTS idx_votes_bill ON votes (bill_congress, bill_type, bill_number)`,
  `CREATE INDEX IF NOT EXISTS idx_votes_congress_session ON votes (congress, session, chamber)`,
  `CREATE INDEX IF NOT EXISTS idx_member_votes_roll ON member_votes (chamber, congress, session, roll_number)`,
  `CREATE INDEX IF NOT EXISTS idx_members_chamber ON members (chamber)`,
  `CREATE INDEX IF NOT EXISTS idx_financial_bioguide ON financial_transactions (bioguide_id)`,
  `CREATE INDEX IF NOT EXISTS idx_member_votes_bioguide ON member_votes (bioguide_id)`,
  `CREATE INDEX IF NOT EXISTS idx_member_session_stats_session ON member_session_stats (congress, session)`,
  `CREATE INDEX IF NOT EXISTS idx_member_cross_votes_bioguide ON member_cross_votes (bioguide_id, congress, session, vote_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_member_cross_votes_roll ON member_cross_votes (chamber, congress, session, roll_number)`,
  `CREATE TABLE IF NOT EXISTS nominations (
  congress INTEGER NOT NULL,
  nomination_number INTEGER NOT NULL,
  part_number INTEGER NOT NULL DEFAULT 0,
  citation TEXT NOT NULL,
  description TEXT,
  organization TEXT,
  position_title TEXT,
  nominees_json TEXT,
  received_date TEXT,
  raw_background_text TEXT,
  background_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (congress, nomination_number, part_number)
)`,
  `CREATE TABLE IF NOT EXISTS confirmation_votes (
  chamber TEXT NOT NULL,
  congress INTEGER NOT NULL,
  session INTEGER NOT NULL,
  roll_number INTEGER NOT NULL,
  nomination_congress INTEGER NOT NULL,
  nomination_number INTEGER NOT NULL,
  part_number INTEGER NOT NULL DEFAULT 0,
  question TEXT NOT NULL,
  result TEXT NOT NULL,
  yeas INTEGER NOT NULL,
  nays INTEGER NOT NULL,
  vote_date TEXT NOT NULL,
  PRIMARY KEY (chamber, congress, session, roll_number)
)`,
  `CREATE INDEX IF NOT EXISTS idx_confirmation_votes_date ON confirmation_votes (vote_date DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_confirmation_votes_nomination ON confirmation_votes (nomination_congress, nomination_number, part_number)`,
  `CREATE TABLE IF NOT EXISTS bill_sponsors (
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  bioguide_id TEXT NOT NULL,
  state TEXT NOT NULL,
  full_name TEXT,
  party TEXT,
  is_primary INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (congress, bill_type, bill_number, bioguide_id)
)`,
  `CREATE INDEX IF NOT EXISTS idx_bill_sponsors_state ON bill_sponsors (state, congress, bill_type, bill_number)`,
  `CREATE INDEX IF NOT EXISTS idx_bill_sponsors_bill ON bill_sponsors (congress, bill_type, bill_number)`,
  `CREATE INDEX IF NOT EXISTS idx_bill_sponsors_member ON bill_sponsors (bioguide_id, congress, is_primary)`,
  `CREATE TABLE IF NOT EXISTS bill_committee_events (
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  system_code TEXT NOT NULL,
  activity_key TEXT NOT NULL,
  activity_at TEXT NOT NULL,
  chamber TEXT NOT NULL,
  committee_name TEXT NOT NULL,
  parent_system_code TEXT,
  activity_raw TEXT NOT NULL,
  tally_text TEXT,
  PRIMARY KEY (congress, bill_type, bill_number, system_code, activity_key, activity_at)
)`,
  `CREATE INDEX IF NOT EXISTS idx_bill_committee_events_bill
    ON bill_committee_events (congress, bill_type, bill_number, activity_at)`,
  `CREATE INDEX IF NOT EXISTS idx_bill_committee_events_advance
    ON bill_committee_events (activity_key, activity_at DESC)`,
  `CREATE TABLE IF NOT EXISTS bill_floor_events (
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  action_key TEXT NOT NULL,
  action_at TEXT NOT NULL,
  chamber TEXT NOT NULL,
  label TEXT NOT NULL,
  raw_text TEXT NOT NULL,
  tally_text TEXT,
  PRIMARY KEY (congress, bill_type, bill_number, action_key, action_at, chamber)
)`,
  `CREATE INDEX IF NOT EXISTS idx_bill_floor_events_bill
    ON bill_floor_events (congress, bill_type, bill_number, action_at)`,
  `CREATE TABLE IF NOT EXISTS committee_roster (
  congress INTEGER NOT NULL,
  system_code TEXT NOT NULL,
  chamber TEXT NOT NULL,
  name TEXT NOT NULL,
  committee_type TEXT NOT NULL,
  parent_system_code TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (congress, system_code)
)`,
  `CREATE INDEX IF NOT EXISTS idx_committee_roster_chamber
    ON committee_roster (congress, chamber, parent_system_code)`,
  `CREATE TABLE IF NOT EXISTS process_refresh_queue (
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  bill_number INTEGER NOT NULL,
  queued_at TEXT NOT NULL,
  last_hydrated_at TEXT,
  PRIMARY KEY (congress, bill_type, bill_number)
)`,
  `CREATE INDEX IF NOT EXISTS idx_process_refresh_queue_pending
    ON process_refresh_queue (last_hydrated_at, queued_at)`,
  // Plain-language summary queue (digest/). A bill is queued when something it is summarized from may have
  // changed; the hourly sweep re-reads it, skips it if its fingerprint is unchanged, and otherwise writes a
  // summary now (Sonnet rewrites) or adds it to a Luna batch. `updated_at` doubles as the last check time.
  `CREATE TABLE IF NOT EXISTS digest_jobs (
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  number INTEGER NOT NULL,
  state TEXT NOT NULL,
  tier TEXT NOT NULL,
  batch_id TEXT,
  fingerprint TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  read_failures INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL DEFAULT 'live',
  last_error TEXT,
  queued_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (congress, bill_type, number)
)`,
  `CREATE INDEX IF NOT EXISTS idx_digest_jobs_state ON digest_jobs (state, queued_at)`,
  `CREATE INDEX IF NOT EXISTS idx_digest_jobs_batch ON digest_jobs (batch_id)`,
  // Reader feedback on a bill's summary ("Was this helpful?", "Report a mistake"), with the summary's generator so
  // feedback can be tied to a model and prompt version. client_hash is a per-day hash of the IP, for rate limits only.
  `CREATE TABLE IF NOT EXISTS digest_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  congress INTEGER NOT NULL,
  bill_type TEXT NOT NULL,
  number INTEGER NOT NULL,
  kind TEXT NOT NULL,
  note TEXT,
  headline TEXT,
  model TEXT,
  prompt_version TEXT,
  fingerprint TEXT,
  client_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS idx_digest_feedback_client ON digest_feedback (client_hash, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_digest_feedback_bill ON digest_feedback (congress, bill_type, number, created_at)`,
  `CREATE TABLE IF NOT EXISTS digest_batches (
  id TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  requests INTEGER NOT NULL,
  state TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  collected_at TEXT,
  cost REAL
)`,
  // Committee hearings and meetings from Congress.gov (pipeline/run-committee-meetings.ts). `day` is the calendar day in
  // Washington; `starts_at` is UTC, null when only the day is known; `bills_json` is the bills Congress.gov lists.
  `CREATE TABLE IF NOT EXISTS committee_meetings (
  congress INTEGER NOT NULL,
  event_id TEXT NOT NULL,
  chamber TEXT,
  day TEXT NOT NULL,
  starts_at TEXT,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  committees_json TEXT NOT NULL,
  location TEXT,
  bills_json TEXT NOT NULL,
  source_updated_at TEXT NOT NULL,
  PRIMARY KEY (congress, event_id)
)`,
  `CREATE INDEX IF NOT EXISTS idx_committee_meetings_day ON committee_meetings (day, starts_at)`,
  // Eval rounds run by the worker on demand (eval/run-eval.ts): a request names bills and candidate models; each
  // finished generation is one output row. Never read by the site.
  `CREATE TABLE IF NOT EXISTS eval_requests (
  id TEXT PRIMARY KEY,
  spec_json TEXT NOT NULL,
  cap_usd REAL NOT NULL,
  state TEXT NOT NULL,
  spent_usd REAL NOT NULL DEFAULT 0,
  lease_until TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
)`,
  `CREATE TABLE IF NOT EXISTS eval_outputs (
  request_id TEXT NOT NULL,
  item_key TEXT NOT NULL,
  bill_id TEXT NOT NULL,
  candidate TEXT NOT NULL,
  run INTEGER NOT NULL,
  model TEXT NOT NULL,
  state TEXT NOT NULL,
  content TEXT,
  summary_json TEXT,
  blocking_json TEXT,
  warnings_json TEXT,
  cost REAL NOT NULL DEFAULT 0,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  inputs_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (request_id, item_key)
)`,
];

/**
 * One-shot data migrations keyed by the schema version they introduce.
 * DDL stays in SCHEMA_DDL (IF NOT EXISTS); destructive/cleanup SQL lives here.
 * Dedup DELETE must run before the unique index is created.
 */
export const SCHEMA_MIGRATIONS: ReadonlyArray<{ toVersion: number; statements: string[] }> = [
  {
    toVersion: 1,
    statements: [
      `DELETE FROM financial_transactions
   WHERE id NOT IN (
     SELECT MIN(id)
     FROM financial_transactions
     GROUP BY
       bioguide_id,
       COALESCE(ticker, ''),
       transaction_type,
       transaction_date,
       filed_date,
       COALESCE(amount_min, -1),
       COALESCE(amount_max, -1)
   )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_financial_tx_dedup ON financial_transactions (
    bioguide_id,
    COALESCE(ticker, ''),
    transaction_type,
    transaction_date,
    filed_date,
    COALESCE(amount_min, -1),
    COALESCE(amount_max, -1)
  )`,
    ],
  },
  {
    // Quote sharing and its bill-text ingest were removed; nothing reads these.
    toVersion: 11,
    statements: [
      `DROP INDEX IF EXISTS idx_bill_quotes_bill`,
      `DROP TABLE IF EXISTS bill_quotes`,
      `DROP TABLE IF EXISTS bill_text_sections`,
      `DROP TABLE IF EXISTS bill_text_documents`,
    ],
  },
  {
    // Summary queue (digest_jobs / digest_batches, in SCHEMA_DDL) replaces the sweep's per-bill check table.
    toVersion: 12,
    statements: [`DROP TABLE IF EXISTS bill_summary_checks`],
  },
  {
    // Bills that could not be read count separately from failed summaries (digest/ sweep parking). New installs get
    // the column from SCHEMA_DDL; this adds it to tables created at v12. Safe to run twice (see ensureSchema).
    toVersion: 13,
    statements: [`ALTER TABLE digest_jobs ADD COLUMN read_failures INTEGER NOT NULL DEFAULT 0`],
  },
  {
    // Backfill jobs go last and get a capped share of the budget (pipeline/run-summary-sweep.ts). Safe to run twice.
    toVersion: 15,
    statements: [`ALTER TABLE digest_jobs ADD COLUMN origin TEXT NOT NULL DEFAULT 'live'`],
  },
  {
    // The committees leaderboard (#223) was its only query; the remaining readers filter by bill.
    toVersion: 16,
    statements: [`DROP INDEX IF EXISTS idx_bill_committee_events_committee`],
  },
  {
    // eval_requests / eval_outputs (SCHEMA_DDL): on-demand eval rounds.
    toVersion: 17,
    statements: [],
  },
  {
    // committee_meetings (SCHEMA_DDL): the committee schedule.
    toVersion: 18,
    statements: [],
  },
];

/** Isolate-local fast path so warm requests skip D1 after the first ensureSchema. */
let appliedSchemaVersion: number | null = null;

async function readStoredSchemaVersion(db: D1Database): Promise<number | null> {
  try {
    const row = await db
      .prepare(`SELECT value_json FROM pipeline_state WHERE key = ?1`)
      .bind(SCHEMA_VERSION_KEY)
      .first<{ value_json: string }>();
    if (!row?.value_json) return 0;
    const parsed = JSON.parse(row.value_json) as { version?: unknown };
    return typeof parsed.version === "number" ? parsed.version : 0;
  } catch {
    // pipeline_state (or the DB) may not exist yet on a fresh install.
    return null;
  }
}

async function writeStoredSchemaVersion(db: D1Database, version: number): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO pipeline_state (key, value_json, updated_at)
       VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at = excluded.updated_at`
    )
    .bind(SCHEMA_VERSION_KEY, JSON.stringify({ version }), now)
    .run();
}

export async function ensureSchema(db: D1Database): Promise<void> {
  if (appliedSchemaVersion === SCHEMA_VERSION) return;

  const stored = await readStoredSchemaVersion(db);
  // Skip when current or newer (rollback must not downgrade schema_version or
  // re-run one-shot migrations that a newer deploy already applied).
  if (stored !== null && stored >= SCHEMA_VERSION) {
    appliedSchemaVersion = SCHEMA_VERSION;
    return;
  }

  for (const sql of SCHEMA_DDL) {
    await db.prepare(sql).run();
  }

  const fromVersion = stored ?? 0;
  for (const migration of SCHEMA_MIGRATIONS) {
    if (migration.toVersion > fromVersion && migration.toVersion <= SCHEMA_VERSION) {
      for (const sql of migration.statements) {
        try {
          await db.prepare(sql).run();
        } catch (err) {
          // SQLite has no ADD COLUMN IF NOT EXISTS: a column added by DDL or by a concurrent instance is fine.
          if (!/duplicate column name/i.test(err instanceof Error ? err.message : String(err))) throw err;
        }
      }
    }
  }

  await writeStoredSchemaVersion(db, SCHEMA_VERSION);
  appliedSchemaVersion = SCHEMA_VERSION;
}

/** Reset isolate-local flag for tests. */
export function resetSchemaFlag(): void {
  appliedSchemaVersion = null;
}

/** Test helper: inspect the isolate-local cached version. */
export function getAppliedSchemaVersionForTests(): number | null {
  return appliedSchemaVersion;
}
