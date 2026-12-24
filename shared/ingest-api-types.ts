/** Shared JSON contracts for ingest monitoring — consumed by worker and web. */

export type FeedPipelineTrigger = "scheduled" | "admin";

export interface FeedPipelineRunRecord {
  completed_at: string;
  trigger: FeedPipelineTrigger;
  votesUpserted: number;
  votesSkipped: number;
  billsSelected: number;
  digestsWritten: number;
  digestsSkipped: number;
  /** Per-bill digest/sponsor fetch failures that did not abort the run. */
  digest_warnings?: string[];
  chamber_warnings?: string[];
  /** Latest House list date in the lookback (`YYYY-MM-DD`), including skipped known rolls. */
  house_source_latest_date?: string;
  /** Latest Senate menu date in the lookback (`YYYY-MM-DD`), including skipped known rolls. */
  senate_source_latest_date?: string;
  lifecycleRefreshed?: number;
  lifecycleSkipped?: number;
  lifecycle_warnings?: string[];
  textChangesRefreshed?: number;
  textChangesWithAddedProvisions?: number;
  text_changes_warnings?: string[];
  textSectionsFetched?: number;
  textSectionsRemaining?: number;
  text_sections_warnings?: string[];
  confirmationVotesUpserted?: number;
  confirmationNominationsFetched?: number;
  confirmationBackgroundsRewritten?: number;
  confirmationWikipediaLookups?: number;
  confirmation_warnings?: string[];
  introsDiscovered?: number;
  introsPersisted?: number;
  intro_warnings?: string[];
}

export interface FeedPipelineFailureRecord {
  failed_at: string;
  trigger: FeedPipelineTrigger;
  error: string;
}

/** Durable trace when a feed cron invocation skips without running (e.g. lease held). */
export interface FeedPipelineSkipRecord {
  skipped_at: string;
  trigger: FeedPipelineTrigger;
  reason: "pipeline_busy";
}

export type IngestMonitorStatus = "ok" | "degraded" | "stale" | "failed" | "unknown";

/** D1 Senate LIS vote-menu cache freshness (no XML body). */
export interface SenateVoteMenuCacheMonitor {
  fetched_at: string;
  age_hours: number;
  max_age_hours: number;
  stale: boolean;
  nearing_expiry: boolean;
  expired: boolean;
}

export interface SummaryQueueMonitor {
  queued: number;
  oldest_queued_at: string | null;
  /** When the newest stored summary was written. */
  last_written_at: string | null;
  /** Queued jobs that failed in the last hours on the account or configuration, not the bill (no credits, bad model id). */
  blocked_by_config: number;
  stalled: boolean;
}

export interface IngestMonitorPayload {
  status: IngestMonitorStatus;
  message: string;
  daily_cron_utc: string;
  stale_after_hours: number;
  latest_passage_vote_date: string | null;
  /**
   * Whole UTC days since `latest_passage_vote_date`. Null when no passage
   * vote is stored. A large value with status `ok` means Congress is quiet,
   * not that ingest is stuck.
   */
  floor_quiet_days: number | null;
  /** Feed-visible bills (passage ∪ executive ∪ intros) lacking a complete digest. */
  missing_digest_count: number;
  /** The summary queue: catches a stall (spent key, bad model id) that the feed-only count above cannot. */
  summary_queue?: SummaryQueueMonitor;
  /** Feed bills with a CRS summary still showing the title-fallback placeholder. */
  placeholder_summary_count?: number;
  last_success: FeedPipelineRunRecord | null;
  last_failure: FeedPipelineFailureRecord | null;
  last_scheduled_success: FeedPipelineRunRecord | null;
  last_skipped: FeedPipelineSkipRecord | null;
  /** Present when a Senate menu cache row exists for this congress/session. */
  senate_vote_menu_cache?: SenateVoteMenuCacheMonitor | null;
  admin_feed_ingest: string;
  executive?: ExecutiveIngestMonitorPayload;
}

export interface ExecutivePipelineRunRecord {
  completed_at: string;
  trigger: FeedPipelineTrigger;
  fetched: number;
  ingested: number;
  linked: number;
  hydrated: number;
  skipped: number;
}

export interface ExecutiveIngestMonitorPayload {
  status: IngestMonitorStatus;
  message: string;
  hourly_cron_utc: string;
  stale_after_hours: number;
  last_success: ExecutivePipelineRunRecord | null;
  last_failure: FeedPipelineFailureRecord | null;
  last_scheduled_success: ExecutivePipelineRunRecord | null;
  admin_executive_ingest: string;
}
