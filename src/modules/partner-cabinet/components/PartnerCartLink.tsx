"use client";

import { ShoppingCart } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CART_UPDATED_EVENT } from "../../orders/components/cart-badge-events";
import { useCartWorkspace } from "../../orders/components/CartWorkspaceProvider";

export function PartnerCartLink({
  cartLabel,
  initialCount,
  positionsLabel,
  mobile,
}: {
  cartLabel: string;
  initialCount: number;
  positionsLabel: string;
  mobile?: { href: string; current: boolean };
}) {
  const { active, workspace, countsPending } = useCartWorkspace();
  const base = active?.totalUnitCount ?? initialCount;
  const [eventCount, setEventCount] = useState<{ base: number; workspace: typeof workspace; value: number } | null>(null);
  const count = eventCount?.base === base && eventCount.workspace === workspace ? eventCount.value : base;

  useEffect(() => {
    const handleCartUpdated = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.cartId !== undefined && event.detail.cartId !== (active?.id ?? null)) return;
      const totalUnitCount = event instanceof CustomEvent && typeof event.detail?.totalUnitCount === "number"
        ? event.detail.totalUnitCount
        : Number.NaN;
      if (Number.isFinite(totalUnitCount) && totalUnitCount >= 0) {
        setEventCount({ base, workspace, value: Math.trunc(totalUnitCount) });
      }
    };
    window.addEventListener(CART_UPDATED_EVENT, handleCartUpdated);
    return () => window.removeEventListener(CART_UPDATED_EVENT, handleCartUpdated);
  }, [active?.id, base, workspace]);

  const label = countsPending ? cartLabel : `${cartLabel}: ${count} ${positionsLabel}`;
  if (mobile) return (
    <Link aria-label={label} aria-current={mobile.current ? "page" : undefined} href={mobile.href} prefetch={false}>
      <span>
        <ShoppingCart aria-hidden size={23} />
        {!countsPending && count > 0 && <span data-mobile-cart-count>{count > 99 ? "99+" : count}</span>}
      </span>
      {cartLabel}
    </Link>
  );

  return <Link aria-label={label} className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-zinc-300 bg-white text-zinc-700 transition hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600" data-header-control="cart" href="/cabinet/cart" prefetch={false}>
    <ShoppingCart aria-hidden="true" className="size-[19px]" />
    {!countsPending && count > 0 ? <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-emerald-700 px-1 text-center text-[11px] font-semibold leading-5 text-white">{count > 99 ? "99+" : count}</span> : null}
  </Link>;
}
