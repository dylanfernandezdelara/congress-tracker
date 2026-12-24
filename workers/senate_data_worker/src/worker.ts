/**
 * Congress Tracker worker — vote ingestion, digest rewrite, feed API.
 */

import type { Env } from "./config";
import { isPipelineBusyError, withPipelineLease } from "./d1/pipeline-lease";
import { recordFeedPipelineSkipped } from "./d1/pipeline-state";
import { scheduleZoneEdgeCachePurge } from "./http/cache-purge";
import { handleFetch } from "./http/router";
import { runExecutivePostsPipeline } from "./pipeline/run-executive-posts";
import { runFeedWithMemberVotes } from "./pipeline/run-feed-with-member-votes";
import { retryMissedSenateIngest } from "./pipeline/retry-senate-ingest";
import { runSummarySweep } from "./pipeline/run-summary-sweep";
import { runEvalTick } from "./eval/run-eval";
import {
  EXECUTIVE_POSTS_CRON_UTC,
  FEED_PIPELINE_CRON_UTC,
  EVAL_CRON_UTC,
  SUMMARY_SWEEP_CRON_UTC,
  SUMMARY_SWEEP_LEASE_TTL_MS,
} from "./constants";

export default {
  fetch(request: Request, env: Env, ctx?: ExecutionContext) {
    return handleFetch(request, env, ctx);
  },
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const cron = controller.cron ?? "";
    const isFeedCron = cron === FEED_PIPELINE_CRON_UTC;
    const isExecutiveCron = cron === EXECUTIVE_POSTS_CRON_UTC;

    if (isExecutiveCron) {
      ctx.waitUntil(
        withPipelineLease(env.DB, () => runExecutivePostsPipeline(env, { trigger: "scheduled" }))
          .then((result) => {
            console.log(
              JSON.stringify({
                event: "executive_posts_pipeline_complete",
                cron: controller.cron,
                scheduledTime: controller.scheduledTime,
                ...result,
              }),
            );
            scheduleZoneEdgeCachePurge(env, ctx);
          })
          .catch((err: unknown) => {
            if (isPipelineBusyError(err)) {
              console.log(
                JSON.stringify({
                  event: "executive_posts_pipeline_skipped_busy",
                  cron: controller.cron,
                  scheduledTime: controller.scheduledTime,
                }),
              );
              return;
            }
            const message = err instanceof Error ? err.message : String(err);
            console.error(
              JSON.stringify({
                event: "executive_posts_pipeline_failed",
                cron: controller.cron,
                scheduledTime: controller.scheduledTime,
                error: message,
              }),
            );
          })
          .then(() => withPipelineLease(env.DB, () => retryMissedSenateIngest(env)))
          .then((ran) => {
            if (!ran) return;
            console.log(JSON.stringify({ event: "senate_ingest_retry_complete", scheduledTime: controller.scheduledTime }));
            scheduleZoneEdgeCachePurge(env, ctx);
          })
          .catch((err: unknown) => {
            // Busy or failed: the next hour tries again.
            const message = err instanceof Error ? err.message : String(err);
            console.warn(JSON.stringify({ event: "senate_ingest_retry_failed", scheduledTime: controller.scheduledTime, error: message }));
          }),
      );
      return;
    }

    if (cron === SUMMARY_SWEEP_CRON_UTC) {
      // Writes digests, so it takes the write lease like the feed and executive runs.
      ctx.waitUntil(
        withPipelineLease(env.DB, () => runSummarySweep(env), { ttlMs: SUMMARY_SWEEP_LEASE_TTL_MS })
          .then((result) => {
            console.log(JSON.stringify({ event: "summary_sweep_complete", scheduledTime: controller.scheduledTime, ...result }));
            if (result.stored > 0) scheduleZoneEdgeCachePurge(env, ctx);
          })
          .catch((err: unknown) => {
            const busy = isPipelineBusyError(err);
            const message = err instanceof Error ? err.message : String(err);
            console[busy ? "log" : "error"](
              JSON.stringify({ event: busy ? "summary_sweep_skipped_busy" : "summary_sweep_failed", scheduledTime: controller.scheduledTime, error: message }),
            );
          }),
      );
      return;
    }

    if (cron === EVAL_CRON_UTC) {
      // Writes only eval tables, so it skips the write lease the site's jobs share.
      ctx.waitUntil(
        runEvalTick(env)
          .then((result) => {
            if (result.request) console.log(JSON.stringify({ event: "eval_tick", ...result }));
          })
          .catch((err: unknown) => {
            console.error(JSON.stringify({ event: "eval_tick_failed", error: err instanceof Error ? err.message : String(err) }));
          }),
      );
      return;
    }

    if (!isFeedCron) {
      console.warn(JSON.stringify({ event: "scheduled_unknown_cron", cron }));
      return;
    }

    ctx.waitUntil(
      withPipelineLease(env.DB, () =>
        runFeedWithMemberVotes(env, { trigger: "scheduled" })
      )
        .then((result) => {
          const { memberVotes: _memberVotes, memberVotesError: _memberVotesError, ...feed } =
            result;
          console.log(
            JSON.stringify({
              event: "feed_pipeline_complete",
              cron: controller.cron,
              scheduledTime: controller.scheduledTime,
              ...feed,
            }),
          );
          scheduleZoneEdgeCachePurge(env, ctx);
        })
        .catch(async (err: unknown) => {
          if (isPipelineBusyError(err)) {
            console.log(
              JSON.stringify({
                event: "feed_pipeline_skipped_busy",
                cron: controller.cron,
                scheduledTime: controller.scheduledTime,
              }),
            );
            try {
              await recordFeedPipelineSkipped(env.DB, "scheduled", "pipeline_busy");
            } catch (recordErr: unknown) {
              const recordMessage =
                recordErr instanceof Error ? recordErr.message : String(recordErr);
              console.error(
                JSON.stringify({
                  event: "feed_pipeline_skip_record_failed",
                  cron: controller.cron,
                  scheduledTime: controller.scheduledTime,
                  error: recordMessage,
                }),
              );
            }
            return;
          }
          const message = err instanceof Error ? err.message : String(err);
          console.error(
            JSON.stringify({
              event: "feed_pipeline_failed",
              cron: controller.cron,
              scheduledTime: controller.scheduledTime,
              error: message,
              stack: err instanceof Error ? err.stack : undefined,
            }),
          );
          throw err;
        }),
    );
  },
} satisfies ExportedHandler<Env>;
