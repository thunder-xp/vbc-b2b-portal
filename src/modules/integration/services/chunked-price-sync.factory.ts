import type { OneCEnv } from "../../../lib/env";
import { OneCPriceChunkProvider } from "../providers/one-c";
import { ChunkedPriceSyncService, SupabasePriceSyncStateStore } from "../sync";
import { createCatalogSynchronizationOrchestrator } from "./catalog-synchronization.factory";

export function createChunkedPriceSyncService(env: OneCEnv) {
  // Even a larger environment timeout must leave space for the durable write.
  const requestTimeoutMs = Math.min(env.requestTimeoutMs, 30_000);
  return new ChunkedPriceSyncService(new OneCPriceChunkProvider({ baseUrl: env.baseUrl, username: env.username, password: env.password, requestTimeoutMs }), new SupabasePriceSyncStateStore(), Date.now, {}, createCatalogSynchronizationOrchestrator(), requestTimeoutMs);
}
