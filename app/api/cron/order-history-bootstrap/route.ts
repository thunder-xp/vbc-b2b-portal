import { after, NextResponse } from "next/server";

import { signalCommercialSync } from "@/src/modules/integration/sync/commercial-sync-tick";
import { authorizeCronRequest } from "@/src/lib/cron-auth";
import { createOrderHistoryBootstrapService } from "@/src/modules/orders/actions/service-factory";
import { createMerchandisingService } from "@/src/modules/merchandising/actions/service-factory";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!(await authorizeCronRequest(request)).authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  after(signalCommercialSync(true));
  const requestId = crypto.randomUUID();
  after(async () => {
    try {
      const result = await createOrderHistoryBootstrapService().processOne();
      if (result.processed) await createMerchandisingService().refreshB2bPopularity();
    } catch (error) {
      console.error({ event: "partner_order_history_bootstrap_worker_failed", requestId, errorType: error instanceof Error ? error.name : typeof error });
    }
  });
  return NextResponse.json({ status: "accepted", requestId }, { status: 202 });
}
