import { commercialSyncOrigin } from "./commercial-sync-origin";

export const STOCK_SYNC_IMMEDIATE_HOPS = 2;

export async function launchStockSync(
  syncId: string,
  continuationHopsRemaining = STOCK_SYNC_IMMEDIATE_HOPS,
) {
  const secret = process.env.STOCK_SYNC_SECRET ?? process.env.CRON_SECRET;
  if (!secret) throw new StockLaunchError("Stock synchronization secret is not configured.");
  const base = commercialSyncOrigin("stock");
  if (!base) throw new StockLaunchError("Invalid stock synchronization origin.");
  const url = new URL("/api/internal/stock-sync", base);
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" },
    body: JSON.stringify({ syncId, continuationHopsRemaining }),
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(4000),
  });
  if (response.status !== 200 && response.status !== 202) throw new StockLaunchError(`Internal endpoint returned ${response.status}.`);
  return response.status;
}

export class StockLaunchError extends Error {
  constructor(readonly safeMessage: string) {
    super("Stock continuation launch failed.");
    this.name = "StockLaunchError";
  }
}
