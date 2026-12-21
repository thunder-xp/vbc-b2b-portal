// Process-local, anonymous reads only. Never retain settled values or caller credentials.
export type PublicFailure = "overload" | "timeout" | "circuit" | "upstream" | "revision";

export class PublicReadError extends Error {
  constructor(readonly reason: PublicFailure) {
    super("Public data is temporarily unavailable.");
    this.name = "PublicReadError";
  }
}

type Flight = { result: Promise<unknown>; followers: number };

export class PublicFlights {
  private readonly pending = new Map<string, Flight>();
  shared = 0;
  rejected = 0;

  get size() { return this.pending.size; }

  run<T>(key: string, timeoutMs: number, read: (signal: AbortSignal, restartDeadline: () => void) => Promise<T>): Promise<T> {
    const current = this.pending.get(key);
    if (current) {
      // Count subscriptions, including abandoned waits, until the operation settles.
      if (current.followers >= 128) return this.reject();
      current.followers++;
      this.shared++;
      return current.result as Promise<T>;
    }
    if (this.pending.size >= 64 || key.length > 32_768) return this.reject();

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const result = new Promise<T>((resolve, reject) => {
      const startDeadline = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const error = new PublicReadError("timeout");
          controller.abort(error);
          reject(error);
        }, timeoutMs);
      };
      startDeadline();
      // Publish the entry before invoking even a re-entrant or synchronously throwing loader.
      queueMicrotask(() => {
        try { read(controller.signal, startDeadline).then(resolve, reject); } catch (error) { reject(error); }
      });
    }).finally(() => {
      clearTimeout(timer);
      if (this.pending.get(key)?.result === result) this.pending.delete(key);
    });
    this.pending.set(key, { result, followers: 0 });
    return result;
  }

  private reject() {
    this.rejected++;
    return Promise.reject(new PublicReadError("overload"));
  }
}

export function coalescePublicMiss<Args extends string[], T>(read: (...args: Args) => Promise<T>) {
  const flights = new PublicFlights();
  return (...args: Args) => flights.run(JSON.stringify(args), 3000, () => read(...args));
}

// Client cancellation only detaches this waiter. Only the shared deadline may cancel the RPC.
export function waitForPublicRead<T>(result: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
    result.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}
