import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { cache } from "react";

// React memoizes RSC reads. Route handlers and server actions need an explicit
// lifetime. Opt in only at read boundaries, never across an access mutation.
const reads = new AsyncLocalStorage<Map<symbol, Map<string, Promise<unknown>>>>();

export function hasAccessReadScope(): boolean {
  return reads.getStore() !== undefined;
}

export function withAccessReads<T>(operation: () => Promise<T>): Promise<T> {
  return reads.run(new Map(), operation);
}

export function cacheAccessRead<Args extends string[], T>(load: (...args: Args) => Promise<T>) {
  const renderRead = cache(load);
  const key = Symbol();
  return (...args: Args): Promise<T> => {
    const scope = reads.getStore();
    if (!scope) return renderRead(...args);
    let entries = scope.get(key);
    if (!entries) {
      entries = new Map();
      scope.set(key, entries);
    }
    const identity = JSON.stringify(args);
    const existing = entries.get(identity);
    if (existing) return existing as Promise<T>;
    const pending = load(...args);
    entries.set(identity, pending);
    return pending;
  };
}
