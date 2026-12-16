import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signalCommercialSync } from "../commercial-sync-tick";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/src/lib/supabase/admin", () => ({createAdminClient: () => ({rpc})}));

describe("commercial signal isolation", () => {
  const request = vi.fn();
  const hint = (data: unknown) => rpc.mockReturnValue({abortSignal: async () => ({data})});
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://nsd.md");
    vi.stubEnv("CRON_SECRET", "fixture");
    vi.stubGlobal("fetch", request);
    request.mockResolvedValue({status: 202});
  });
  afterEach(() => {vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks();});

  it("uses one server RPC and zero worker calls on idle primary and standby", async () => {
    hint({});
    for (const backup of [false,true]) {
      await signalCommercialSync(backup);
      expect(rpc).toHaveBeenLastCalledWith("commercial_sync_tick", {p_backup: backup});
    }
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(request).not.toHaveBeenCalled();
  });

  it("dispatches only due work without forwarding headers or following redirects", async () => {
    hint({prices:true,stock:false});
    await signalCommercialSync(false);
    expect(request).toHaveBeenCalledOnce();
    expect(String(request.mock.calls[0][0])).toBe("https://www.nsd.md/api/cron/price-sync-resume");
    expect(request.mock.calls[0][1]).toMatchObject({redirect:"error",headers:{Authorization:"Bearer fixture","x-sync-signal":"checkpoint"}});
  });

  it("allows the other domain and later redelivery after transport failure", async () => {
    hint({prices:true,stock:true});
    request.mockRejectedValueOnce(new Error("network"));
    await signalCommercialSync(false);
    expect(request).toHaveBeenCalledTimes(2);
    hint({prices:true});
    await signalCommercialSync(true);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it.each([200, 308, 401, 503])("leaves HTTP %s unacknowledged and defers to recovery", async status => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      hint({ prices: true });
      request.mockResolvedValueOnce({ status });
      await signalCommercialSync(false);
      expect(request).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledWith({ event: "commercial_sync_signal_deferred", worker: "price", backup: false });
    } finally {
      log.mockRestore();
    }
  });

  it("contains database and configuration failures",async () => {
    rpc.mockImplementationOnce(() => {throw new Error("offline");});
    await expect(signalCommercialSync(false)).resolves.toBeUndefined();
    vi.stubEnv("NEXT_PUBLIC_APP_URL","http://example.invalid");
    hint({stock:true});
    await signalCommercialSync(true);
    expect(request).not.toHaveBeenCalled();
  });
});
