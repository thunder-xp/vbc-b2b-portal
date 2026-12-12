import { NextResponse } from "next/server";

import { authorizeCronRequest } from "@/src/lib/cron-auth";
import { createAdminClient } from "@/src/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const startedAt = performance.now();
  if (!(await authorizeCronRequest(request)).authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Each RPC commits separately. Leave time for one final DB timeout and network overhead.
  const client = createAdminClient();
  const batchSize = 4;
  let companiesProcessed = 0;
  let failures = 0;
  let opportunitiesActive = 0;
  let last: Record<string, unknown> = {};
  let batches = 0;
  const telemetry = () => ({
    companiesProcessed, failures, batches, durationMs: Math.round(performance.now() - startedAt),
    deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local",
  });
  do {
    const { data, error } = await client.rpc("process_partner_commercial_opportunity_dirty_companies", { target_limit: batchSize });
    const result = data as Record<string, unknown> | null;
    const processed = result?.companiesProcessed;
    const failed = result?.failures ?? 0;
    if (error || !result || typeof processed !== "number" || typeof failed !== "number"
      || !Number.isInteger(processed) || !Number.isInteger(failed)
      || processed < 0 || failed < 0 || processed + failed > batchSize
      || !["succeeded", "locked", "partial", "failed"].includes(String(result.status))) {
      console.error({ event: "partner_commercial_opportunity_projection_failed", errorCode: error?.code ?? "invalid_result", ...telemetry() });
      return NextResponse.json({ status: "failed", companiesProcessed, failures }, { status: 500, headers: { "Cache-Control": "no-store" } });
    }
    last = result;
    batches++;
    companiesProcessed += processed;
    failures += failed;
    opportunitiesActive += Number(result.opportunitiesActive ?? 0);
    if (result.status === "locked" || (processed + failed < batchSize && result.budgetReached !== true)) break;
  } while (batches < 4 && performance.now() - startedAt < 40_000);

  const status = failures ? (companiesProcessed ? "partial" : "failed") : companiesProcessed ? "succeeded" : last.status;
  const summary = { status, opportunitiesActive, ...telemetry() };
  if (failures) {
    console.warn({ event: "partner_commercial_opportunity_projection_degraded", ...summary });
  } else if (companiesProcessed) {
    console.info({ event: "partner_commercial_opportunity_projection_completed", ...summary });
  }
  return NextResponse.json(batches === 1 ? last : summary, { headers: { "Cache-Control": "no-store" } });
}
