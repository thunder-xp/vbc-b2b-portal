import "server-only";

import { createAdminClient } from "@/src/lib/supabase/admin";

// Never derive the bearer destination from a caller's Host or follow redirects.
async function wake(worker: "price" | "stock") {
  const base = process.env.NEXT_PUBLIC_APP_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) throw new Error("Missing scheduler configuration");
  const url = new URL("/api/cron/" + worker + "-sync-resume", base.includes("://") ? base : "https://" + base);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid scheduler origin");
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + secret, "x-sync-signal": "checkpoint" },
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6000),
  });
  if (response.status !== 202) throw new Error("Worker not acknowledged");
}

// Start immediately, in parallel with the host job. The host retains the promise
// with after(), but never awaits it or depends on its outcome.
export async function signalCommercialSync(backup: boolean) {
  try {
    const { data, error } = await createAdminClient().rpc("commercial_sync_tick", {
      p_backup: backup,
    }).abortSignal(AbortSignal.timeout(5000));
    if (error || !data || typeof data !== "object") throw new Error("Scheduler unavailable");
    const workers = (["price", "stock"] as const).filter(
      (worker) => (worker === "price" ? data.prices : data.stock) === true,
    );
    await Promise.all(workers.map(async (worker) => {
      try {
        await wake(worker);
      } catch {
        console.error({ event: "commercial_sync_signal_deferred", worker, backup });
      }
    }));
  } catch {
    console.error({ event: "commercial_sync_tick_failed", backup });
  }
}
