import { expect, vi, it, afterEach } from "vitest";
import {
  persistHistoryPage,
  SupabaseGlobalOrderHistoryRepository,
} from "../supabase/global-order-history.supabase-repository";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/src/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc }),
}));
afterEach(() => {
  vi.useRealTimers();
  rpc.mockReset();
});
it("replays the same checkpoint and payload on an aborted transaction only", async () => {
  vi.useFakeTimers();
  rpc
    .mockResolvedValueOnce({ error: { code: "40P01" } })
    .mockResolvedValueOnce({
      error: null,
      data: { nextPhase: "headers", updated: 12 },
    });
  const result = new SupabaseGlobalOrderHistoryRepository().persistHeaderPage({
    headers: [],
    cursor: "9000",
    nextCursor: "10000",
    hasMore: true,
    lockToken: "qa",
    counterpartyMetrics: {},
  });
  await vi.runAllTimersAsync();
  expect((await result).updated).toBe(12);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
});
it("bounds deadlock retries and propagates the final database failure", async () => {
  vi.useFakeTimers();
  const aborted = { error: { code: "40P01" } };
  rpc.mockResolvedValue(aborted);
  const result = persistHistoryPage(rpc);
  await vi.runAllTimersAsync();
  expect(await result).toEqual(aborted);
  expect(rpc).toHaveBeenCalledTimes(3);
});
it.each(["40001", "42501", "57014", "23505"])(
  "does not replay %s",
  async (code) => {
    const failure = { error: { code } };
    rpc.mockResolvedValue(failure);
    expect(await persistHistoryPage(rpc)).toBe(failure);
    expect(rpc).toHaveBeenCalledOnce();
  },
);
it("does not retry unknown commit outcome", async () => {
  rpc.mockRejectedValue(new Error("network"));
  await expect(persistHistoryPage(rpc)).rejects.toThrow("network");
  expect(rpc).toHaveBeenCalledOnce();
});
