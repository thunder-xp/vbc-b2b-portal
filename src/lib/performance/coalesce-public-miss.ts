// Only for anonymous public reads. Never share user context or settled results.
export function coalescePublicMiss<Args extends string[], T>(read: (...args: Args) => Promise<T>) {
  const pending = new Map<string, { started: number; result: Promise<T> }>();
  return (...args: Args): Promise<T> => {
    const key = JSON.stringify(args);
    const now = performance.now();
    const previous = pending.get(key);
    if (previous && now - previous.started < 100) return previous.result;
    if (pending.size >= 64) {
      for (const [k, item] of pending) if (now - item.started >= 100) pending.delete(k);
      if (pending.size >= 64) return read(...args);
    }
    const result = read(...args).finally(() => {
      if (pending.get(key)?.result === result) pending.delete(key);
    });
    pending.set(key, { started: now, result });
    return result;
  };
}
