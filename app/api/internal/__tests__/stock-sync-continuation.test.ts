import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../stock-sync/route";

const mock = vi.hoisted(() => ({
  launch: vi.fn(), resume: vi.fn(), read: vi.fn(), queue: vi.fn(),
}));
vi.mock("next/server", () => ({after:mock.queue, NextResponse:Response}));
vi.mock("@/src/lib/env", () => ({getOneCEnv: () => ({})}));
vi.mock("@/src/modules/integration/services", () => ({
  createChunkedStockSyncService: () => ({getState:mock.read, continue:mock.resume}),
}));
vi.mock("@/src/modules/integration/sync/stock-sync-launcher", () => ({
  launchStockSync:mock.launch, STOCK_SYNC_IMMEDIATE_HOPS:2,
}));
const syncId="00000000-0000-4000-8000-000000000001";
const send = (hops: number, secret="fixture") => POST(new Request("https://invalid.example", {
  method:"POST", headers:{authorization:"Bearer "+secret},
  body:JSON.stringify({syncId,continuationHopsRemaining:hops}),
}));

describe("bounded stock continuation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("STOCK_SYNC_SECRET","fixture");
    mock.read.mockResolvedValue({status:"running",activeSyncId:syncId});
    mock.resume.mockResolvedValue({needsContinuation:true});
  });
  it("rejects unauthorized, excess budget and stale jobs before scheduling", async () => {
    expect((await send(1,"bad")).status).toBe(401);
    expect((await send(3)).status).toBe(400);
    mock.read.mockResolvedValueOnce({status:"succeeded"});
    expect((await send(2)).status).toBe(409);
    expect(mock.queue).not.toHaveBeenCalled();
  });
  it("decrements strictly and leaves lost handoffs to durable recovery",async () => {
    mock.launch.mockRejectedValueOnce(new Error("signal lost"));
    expect((await send(2)).status).toBe(202);
    await mock.queue.mock.calls[0][0]();
    expect(mock.launch).toHaveBeenCalledWith(syncId,undefined,1);
    await send(0);
    await mock.queue.mock.calls[1][0]();
    mock.resume.mockResolvedValueOnce({needsContinuation:false});
    await send(2);
    await mock.queue.mock.calls[2][0]();
    expect(mock.launch).toHaveBeenCalledOnce();
  });
});
