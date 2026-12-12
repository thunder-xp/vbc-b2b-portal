"use client";

import { Check, ShoppingCart } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { recordBehaviorInteraction } from "../../behavior-analytics/components/BehaviorViewEvent";
import { getCatalogCopy, usePartnerLocale } from "../../partner-locale";
import { addToCartAction } from "../actions/cart.actions";
import { notifyAuthoritativeCartCount } from "./cart-badge-events";

export function AddToCartButton({ productId, showQuantityLabel = true, compact, fromSearch }: { productId: string; showQuantityLabel?: boolean; compact?: boolean; fromSearch?: boolean }) {
  const copy = getCatalogCopy(usePartnerLocale());
  const [quantity, setQuantity] = useState(1);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return <div className={compact ? "relative shrink-0" : "space-y-1.5"}>
    <div className="flex flex-wrap gap-2">
    {!compact && <label className="grid gap-1 text-xs font-medium text-zinc-600"><span className={showQuantityLabel ? undefined : "sr-only"}>{copy.quantity}</span>
      <input aria-label={copy.quantity} className="h-11 w-24 rounded-md border border-zinc-300 px-3 text-center text-sm" max={9999} min={1} onChange={(event) => setQuantity(normalizeQuantity(event.target.valueAsNumber))} type="number" value={quantity} />
    </label>}
    <button aria-label={compact ? copy.addToCart : undefined} title={compact ? message ?? copy.addToCart : undefined}
      className={`mt-auto inline-flex h-11 items-center justify-center gap-2 rounded-md bg-emerald-700 ${compact ? "w-11" : "px-5"} text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:opacity-60`} disabled={pending} onClick={() => startTransition(async () => {
      setMessage(null);
      const result = await addToCartAction(productId, quantity);
      setMessage(result.success ? copy.addedToCart : copy.addFailed);
      if (result.success) {
        notifyAuthoritativeCartCount(result.data);
        recordBehaviorInteraction({ eventName: "product_added_to_cart", productId, quantity, route: fromSearch ? "/cabinet/catalog" : "/cabinet/catalog/product", sourceSurface: fromSearch ? "catalog_search" : "product_detail" });
        router.refresh();
      }
    })} type="button">
      {compact && message === copy.addedToCart ? <Check aria-hidden="true" className="size-5" /> : <ShoppingCart aria-hidden="true" className={compact ? "size-5" : "size-4"} />}
      <span className={compact ? "sr-only" : undefined}>{pending ? copy.adding : copy.addToCart}</span>
    </button>
    </div>
    {message && <p aria-live="polite" className={compact ? message === copy.addedToCart ? "sr-only" : "absolute bottom-0 right-0 z-10 w-44 rounded bg-rose-50 p-1 text-xs text-rose-900" : "text-xs font-medium text-emerald-700"}>{message}</p>}
  </div>;
}

function normalizeQuantity(value: number): number {
  return Number.isInteger(value) && value >= 1 && value <= 9999 ? value : 1;
}
