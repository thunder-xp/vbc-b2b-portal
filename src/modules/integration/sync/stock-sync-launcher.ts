export const STOCK_SYNC_IMMEDIATE_HOPS = 2;

export async function launchStockSync(
  syncId: string,
  requestOrigin?: string | null,
  continuationHopsRemaining = STOCK_SYNC_IMMEDIATE_HOPS,
) {
  const secret = process.env.STOCK_SYNC_SECRET ?? process.env.CRON_SECRET;
  if (!secret) throw new StockLaunchError("Stock synchronization secret is not configured.");
  const base = [process.env.STOCK_SYNC_INTERNAL_BASE_URL, process.env.PRICE_SYNC_INTERNAL_BASE_URL,
    process.env.NEXT_PUBLIC_APP_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_ENV ? null : requestOrigin].find(v => v?.trim());
  if (!base) throw new StockLaunchError("Stock synchronization base URL is unavailable.");
  const url = new URL("/api/internal/stock-sync", /^https?:\/\//i.test(base) ? base : "https://" + base);
  if (process.env.VERCEL_ENV && url.protocol !== "https:") throw new StockLaunchError("Invalid worker origin.");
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
