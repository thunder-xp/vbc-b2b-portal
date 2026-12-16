import "server-only";

// Preview may inherit production URLs and worker credentials. Only a production
// deployment can use the public host. Local QA requires an explicit loopback URL.
export function commercialSyncOrigin(worker: "price" | "stock"): string | null {
  const base = [
    worker === "stock" && process.env.STOCK_SYNC_INTERNAL_BASE_URL,
    process.env.PRICE_SYNC_INTERNAL_BASE_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ].find((value): value is string => typeof value === "string" && Boolean(value.trim()))?.trim();
  if (!base) return null;

  if (process.env.VERCEL_ENV === "production" && process.env.VERCEL === "1"
    && (!process.env.VERCEL_TARGET_ENV || process.env.VERCEL_TARGET_ENV === "production")) {
    // proxy.ts redirects the apex with 308. Never follow a redirect with a bearer.
    return /^(?:https:\/\/)?(?:www\.)?nsd\.md(?::443)?\/?$/i.test(base) ? "https://www.nsd.md" : null;
  }

  if (process.env.VERCEL === "1" || (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "development")) return null;
  if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?\/?$/i.test(base) || !URL.canParse(base)) return null;
  return new URL(base).origin;
}
