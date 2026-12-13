"use client";

import { Check, ShoppingCart } from "lucide-react";
import { useEffect, useState } from "react";

import { recordBehaviorInteraction } from "../../behavior-analytics/components/BehaviorViewEvent";
import type { BehaviorEventName } from "../../behavior-analytics/types";
import { getCatalogCopy, usePartnerLocale } from "../../partner-locale";
import { addToCartAction } from "../actions/cart.actions";
import { useCartWorkspace } from "./CartWorkspaceProvider";

export function AddToCartButton({ productId, showQuantityLabel = true, compact, fromSearch, origin, selectedQuantity, onSuccess }: {
  productId: string;
  showQuantityLabel?: boolean;
  compact?: boolean;
  fromSearch?: boolean;
  origin?: { route: string; sourceSurface: string; successEventName?: BehaviorEventName };
  selectedQuantity?: number | null;
  onSuccess?: () => void;
}) {
  const locale = usePartnerLocale();
  const copy = getCatalogCopy(locale);
  const [inputQuantity, setQuantity] = useState(1);
  const quantity = selectedQuantity === undefined ? inputQuantity : selectedQuantity;
  const [feedback, setFeedback] = useState<{ cartId: string | null; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  const { add, name, busy, active } = useCartWorkspace();
  const message = feedback?.cartId === (active?.id ?? null) ? feedback.message : null;
  const confirmed = message === copy.addedToCart;
  useEffect(() => {
    if (feedback?.message !== copy.addedToCart) return;
    const timer = window.setTimeout(() => setFeedback(null), 2000);
    return () => window.clearTimeout(timer);
  }, [feedback, copy.addedToCart]);
  const label = `${copy.addToCart} · ${name}`;
  return <div className={compact ? "relative shrink-0" : "min-w-0 max-w-full space-y-1.5"}>
    <div className="flex min-w-0 max-w-full flex-wrap gap-2">
    {!compact && selectedQuantity === undefined && <label className="grid gap-1 text-xs font-medium text-zinc-600"><span className={showQuantityLabel ? undefined : "sr-only"}>{copy.quantity}</span>
      <input aria-label={copy.quantity} className="h-11 w-24 rounded-md border border-zinc-300 px-3 text-center text-sm" max={9999} min={1} onChange={(event) => setQuantity(normalizeQuantity(event.target.valueAsNumber))} type="number" value={inputQuantity} />
    </label>}
    <button aria-label={compact && active?.name ? label : copy.addToCart} title={label}
      data-product-card-primary-action data-action-level="primary" data-cart-confirmed={confirmed || undefined}
      className={`mt-auto inline-flex h-11 min-h-11 min-w-0 max-w-full items-center justify-center gap-2 rounded-md bg-emerald-700 ${compact ? "w-11" : selectedQuantity !== undefined ? "w-full px-2" : "px-5"} text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:opacity-60`} disabled={pending || busy || active?.submitting || quantity === null} onClick={async () => {
      if (quantity === null) return;
      setFeedback(null);
      setPending(true);
      await add(async (cartId) => {
        const result = await addToCartAction(productId, quantity, cartId);
        setFeedback({ cartId, message: result.success ? copy.addedToCart : copy.addFailed });
        if (!result.success) return false;
        recordBehaviorInteraction({
          eventName: origin?.successEventName ?? "product_added_to_cart",
          productId, quantity,
          route: origin?.route ?? (fromSearch ? "/cabinet/catalog" : "/cabinet/catalog/product"),
          sourceSurface: origin?.sourceSurface ?? (fromSearch ? "catalog_search" : "product_detail"),
        });
        onSuccess?.();
        return result.data;
      }).finally(() => setPending(false));
    }} type="button">
      {confirmed ? <Check aria-hidden="true" className="size-5" /> : <ShoppingCart aria-hidden="true" className={compact ? "size-5" : "size-4"} />}
      <span className={compact ? "sr-only" : "truncate"}>{pending ? copy.adding : confirmed ? (locale === "ro" ? "Adăugat" : "Готово") : copy.addToCart}</span>
    </button>
    </div>
    <span aria-live="polite" className="sr-only">{confirmed ? `${message} · ${name}` : ""}</span>
    {message && !confirmed && <p role="alert" className={compact ? "absolute bottom-0 right-0 z-10 w-44 rounded bg-rose-50 p-1 text-xs text-rose-900" : "text-xs font-medium text-rose-700"}>{message}</p>}
  </div>;
}

function normalizeQuantity(value: number): number {
  return Number.isInteger(value) && value >= 1 && value <= 9999 ? value : 1;
}
