import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicFlights, PublicReadError, waitForPublicRead } from "../coalesce-public-miss";
import { budgets, PublicReadPool, type ReadKind } from "../public-read-pool";

afterEach(() => { vi.useRealTimers(); });

describe("anonymous read isolation", () => {
  it("shares delayed work across callers but not different keys or instances", async () => {
    const pool = new PublicReadPool();
    const job = Promise.withResolvers<number>();
    const read = vi.fn(() => job.promise);
    const first = pool.run("listing", "a", read);
    const cancel = new AbortController();
    const lost = waitForPublicRead(pool.run("listing", "a", read), cancel.signal);
    cancel.abort();
    await expect(lost).rejects.toThrow();
    expect(pool.run("listing", "a", read)).toBe(first);
    const other = pool.run("listing", "b", read);
    const remote = new PublicReadPool().run("listing", "a", read);
    job.resolve(42);
    expect(await Promise.all([first, other, remote])).toEqual([42, 42, 42]);
    expect(read).toHaveBeenCalledTimes(3);
    expect(pool.snapshot()).toMatchObject({ shared: 2, active: 0, pending: 0 });
  });

  it("bounds subscriptions even if callers abandon their waits", async () => {
    const flights = new PublicFlights();
    const job = Promise.withResolvers<number>();
    const get = () => flights.run("a", 1000, () => job.promise);
    const first = get();
    for (let i = 0; i < 128; i++) expect(get()).toBe(first);
    await expect(get()).rejects.toMatchObject({ reason: "overload" });
    job.resolve(1);
    await first;
    expect(flights.size).toBe(0);
  });

  it("aborts actual I/O and ignores late completion after the deadline", async () => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const slow = Promise.withResolvers<number>();
    const current = Promise.withResolvers<number>();
    const onAbort = vi.fn();
    const failed = expect(pool.run("search", "x", async signal => {
      signal.addEventListener("abort", onAbort);
      return slow.promise;
    })).rejects.toMatchObject({ reason: "timeout" });
    await vi.advanceTimersByTimeAsync(1701);
    await failed;
    expect(onAbort).toHaveBeenCalledOnce();
    expect(pool.snapshot()).toMatchObject({ pending: 0, active: 1, timeouts: 1 });
    const next = pool.run("search", "x", () => current.promise);
    slow.resolve(1);
    await vi.advanceTimersByTimeAsync(10);
    expect(pool.run("search", "x", () => slow.promise)).toBe(next);
    current.resolve(2);
    expect(await next).toBe(2);
    await vi.advanceTimersByTimeAsync(1400);
    expect(pool.snapshot().active).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("enforces queue admission, optional capacity and a global ceiling", async () => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const job = Promise.withResolvers<string>();
    const read = vi.fn(() => job.promise);
    const ops: ReadKind[] = ["facets", "related", "blogProduct", "product", "listing", "categories", "search", "hot"];
    const result = Promise.allSettled(Array.from({ length: 100 }, (_, i) => pool.run(ops[i % ops.length], String(i), read)));
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(6);
    expect(pool.snapshot()).toMatchObject({ peak: 6, maxQueue: 24 });
    await vi.advanceTimersByTimeAsync(Math.max(...Object.values(budgets).map(b => b.wait)) + 1);
    expect(pool.snapshot().queued).toBe(0);
    job.resolve("done");
    const completed = await result;
    expect(completed.filter(r => r.status === "fulfilled")).toHaveLength(6);
    expect(pool.snapshot()).toMatchObject({ rejected: 94, active: 0, pending: 0 });
  });

  it("allows one recovery probe and reopens only the affected dependency", async () => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const failure = async () => { throw new PublicReadError("upstream"); };
    for (let n = 0; n < 4; n++) await expect(pool.run("facets", "f", failure)).rejects.toMatchObject({ reason: "upstream" });
    await expect(pool.run("facets", "g", failure)).rejects.toMatchObject({ reason: "circuit" });
    expect(await pool.run("listing", "f", async () => [])).toEqual([]);
    await vi.advanceTimersByTimeAsync(3001);
    const probe = pool.run("facets", "p", failure);
    await expect(pool.run("facets", "p2", async () => 1)).rejects.toMatchObject({ reason: "circuit" });
    await expect(probe).rejects.toMatchObject({ reason: "upstream" });
    await vi.advanceTimersByTimeAsync(5501);
    expect(await pool.run("facets", "h", async () => 3)).toBe(3);
    expect(pool.snapshot()).toMatchObject({ probes: 2, recovered: 1, opened: 2, active: 0 });
  });

  it("does not treat user errors, no matches or a missing product as an outage", async () => {
    const pool = new PublicReadPool();
    for (let i = 0; i < 7; i++) {
      await expect(pool.run("product", "x", async () => { throw new Error("bad input"); })).rejects.toThrow("bad input");
    }
    expect(await pool.run("product", "x", async () => null)).toBeNull();
    expect(pool.snapshot().opened).toBe(0);
    expect(JSON.stringify(pool.snapshot())).not.toContain("bad input");
  });
});
