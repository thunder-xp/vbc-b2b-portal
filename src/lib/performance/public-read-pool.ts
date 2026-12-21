import { PublicFlights, PublicReadError } from "./coalesce-public-miss";

// Per Node instance, shared across route bundles. Data deadlines include queue time.
// Short optional queues leave capacity for products, category and detail reads.
export const budgets = {
  // At most one dispatched revision and one sealed-behind-it cohort.
  // Allow it to wait out the preceding RPC, then give it one I/O budget.
  // No extra SQL concurrency, cached token or retry.
  revision:   { slots: 1, wait: 1100, deadline: 1100 },
  listing:    { slots: 3, wait: 350, deadline: 2600 },
  hot:        { slots: 2, wait: 300, deadline: 2400 },
  search:     { slots: 4, wait: 450, deadline: 1700 },
  product:    { slots: 2, wait: 300, deadline: 2200 },
  categories: { slots: 1, wait: 250, deadline: 1800 },
  showcase:   { slots: 1, wait: 300, deadline: 2800 },
  facets:     { slots: 2, wait: 125, deadline: 1200 },
  related:    { slots: 1, wait: 100, deadline: 900 },
  blogProduct:  { slots: 1, wait: 80, deadline: 800 },
  blogCategory: { slots: 1, wait: 80, deadline: 800 },
} as const;

export type ReadKind = keyof typeof budgets;
type Lane = {
  running: number; failures: number; lastFailure: number; probe: boolean;
  retryAt: number; openedAt: number; generation: number; backoff: number;
};
// Reserve one permit for reads that make the page usable, and four queue
// positions for them. The total budget remains six, including revision reads.
// The 3 s statement budget starts after transport and admission in
// PostgREST. Allow for the observed dispatch-to-SQL gap (23 ms locally).
// A bounded quarantine cannot prove remote completion on a stalled network.
export const ABORT_HOLD_MS = 3000 + 100;
const priority: Record<ReadKind, number> = {
  revision: 0, product: 1, listing: 2, hot: 2, showcase: 2, categories: 3,
  search: 4, facets: 5, related: 6, blogProduct: 6, blogCategory: 6,
};
const isCritical = (kind: ReadKind) => priority[kind] < 4;
type SearchBatch = {
  id: number; dispatched: boolean; lastArrival: number;
  after?: Promise<void>; done: Promise<void>;
};

// The first search dispatches immediately. When a second group is needed,
// stop batching on completion, a quiet gap, or the hard ceiling. In local
// bursts the same key arrived every 9-18 ms, vs 160 ms in normal traffic.
// Waiting for an entire slow predecessor amplified downstream latency.
function waitForSearchBatch(batch: SearchBatch, started: number) {
  const until = started + 300;
  return new Promise<void>(resolve => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = Math.min(until, batch.lastArrival + 45) - performance.now();
      if (remaining <= 0) resolve();
      else timer = setTimeout(check, Math.ceil(remaining));
    };
    check();
    batch.after?.then(() => { clearTimeout(timer); resolve(); });
  });
}

type Ticket = { kind: ReadKind; started: number; admit: () => void; expire: () => void };
const lane = (): Lane => ({
  running: 0, failures: 0, lastFailure: 0, probe: false, retryAt: 0,
  openedAt: 0, generation: 0, backoff: 0,
});

export class PublicReadPool {
  private readonly flights = new PublicFlights();
  private readonly lanes = new Map<ReadKind, Lane>();
  private readonly queue: Ticket[] = [];
  private running = 0;
  private noncritical = 0;
  private revisionBatch = 0;
  private liveBatch = 0;
  private readonly searching = new Map<string, SearchBatch>();
  private optional = 0;
  private lastReport = 0;
  private readonly totals = {
    full: 0, partial: 0, criticalUnavailable: 0, revisions: 0, revisionConflicts: 0, permitHolds: 0,
    lookups: 0, regenerations: 0, expired: 0, degraded: 0, started: 0, peak: 0, maxQueue: 0, waitMs: 0, overflow: 0, timeouts: 0,
    unavailable: 0, opened: 0, blocked: 0, probes: 0, recovered: 0, recoveryMs: 0,
  };

