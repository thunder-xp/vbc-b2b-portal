import { after, NextResponse } from "next/server";

import { signalCommercialSync } from "@/src/modules/integration/sync/commercial-sync-tick";
import { authorizeCronRequest } from "@/src/lib/cron-auth";
import {
  NotificationDeliveryWorkerService,
  createMoldcellSmsChannelAdapter,
  SmtpNotificationChannelAdapter,
  SupabaseNotificationDeliveryRepository,
} from "@/src/modules/notifications/gateway";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  const startedAt = performance.now();
  if (!(await authorizeCronRequest(request)).authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  after(signalCommercialSync(false));

  try {
    const result = await new NotificationDeliveryWorkerService(
      new SupabaseNotificationDeliveryRepository(),
      [new SmtpNotificationChannelAdapter(), createMoldcellSmsChannelAdapter()],
    ).run();
    // Retain every delivery outcome and a ten-minute idle heartbeat.
    // The scheduler, commercial signal and claim still run every minute.
    if (result.claimed !== 0 || process.env.COMMUNICATION_OUTBOUND_KILL_SWITCH === "ON"
      || new Date().getUTCMinutes() % 10 === 0) {
      console.info({
        event: "notification_delivery_worker_completed",
        ...result,
        executionRegion: process.env.VERCEL_REGION ?? null,
        durationMs: Math.round(performance.now() - startedAt),
        deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local",
      });
    }
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error({
      event: "notification_delivery_worker_failed",
      errorCategory: error instanceof Error ? error.name : typeof error,
      durationMs: Math.round(performance.now() - startedAt),
      deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local",
    });
    return NextResponse.json(
      { status: "failed" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
