import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commercialSyncOrigin } from "../commercial-sync-origin";
import { launchPriceSync } from "../price-sync-continuation";
import { launchStockSync } from "../stock-sync-launcher";

describe("commercial sync destinations", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_TARGET_ENV", "production");
    vi.stubEnv("STOCK_SYNC_INTERNAL_BASE_URL", "");
    vi.stubEnv("PRICE_SYNC_INTERNAL_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "nsd.md");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("canonicalizes the project and application domains without following a redirect", () => {
    expect(commercialSyncOrigin("price")).toBe("https://www.nsd.md");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://NSD.md/");
    expect(commercialSyncOrigin("stock")).toBe("https://www.nsd.md");
  });

  it.each(["http://nsd.md", "www.nsd.md.evil.example", "nsd.md@other.example",
    "https://user@www.nsd.md", "www.nsd.md:8443", "nsd.md/#fragment", "nsd.md/path",
    "https://localhost", "https://nsd.md?next=/", "https://other.vercel.app", "https://nsd.md\\evil"])(
    "rejects an invalid worker override without silently falling back (%s)", (base) => {
      vi.stubEnv("PRICE_SYNC_INTERNAL_BASE_URL", base);
      expect(commercialSyncOrigin("price")).toBeNull();
      expect(commercialSyncOrigin("stock")).toBeNull();
      vi.stubEnv("STOCK_SYNC_INTERNAL_BASE_URL", "www.nsd.md");
      expect(commercialSyncOrigin("stock")).toBe("https://www.nsd.md");
      expect(commercialSyncOrigin("price")).toBeNull();
    });

  it.each(["preview", "development", "staging", undefined])("never sends inherited production credentials from %s", async (env) => {
    vi.stubEnv("VERCEL_ENV", env);
    vi.stubEnv("VERCEL", env ? "1" : undefined);
    vi.stubEnv("CRON_SECRET", "fixture");
    vi.stubEnv("PRICE_SYNC_INTERNAL_BASE_URL", "https://www.nsd.md");
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    await expect(launchPriceSync("local")).rejects.toThrow();
    await expect(launchStockSync("local")).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it("rejects non-production targets even when VERCEL_ENV was copied", () => {
    vi.stubEnv("VERCEL_TARGET_ENV", "preview");
    expect(commercialSyncOrigin("price")).toBeNull();
    vi.stubEnv("VERCEL_TARGET_ENV", "production");
    vi.stubEnv("VERCEL", undefined);
    expect(commercialSyncOrigin("stock")).toBeNull();
  });

  it("permits only explicit loopback destinations for local QA", () => {
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("VERCEL_ENV", undefined);
    vi.stubEnv("PRICE_SYNC_INTERNAL_BASE_URL", "http://127.0.0.1:3000/");
    vi.stubEnv("STOCK_SYNC_INTERNAL_BASE_URL", "http://localhost:3001");
    expect(commercialSyncOrigin("price")).toBe("http://127.0.0.1:3000");
    expect(commercialSyncOrigin("stock")).toBe("http://localhost:3001");
    vi.stubEnv("STOCK_SYNC_INTERNAL_BASE_URL", "http://localhost.evil.example");
    expect(commercialSyncOrigin("stock")).toBeNull();
  });
});