  record(event: "lookups" | "regenerations" | "expired" | "degraded") {
    this.totals[event]++;
  }

  response(outcome: "full" | "partial" | "criticalUnavailable") {
    this.totals[outcome]++;
    this.report();
  }

  // Only batch callers admitted BEFORE dispatch. A later request must never
  // join an in-flight SELECT that may have taken a pre-publication snapshot.
  revision(read: (signal: AbortSignal) => Promise<string>) {
    return this.run("revision", String(this.revisionBatch), signal => {
      this.revisionBatch++;
      this.totals.revisions++;
      return read(signal);
    });
  }

  // An uncached suggestion request has no retained value to validate. Close
  // its cohort at dispatch. Later arrivals share ONE trailing read, never
  // the previous result, and wait without holding any permit. The same
  // flight deadline and capacity apply while waiting for the predecessor.
  liveSearch<T>(key: string, read: (signal: AbortSignal) => Promise<T>) {
    const previous = this.searching.get(key);
    const now = performance.now();
    const batch = previous && !previous.dispatched ? previous : {
      id: ++this.liveBatch, dispatched: false, lastArrival: now, after: previous?.done, done: Promise.resolve(),
    };
    batch.lastArrival = now;
    const before = this.flights.size;
    const result = this.run("search", "live:" + batch.id + ":" + key, signal => {
      batch.dispatched = true;
      return read(signal);
    }, batch);
    if (batch !== previous && this.flights.size > before) {
      this.searching.set(key, batch);
      const close = () => {
        if (this.searching.get(key) === batch) this.searching.delete(key);
      };
      batch.done = result.then(close, close);
    }
    return result;
  }

  snapshot() {
    return { ...this.totals, shared: this.flights.shared, rejected: this.flights.rejected + this.totals.overflow,
      pending: this.flights.size, active: this.running, queued: this.queue.length };
  }

  run<T>(kind: ReadKind, key: string, read: (signal: AbortSignal) => Promise<T>, batch?: SearchBatch) {
    const started = performance.now();
    return this.flights.run(kind + ":" + key, budgets[kind].deadline, async (signal, restartDeadline) => {
      const state = this.state(kind);
      this.check(state);
      if (batch?.after) {
        await waitForSearchBatch(batch, started);
        signal.throwIfAborted();
        this.check(state);
      }
      await this.acquire(kind, started);
      let dispatched: number | undefined;
      try {
        signal.throwIfAborted();
        // A queued call may have been admitted after another call opened the breaker.
        this.check(state);
        if (kind === "revision") restartDeadline();
        const generation = state.generation;
        if (state.retryAt) {
          state.probe = true;
          this.totals.probes++;
        }
        this.totals.started++;
        try {
          const value = await new Promise<T>((resolve, reject) => {
            const abort = () => reject(signal.reason);
            signal.addEventListener("abort", abort, { once: true });
            dispatched = performance.now();
            read(signal).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
          });
          signal.throwIfAborted();
          if (state.generation === generation) {
            if (state.probe) {
              this.totals.recovered++;
              this.totals.recoveryMs += Math.round(performance.now() - state.openedAt);
            }
            Object.assign(state, lane(), { running: state.running, generation });
          }
          return value;
        } catch (error) {
          const failure = signal.aborted ? signal.reason : error;
          if (failure instanceof PublicReadError && failure.reason === "revision") this.totals.revisionConflicts++;
          if (failure instanceof Error && failure.name === "PublicReadError" && "reason" in failure && (failure.reason === "timeout" || failure.reason === "upstream")) {
            if (failure.reason === "timeout") this.totals.timeouts++;
            else this.totals.unavailable++;
            if (generation === state.generation) this.fail(state);
          }
          throw failure;
        } finally {
          if (generation === state.generation) state.probe = false;
        }
      } finally {
        // PostgreSQL can continue after an HTTP abort. Avoid immediately
        // reusing this permit for the rest of the observed anon SQL budget.
        if (signal.aborted && dispatched !== undefined) {
          this.totals.permitHolds++;
          const remaining = Math.max(0, dispatched + ABORT_HOLD_MS - performance.now());
          setTimeout(() => this.release(kind), Math.ceil(remaining));
        } else this.release(kind);
      }
    });
  }

