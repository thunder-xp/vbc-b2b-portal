import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLiveCommerceSelection } from "../../catalog/components/LiveCommerceSelectionProvider";
import { cartChannel } from "./cart-badge-events";
import { useCartWorkspace } from "./CartWorkspaceProvider";
import { repeatBatchAction } from "../actions/repeat-batch.action";
import type { BatchResponse, RepeatOperation } from "../services/repeat-batch";

type Review = Extract<BatchResponse, { state: "review" }>;

export function useRepeatBatch(cartId: string | null, onDenied: () => void, prices: ReadonlyMap<string, number | null>) {
  const { scope, items, operation, beginBatch, finishBatch } = useLiveCommerceSelection();
  const router = useRouter();
  const cart = useCartWorkspace();
  const pending = useRef(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<"failed" | "changed" | "denied" | "applied" | "unknown">();
  const [result, setResult] = useState<{ source?: typeof items; baseline: typeof prices; data: Review; previous?: Review }>();
  const current = useRef<typeof items | null>(null);
  useLayoutEffect(() => {
    current.current = items;
    return () => { current.current = null; };
  }, [items]);
  const superseded = result?.data.rows.some(row => prices.has(row.id) &&
    prices.get(row.id) !== row.price && prices.get(row.id) !== result.baseline.get(row.id));
  const ready = result?.source === items && !superseded && !cart.countsPending ? result.data : undefined;

  // Invalidate the write proof immediately, without reverting the displayed
  // quote to the older page snapshot during reconciliation.
  function invalidate() {
    setResult(last => last && { data: last.data, baseline: last.baseline });
  }
  const [retry, setRetry] = useState(false);

  const [recheck, setRecheck] = useState(0);
  const external = useRef(false);

  function denied() {
    setResult(undefined);
    setMessage("denied");
    onDenied();
    router.refresh();
  }

  async function review(changed = false, previous?: Review) {
    invalidate();
    if (!scope || !cartId) return;
    const data = await repeatBatchAction(scope, cartId, items.map(({ id, quantity }) => ({ id, quantity })), "review");
    if (current.current !== items) return;
    if (data.state !== "review" || data.rows.length !== items.length ||
        data.rows.some((row, i) => row.id !== items[i]?.id || row.sku !== items[i]?.sku || row.added !== items[i]?.quantity)) {
      if (data.state === "denied") denied();
      else setMessage("failed");
      return;
    }
    const repriced = data.rows.some(row => prices.has(row.id) && prices.get(row.id) !== row.price);
    setMessage(changed || repriced ? "changed" : undefined);
    setResult({ source: items, data, previous, baseline: prices });
    if (repriced) router.refresh();
  }

  async function reconcile(previous?: Review, background = false) {
    invalidate();
    const sameCart = await cart.reconcile();
    if (sameCart && items.length && (!background || previous)) await review(true, previous);
    else if (!sameCart) setMessage("failed");
    setRecheck(n => n + 1);
  }

  const checkOtherTab = useEffectEvent(async () => {
    if (!external.current || document.hidden || pending.current || cart.busy || operation || message === "applied") return;
    external.current = false;
    pending.current = true;
    setLoading(true);
    try { await reconcile(ready, true); }
    catch { setMessage("failed"); }
    finally { pending.current = false; setLoading(false); }
  });

  useEffect(() => {
    if (!cartId) return;
    const channel = cartChannel(cartId);
    if (!channel) return;
    const resume = () => { void checkOtherTab(); };
    channel.onmessage = () => { external.current = true; resume(); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      channel.close();
      document.removeEventListener("visibilitychange", resume);
    };
  }, [cartId]);

  useEffect(() => {
    if (!external.current || cart.busy || loading) return;
    // Drain an invalidation received while a write held the workspace lock.
    let subscribed = true;
    queueMicrotask(() => { if (subscribed) void checkOtherTab(); });
    return () => { subscribed = false; };
  }, [cart.busy, loading]);

  async function run() {
    if (message === "applied" || message === "denied" || !scope || !cartId || pending.current || !items.length || cart.busy) return;
    pending.current = true;
    setLoading(true);
    setMessage(undefined);
    try {
      const op: RepeatOperation | undefined = operation ?? (ready?.intent ? {
        ...ready.intent, cart: cartId, lines: items.map(({ id, quantity }) => ({ id, quantity })),
      } : undefined);
      if (!op) return cart.countsPending ? await reconcile() : await review();
      if (op.cart !== cartId) return;
      let changed = false;
      await cart.add(async target => {
        if (target !== cartId || (!operation && !beginBatch(op))) {
          setMessage("failed");
          return false;
        }
        const request = (mode: "commit" | "status") =>
          repeatBatchAction(scope, cartId, op.lines, mode, { key: op.key, proof: op.proof })
            .catch(() => ({ state: "unknown" } as const));
        const mode = operation && !retry ? "status" : "commit";
        let reply = await request(mode);
        // A transport failure can mean COMMIT succeeded. Never infer it from totals.
        if (mode === "commit" && reply.state === "unknown") reply = await request("status");
        if (reply.state === "applied") {
          finishBatch(op, true);
          setMessage("applied");
          router.push("/cabinet/cart");
          return true;
        }
        if (reply.state === "unknown" || reply.state === "review") {
          setRetry(true);
          setMessage("unknown");
          return false;
        }
        setRetry(false);
        if (reply.state === "denied") {
          if (!operation) finishBatch(op, false);
          denied();
          return false;
        }
        finishBatch(op, false);
        changed = true;
        return false;
      });
      if (changed) await reconcile(ready);
    } catch {
      setMessage("failed");
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  const previous = ready ? result?.previous : undefined;
  return { run, loading, message, retry, operation, ready, previous, recheck, quotes: superseded ? undefined : result?.data.rows, baseline: result?.baseline };
}
