import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deferred: [] as Array<() => Promise<void>>,
  heartbeat: vi.fn(), getState: vi.fn(), start: vi.fn(), resumeFailed: vi.fn(),
  resumePendingProjection: vi.fn(), launch: vi.fn(),
}));
vi.mock("next/server", () => ({
  after: (fn: () => Promise<void>) => mocks.deferred.push(fn),
  NextResponse: Response,
}));
vi.mock("@/src/lib/cron-auth", () => ({ authorizeCronRequest: async () => ({ authorized: true }) }));
vi.mock("@/src/lib/env", () => ({ getOneCEnv: () => ({}) }));
vi.mock("@/src/modules/integration/services", () => ({ createChunkedStockSyncService: () => mocks }));
vi.mock("@/src/modules/integration/sync/stock-sync-launcher", () => ({ launchStockSync: mocks.launch }));

import { GET } from "../stock-sync-resume/route";

const tick = () => GET(new Request("http://localhost/api/cron/stock-sync-resume"));
const finished = (age: number) => ({
  status: "succeeded", activeSyncId: null, startedAt: new Date(Date.now() - age).toISOString(),
  snapshotTime: new Date(Date.now() - age).toISOString(),
});

describe("stock observation cadence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.deferred.length = 0;
    mocks.heartbeat.mockResolvedValue({ recoveryRequired: false, recoveryAllowed: true });
    mocks.getState.mockResolvedValue(finished(7_200_000));
    mocks.start.mockResolvedValue({ started: true, state: { activeSyncId: "first" } });
  });
  it("starts one due scheduled scan and never restarts on a stale signal", async () => {
    await GET(new Request("http://localhost", { headers: { "x-sync-signal": "checkpoint" } }));
    await mocks.deferred[0]!();
    expect(mocks.start).not.toHaveBeenCalled();
    await tick();
    expect(mocks.start.mock.calls).toEqual([["scheduled"]]);
    expect(mocks.launch.mock.calls).toEqual([["first"]]);
  });
  it("retries a blocked start on a later tick, then suppresses a nearby tick", async () => {
    mocks.start.mockResolvedValueOnce({ started: false, state: { activeSyncId: null } });
    await tick();
    expect(mocks.launch).not.toHaveBeenCalled();
    await tick();
    mocks.getState.mockResolvedValue(finished(30_000));
    await tick();
    expect(mocks.launch).toHaveBeenCalledTimes(1);
    expect(mocks.start).toHaveBeenCalledTimes(2);
  });
  it("respects backoff and resumes the existing failed job", async () => {
    mocks.getState.mockResolvedValue({ ...finished(12_000_000), status: "failed" });
    mocks.heartbeat.mockResolvedValue({ recoveryRequired: true, recoveryAllowed: false });
    await tick();
    expect(mocks.resumeFailed).not.toHaveBeenCalled();
    mocks.heartbeat.mockResolvedValue({ recoveryRequired: true, recoveryAllowed: true });
    mocks.resumeFailed.mockResolvedValue({ resumed: true, state: { activeSyncId: "resume" } });
    await tick();
    expect(mocks.launch.mock.calls).toEqual([["resume"]]);
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