  private state(kind: ReadKind) {
    const state = this.lanes.get(kind) ?? lane();
    this.lanes.set(kind, state);
    return state;
  }

  private check(state: Lane) {
    if (state.probe || state.retryAt > performance.now()) {
      this.totals.blocked++;
      throw new PublicReadError("circuit");
    }
  }

  private fail(state: Lane) {
    const now = performance.now();
    if (now - state.lastFailure > 15_000) state.failures = 0;
    state.lastFailure = now;
    if (++state.failures < 4 && !state.probe) return;
    if (!state.probe) state.openedAt = now;
    state.probe = false;
    state.generation++;
    state.backoff = Math.min(15_000, state.backoff * 2 || 2500);
    state.retryAt = now + state.backoff + Math.random() * 500;
    this.totals.opened++;
  }

  private isOptional(kind: ReadKind) {
    return kind === "related" || kind === "facets" || kind === "blogCategory" || kind === "blogProduct";
  }

  private available(kind: ReadKind) {
    return this.running < 6 && (isCritical(kind) || this.noncritical < 5) && this.state(kind).running < budgets[kind].slots &&
      (!this.isOptional(kind) || this.optional < 2);
  }

  private acquire(kind: ReadKind, started: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const rejectBusy = () => {
        this.totals.overflow++;
        reject(new PublicReadError("overload"));
      };
      const reserve = () => {
        this.running++;
        if (!isCritical(kind)) this.noncritical++;
        this.state(kind).running++;
        if (this.isOptional(kind)) this.optional++;
        this.totals.peak = Math.max(this.totals.peak, this.running);
        this.totals.waitMs += Math.round(performance.now() - started);
        resolve();
      };
      if (this.available(kind)) return reserve();
      const expires = started + budgets[kind].wait;
      if (this.queue.length >= (isCritical(kind) ? 24 : 20) || performance.now() >= expires ||
        this.queue.filter(t => t.kind === kind).length >= budgets[kind].slots * 3) return rejectBusy();
      const ticket: Ticket = {
        kind, started,
        admit: () => {
          clearTimeout(timer);
          if (performance.now() >= expires) rejectBusy();
          else reserve();
        },
        expire: () => {
          const index = this.queue.indexOf(ticket);
          if (index >= 0) { this.queue.splice(index, 1); rejectBusy(); }
        },
      };
      const timer = setTimeout(ticket.expire, expires - performance.now());
      this.queue.push(ticket);
      this.totals.maxQueue = Math.max(this.totals.maxQueue, this.queue.length);
    });
  }

  private release(kind: ReadKind) {
    this.running--;
    if (!isCritical(kind)) this.noncritical--;
    this.state(kind).running--;
    if (this.isOptional(kind)) this.optional--;
    // Never hold a permit while waiting for a different lane.
    while (this.running < 6 && this.queue.length) {
      const now = performance.now();
      let next = -1;
      let rank = Infinity;
      // FIFO among peers. Once half the wait budget is consumed, eligible
      // tickets take precedence over fresh arrivals, without using the reserve.
      for (let i = 0; i < this.queue.length; i++) {
        const { kind: queued, started } = this.queue[i];
        if (!this.available(queued)) continue;
        const aged = now - started >= budgets[queued].wait / 2;
        const weight = aged ? -1 : priority[queued];
        if (weight < rank) { next = i; rank = weight; }
      }
      if (next < 0) break;
      this.queue.splice(next, 1)[0].admit();
    }
  }

  private report() {
    const now = performance.now();
    if (process.env.PERFORMANCE_DIAGNOSTICS_ENABLED !== "true" || now - this.lastReport < 60_000) return;
    this.lastReport = now;
    console.info(JSON.stringify({ event: "public_read_totals", ...this.snapshot() }));
  }
}

const scope = globalThis as typeof globalThis & { __novotechPublicReads?: PublicReadPool };
export const publicReads = scope.__novotechPublicReads ??= new PublicReadPool();
