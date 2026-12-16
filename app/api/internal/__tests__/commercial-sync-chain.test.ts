import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signalCommercialSync } from "@/src/modules/integration/sync/commercial-sync-tick";
import { GET as priceResume } from "../../cron/price-sync-resume/route";
import { GET as stockResume } from "../../cron/stock-sync-resume/route";
import { POST as priceWorker } from "../price-sync/route";
import { POST as stockWorker } from "../stock-sync/route";

// Route HTTP and Next after() in memory. The store owns the lease and checkpoint.
const mock = vi.hoisted(() => ({
  after: [] as Array<() => Promise<void>>,
  tick: vi.fn(), service: vi.fn(),
}));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => mock.after.push(fn), NextResponse: Response }));
vi.mock("@/src/lib/env", () => ({ getOneCEnv: () => ({}) }));
vi.mock("@/src/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mock.tick }) }));
vi.mock("@/src/modules/integration/services", () => ({
  createChunkedPriceSyncService: mock.service, createChunkedStockSyncService: mock.service,
}));

const syncId = "11111111-1111-4111-8111-111111111111";

describe.each(["price", "stock"] as const)("%s dispatch through the HTTP boundary", (domain) => {
  const get = domain === "price" ? priceResume : stockResume;
  const post = domain === "price" ? priceWorker : stockWorker;
  const path = "/api/cron/" + domain + "-sync-resume";
  const workerPath = "/api/internal/" + domain + "-sync";
  const sends: Request[] = [];
  const statuses: number[] = [];
  let progress = 0;
  let leased = false;
  let publications = 0;
  const state = () => ({ status: publications ? "succeeded" : "running", activeSyncId: publications ? null : syncId });
  const advance = vi.fn(async () => {
    if (leased) return { state: state(), pages: 0, pagesProcessedThisInvocation: 0 };
    leased = true;
    await Promise.resolve();
    if (++progress === 5) publications++;
    leased = false;
    return { state: state(), pages: 1, pagesProcessedThisInvocation: 1, needsContinuation: !publications };
  });
  const cron = () => new Request("https://untrusted.example" + path, { headers: { authorization: "Bearer scheduler" } });
  const drain = async () => {
    for (let i = 0; mock.after.length && i < 6; i++) await mock.after.shift()!();
    expect(mock.after).toHaveLength(0);
  };

  beforeEach(() => {
    progress = publications = sends.length = statuses.length = mock.after.length = 0;
    leased = false;
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://nsd.md");
    vi.stubEnv("PRICE_SYNC_INTERNAL_BASE_URL", "www.nsd.md/");
    vi.stubEnv("CRON_SECRET", "scheduler");
    vi.stubEnv("PRICE_SYNC_SECRET", "price-worker");
    vi.stubEnv("STOCK_SYNC_SECRET", "stock-worker");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    mock.tick.mockReturnValue({ abortSignal: async () => ({ data: { [domain === "price" ? "prices" : "stock"]: true } }) });
    mock.service.mockReturnValue({
      heartbeat: async () => ({ recoveryRequired: false }), getState: async () => state(),
      continue: advance, resumePendingProjection: async () => null,
    });
    vi.stubGlobal("fetch", async (url: string | URL, options: RequestInit) => {
      const req = new Request(url, options);
      sends.push(req);
      const result = await (req.method === "POST" ? post : get)(req);
      statuses.push(result.status);
      return result;
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.clearAllMocks(); });

  it("advances only after acceptance, bounds the chain and finishes once on redelivery", async () => {
    await signalCommercialSync(false);
    expect(statuses).toEqual([202]);
    expect(advance).not.toHaveBeenCalled();
    await drain();
    expect(progress).toBe(4);
    expect(publications).toBe(0);
    expect(statuses).toEqual([202, 202, 202, 202]);
    expect(sends.map(r => r.url)).toEqual([path, workerPath, workerPath, workerPath].map(p => "https://www.nsd.md" + p));
    expect(sends.every(r => r.redirect === "error" && r.cache === "no-store")).toBe(true);
    expect(sends.map(r => r.headers.get("authorization"))).toEqual(["Bearer scheduler", ...Array(3).fill("Bearer " + domain + "-worker")]);
    await signalCommercialSync(true);
    await drain();
    await get(cron());
    expect([progress, publications]).toEqual([5, 1]);
    expect(sends).toHaveLength(5);
  });

  it("recovers an acknowledged but lost after() through the independent scheduled route", async () => {
    await signalCommercialSync(false);
    mock.after.length = 0;
    expect(progress).toBe(0);
    await get(cron());
    await drain();
    expect(progress).toBe(4);
    await get(cron());
    expect(publications).toBe(1);
  });

  it("does not fan out duplicate wakeups while a worker holds the lease", async () => {
    leased = true;
    await Promise.all([signalCommercialSync(false), signalCommercialSync(true)]);
    await Promise.all(mock.after.splice(0).map(fn => fn()));
    expect([progress, sends.length]).toEqual([0, 2]);
    leased = false;
    await get(cron());
    await drain();
    expect(progress).toBe(4);
  });

  it("does not run a production scheduler from Preview", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    await signalCommercialSync(false);
    expect(mock.tick).not.toHaveBeenCalled();
    expect(sends).toHaveLength(0);
  });
});
