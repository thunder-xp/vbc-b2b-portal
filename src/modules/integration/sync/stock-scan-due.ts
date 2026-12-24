// The daily start remains the backstop. Use the existing idle checkpoint
// route for intervening scans. Neither a heartbeat nor completion time
// advances the snapshot clock. A failed run follows its own recovery policy.
type Observation = {
  status: string;
  activeSyncId: string | null;
  startedAt: string | null;
  snapshotTime: string | null;
};

export function stockScanDue(state: Observation, now = Date.now()) {
  if (state.status !== "succeeded" || state.activeSyncId) return false;
  const observed = Math.min(Date.parse(state.snapshotTime ?? ""), Date.parse(state.startedAt ?? ""));
  // Unknown clocks must neither cause 15-minute restarts nor suppress the backstop.
  if (!Number.isFinite(observed) || observed > now) return null;
  return now - observed >= 2 * 60 * 60 * 1_000;
}
