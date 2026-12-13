import { timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";
import { z } from "zod";

import { getOneCEnv } from "@/src/lib/env";
import { createChunkedStockSyncService } from "@/src/modules/integration/services";
import { launchStockSync, STOCK_SYNC_IMMEDIATE_HOPS } from "@/src/modules/integration/sync/stock-sync-launcher";

export const runtime = "nodejs";
export const maxDuration = 60;
const schema = z.object({
  syncId: z.string().uuid(),
  continuationHopsRemaining: z.number().int().min(0).max(STOCK_SYNC_IMMEDIATE_HOPS).default(STOCK_SYNC_IMMEDIATE_HOPS),
}).strict();

export async function POST(request: Request) {
  const expected = Buffer.from(process.env.STOCK_SYNC_SECRET ?? process.env.CRON_SECRET ?? "");
  const supplied = Buffer.from(request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  if (!expected.length || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Invalid" }, { status: 400 });
  const { syncId, continuationHopsRemaining } = body.data;
  const service = createChunkedStockSyncService(getOneCEnv());
  const state = await service.getState();
  if (state.activeSyncId !== syncId || !["queued", "running"].includes(state.status)) {
    return NextResponse.json({ error: "Stale" }, { status: 409 });
  }
  after(async () => {
    const result = await service.continue(syncId);
    if (!result.needsContinuation || !continuationHopsRemaining) return;
    try {
      await launchStockSync(syncId, undefined, continuationHopsRemaining - 1);
    } catch {
      console.warn({ event: "stock_sync_handoff_deferred", syncId });
    }
  });
  return NextResponse.json({ accepted: true, syncId }, { status: 202 });
}
