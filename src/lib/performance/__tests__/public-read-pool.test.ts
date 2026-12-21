import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicFlights, PublicReadError, waitForPublicRead } from "../coalesce-public-miss";
import { ABORT_HOLD_MS, budgets, PublicReadPool, type ReadKind } from "../public-read-pool";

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
    await vi.advanceTimersByTimeAsync(ABORT_HOLD_MS - 1701);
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
    await vi.advanceTimersByTimeAsync(Math.max(...ops.map(kind => budgets[kind].wait)) + 1);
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

  it("reserves critical capacity under four searches and two facets without increasing the ceiling", async () => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const job = Promise.withResolvers<string>();
    const calls = Array.from({length: 6}, (_, i) => pool.run(i < 4 ? "search" : "facets", String(i), () => job.promise));
    await vi.advanceTimersByTimeAsync(1);
    expect(pool.snapshot()).toMatchObject({ active: 5, queued: 1 });
    for (const kind of ["product", "listing", "categories"] as const) {
      await expect(pool.run(kind, "key", async () => kind)).resolves.toBe(kind);
    }
    expect(pool.snapshot().peak).toBe(6);
    job.resolve("done");
    await Promise.all(calls);
    expect(pool.snapshot()).toMatchObject({ active: 0, queued: 0, rejected: 0 });
  });

  it("retains an aborted permit from dispatch, excluding time in admission", async () => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const job = Promise.withResolvers<string>();
    const calls = Array.from({length: 4}, (_, i) => pool.run("search", String(i), () => job.promise));
    const late = expect(pool.run("search", "queued", async () => new Promise<string>(() => {})))
      .rejects.toMatchObject({ reason: "timeout" });
    await vi.advanceTimersByTimeAsync(380);
    job.resolve("done");
    await Promise.all(calls);
    await vi.advanceTimersByTimeAsync(ABORT_HOLD_MS - 1);
    await late;
    expect(pool.snapshot()).toMatchObject({ active: 1, permitHolds: 1 });
    await vi.advanceTimersByTimeAsync(1);
    expect(pool.snapshot().active).toBe(0);
  });

  it.each([20, 50, 100, 250, 350, 450, 750, 1000])(
    "keeps post-dispatch revision callers separate behind a %i ms read", async delay => {
      vi.useFakeTimers();
      const pool = new PublicReadPool();
      let count = 0;
      const read = async () => {
        const snapshot = ++count;
        await new Promise(resolve => setTimeout(resolve, delay));
        return String(snapshot);
      };
      const first = pool.revision(read);
      await vi.advanceTimersByTimeAsync(1);
      const following = Array.from({ length: 99 }, () => pool.revision(read));
      await vi.advanceTimersByTimeAsync(1);
      expect(pool.snapshot()).toMatchObject({ active: 1, queued: 1 });
      await vi.advanceTimersByTimeAsync(delay * 2);
      expect(await first).toBe("1");
      expect(await Promise.all(following)).toEqual(Array(99).fill("2"));
      expect(pool.snapshot()).toMatchObject({ revisions: 2, active: 0, overflow: 0, peak: 1, queued: 0 });
    },
  );

  it.each([1500, 3000])("holds the timed-out revision permit then recovers (%i ms)", async delay => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const job = pool.revision(async () => {
      await new Promise(resolve => setTimeout(resolve, delay));
      return "obsolete";
    });
    const failure = expect(job).rejects.toMatchObject({ reason: "timeout" });
    await vi.advanceTimersByTimeAsync(1101);
    await failure;
    expect(pool.snapshot()).toMatchObject({ active: 1, timeouts: 1, permitHolds: 1 });
    await vi.advanceTimersByTimeAsync(ABORT_HOLD_MS - 1101);
    expect(pool.snapshot()).toMatchObject({ active: 0, queued: 0 });
    const fresh = pool.revision(async () => "current");
    await vi.advanceTimersByTimeAsync(1);
    expect(await fresh).toBe("current");
  });

  it("seals the batch at dispatch and refreshes the revision even across a slow SELECT", async () => {
    const pool = new PublicReadPool();
    const pending = Promise.withResolvers<string>();
    const started = Promise.withResolvers<void>();
    const one = pool.revision(() => { started.resolve(); return pending.promise; });
    const peer = pool.revision(async () => "unexpected");
    await started.promise;
    const two = pool.revision(async () => "new");
    pending.resolve("old");
    expect(await Promise.all([one, peer, two])).toEqual(["old", "old", "new"]);
    expect(pool.snapshot()).toMatchObject({ revisions: 2, pending: 0 });
  });

  it("prioritizes eligible critical reads then promotes older optional requests", async () => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const holds = Array.from({length:6}, () => Promise.withResolvers<void>());
    const order: string[] = [];
    const busy = (["listing","listing","listing","product","categories","search"] as const)
      .map((kind,i)=>pool.run(kind,String(i),()=>holds[i].promise));
    await vi.advanceTimersByTimeAsync(1);
    const enqueue = (kind: ReadKind) => pool.run(kind,"next",async()=>{ order.push(kind); });
    const older = enqueue("related");
    await vi.advanceTimersByTimeAsync(60);
    const other = enqueue("facets");
    const product = enqueue("product");
    await vi.advanceTimersByTimeAsync(1);
    holds[0].resolve();
    await Promise.all([older,other,product]);
    expect(order).toEqual(["related","product","facets"]);
    holds.forEach(h=>h.resolve());
    await Promise.all(busy);
  });

  it("does not serialize normal searches behind a stalled response, even across a publication", async () => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const slow = Promise.withResolvers<string>();
    const old = pool.liveSearch("needle", () => slow.promise);
    await vi.advanceTimersByTimeAsync(160);
    const next = pool.liveSearch("needle", async () => "current");
    await vi.advanceTimersByTimeAsync(46);
    expect(await next).toBe("current");
    expect(pool.snapshot()).toMatchObject({ active: 1, started: 2 });
    slow.resolve("old");
    expect(await old).toBe("old");
  });

  it("bounds trailing batch time under sustained identical traffic without holding a permit", async () => {
    vi.useFakeTimers();
    const pool = new PublicReadPool();
    const slow = Promise.withResolvers<string>();
    const old = pool.liveSearch("needle", () => slow.promise);
    await vi.advanceTimersByTimeAsync(1);
    const read = vi.fn(async () => "current");
    const jobs = [];
    for (let i = 0; i < 30; i++) {
      jobs.push(pool.liveSearch("needle", read));
      expect(pool.snapshot().active).toBe(1);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(read).toHaveBeenCalledOnce();
    expect(await Promise.all(jobs)).toEqual(Array(30).fill("current"));
    slow.resolve("old");
    await old;
  });

  it("groups live search requests only before dispatch without joining old publication results", async () => {
    const pool = new PublicReadPool();
    const old = Promise.withResolvers<string>();
    const dispatched = Promise.withResolvers<void>();
    const first = pool.liveSearch("needle", () => { dispatched.resolve(); return old.promise; });
    expect(pool.liveSearch("needle", async () => "unexpected")).toBe(first);
    await dispatched.promise;
    const read = vi.fn(async () => "new");
    const next = Array.from({ length: 31 }, () => pool.liveSearch("needle", read));
    expect(pool.snapshot().active).toBe(1);
    old.resolve("old");
    expect(await first).toBe("old");
    expect(await Promise.all(next)).toEqual(Array(31).fill("new"));
    expect(read).toHaveBeenCalledOnce();
    expect(pool.snapshot()).toMatchObject({ pending: 0, active: 0 });
    expect(await pool.liveSearch("needle", async () => "next")).toBe("next");
  });
});
