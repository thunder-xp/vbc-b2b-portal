import { after, NextResponse } from "next/server";

import { authorizeCronRequest } from "@/src/lib/cron-auth";
import { getOneCEnv } from "@/src/lib/env";
import {
  createChunkedPriceSyncService,
  createChunkedStockSyncService,
} from "@/src/modules/integration/services";
import { launchPriceSync } from "@/src/modules/integration/sync/price-sync-continuation";
import {
  launchStockSync,
  StockLaunchError,
} from "@/src/modules/integration/sync/stock-sync-launcher";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!(await authorizeCronRequest(request)).authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (request.headers.get("x-sync-signal") === "checkpoint") {
    after(async () => { await resume(request); });
    return NextResponse.json({ accepted: true }, { status: 202 });
  }
  return resume(request);
}

async function resume(request: Request) {
  const service = createChunkedPriceSyncService(getOneCEnv());
  const heartbeat = await service.heartbeat();
  let state = await service.getState();
  if (!state.activeSyncId || !["queued", "running"].includes(state.status)) {
    const projection = await service.resumePendingProjection();
    if (heartbeat.recoveryRequired && heartbeat.recoveryAllowed) {
      const recovery = await service.start("watchdog", "incremental");
      state = recovery.state;
      if (recovery.started && state.activeSyncId) {
        try {
          await launchPriceSync(state.activeSyncId, new URL(request.url).origin);
        } catch {
          console.warn({ event: "price_sync_watchdog_launch_deferred", syncId: state.activeSyncId });
        }
      }
      return NextResponse.json({
        resumed: false,
        recoveryStarted: recovery.started,
        status: state.status,
        syncId: state.activeSyncId,
        scheduler: heartbeat.schedulerState,
        publicRetail: projection?.status ?? "no_pending",
      });
    }
    return NextResponse.json({ resumed: false, recoveryStarted: false, status: state.status, scheduler: heartbeat.schedulerState, publicRetail: projection?.status ?? "no_pending" });
  }

  console.info({
    event: "price_sync_resumer_triggered",
    syncId: state.activeSyncId,
    stage: state.currentStage,
    nextSkip: state.nextSkip,
    pagesProcessed: state.pagesProcessed,
    rowsScanned: state.rowsScanned,
  });
  const result = await service.continue(state.activeSyncId);

  if (result.needsContinuation && result.pagesProcessedThisInvocation > 0 && result.state.activeSyncId === state.activeSyncId) {
    try {
      await launchPriceSync(state.activeSyncId, new URL(request.url).origin);
    } catch {
      console.warn({
        event: "price_sync_watchdog_chain_deferred",
        syncId: state.activeSyncId,
        stage: result.state.currentStage,
        reason: "next_scheduled_watchdog_required",
      });
    }
  }

  if (result.state.status === "succeeded" && "projection" in result) {
    const stock = createChunkedStockSyncService(getOneCEnv());
    const start = await stock.start(result.projection?.trigger ?? "scheduled");
    if (start.started && start.state.activeSyncId) {
      try {
        await launchStockSync(
          start.state.activeSyncId,
          new URL(request.url).origin,
        );
      } catch (error) {
        await stock.failLaunch(
          start.state.activeSyncId,
          error instanceof StockLaunchError
            ? error.safeMessage
            : "Stock worker launch failed.",
        );
      }
    }
  }

  return NextResponse.json({
    resumed: result.pagesProcessedThisInvocation > 0,
    status: result.state.status,
    stage: result.state.currentStage,
    pagesProcessed: result.pagesProcessedThisInvocation,
  });
}
