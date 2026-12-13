import { after, NextResponse } from "next/server";

import { authorizeCronRequest } from "@/src/lib/cron-auth";
import { getOneCCommercialRatesEnv } from "@/src/lib/env";
import { createExchangeRateSyncService } from "@/src/modules/integration/services";
import { acquireSyncRunLock, releaseSyncRunLock } from "@/src/modules/integration/sync";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const triggerStartedAt = Date.now();
  if (!(await authorizeCronRequest(request)).authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const runId = crypto.randomUUID();
  const lock = await acquireSyncRunLock("commercial_rate", runId, 300);
  if (lock === "locked") return NextResponse.json({ status: "locked", runId }, { status: 202 });
  const triggerResponseDurationMs = Date.now() - triggerStartedAt;
  if (lock === "stale_lock_recovered") {
    console.info({ event: "stale_lock_recovered", domain: "commercial_rate", runId, triggerResponseDurationMs, deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local" });
  }
  after(async () => {
    const startedAt = Date.now();
    try {
      const result = await createExchangeRateSyncService(getOneCCommercialRatesEnv()).sync(runId);
      console.info({ event: "sync_completed", domain: "commercial_rate", runId, outcome: result.outcome, updated: result.publishedCount, triggerResponseDurationMs, durationMs: Date.now() - startedAt, sourceCheckedAt: result.checkedAt, cacheInvalidationScope: "none_dynamic_read_model", deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local" });
    } catch (error) {
      console.error({ event: "sync_failed", domain: "commercial_rate", runId, triggerResponseDurationMs, durationMs: Date.now() - startedAt, errorType: error instanceof Error ? error.name : typeof error, deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local" });
    } finally { await releaseSyncRunLock("commercial_rate", runId); }
  });
  return NextResponse.json({ status: "started", runId }, { status: 202 });
}
