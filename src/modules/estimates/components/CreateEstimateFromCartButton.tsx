"use client";

import { Calculator } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";

import { recordBehaviorInteraction } from "../../behavior-analytics/components";
import { useCartWorkspace } from "../../orders/components/CartWorkspaceProvider";
import { getEstimatesCopy, usePartnerLocale } from "../../partner-locale";
import { ConfirmationDialog } from "../../platform-ui";
import { createEstimateFromCartAction } from "../actions/lifecycle.actions";

export function CreateEstimateFromCartButton() {
  const router = useRouter();
  const copy = getEstimatesCopy(usePartnerLocale());
  const { workspace, active, copy: cartCopy } = useCartWorkspace();
  const [open, setOpen] = useState(false);
  const [cartId, setCartId] = useState("");
  const [name, setName] = useState("");
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const request = useRef<{ key: string; cartId: string; name: string } | null>(null);
  const locked = useRef(false);
  const carts = workspace?.carts.filter((cart) => !cart.submitting) ?? [];
  const selected = carts.find((cart) => cart.id === cartId);

  function chooseCart(id: string) {
    setCartId(id);
    setFailed(false);
    setName(carts.find((cart) => cart.id === id)?.name ?? copy.fromCartTitle);
  }

  function create() {
    if (locked.current || !selected || !name.trim()) return;
    if (request.current?.cartId !== cartId || request.current.name !== name.trim()) {
      request.current = { cartId, name: name.trim(), key: crypto.randomUUID() };
    }
    const intent = request.current;
    locked.current = true;
    setFailed(false);
    startTransition(async () => {
      const result = await createEstimateFromCartAction(intent.name, intent.key, intent.cartId).catch(() => null);
      if (!result?.success) {
        locked.current = false;
        setFailed(true);
        return;
      }
      // The cart import requires at least one authoritative product.
      recordBehaviorInteraction({ eventName: "estimate_created", route: "/cabinet/estimates", sourceSurface: "project_cart" });
      recordBehaviorInteraction({ eventName: "estimate_product_added", route: "/cabinet/estimates", sourceSurface: "estimate_first_product" });
      setOpen(false);
      router.push(`/cabinet/estimates/${result.data.estimateId}`);
    });
  }

  return <>
    <button
      className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold"
      onClick={() => {
        chooseCart((!active?.submitting && active?.positionCount ? active : carts.find((cart) => cart.positionCount) ?? carts[0])?.id ?? "");
        setOpen(true);
      }}
      type="button"
    >
      <Calculator className="size-4" />
      {copy.fromCart}
    </button>
    {open && createPortal(<ConfirmationDialog
      confirmDisabled={!selected || !name.trim()}
      confirmLabel={pending ? copy.creating : copy.createEstimate}
      consequence={copy.fromCartHint}
      onCancel={() => setOpen(false)}
      onConfirm={create}
      open
      pending={pending}
      title={copy.fromCartTitle}
    >
      {carts.length ? <fieldset className="space-y-3 text-sm font-medium" disabled={pending}>
        <label className="block">
          {cartCopy.choose}
          <select className="mt-1 h-11 w-full rounded-md border border-zinc-300 bg-white px-3" onChange={(event) => chooseCart(event.target.value)} value={cartId}>
            {carts.map((cart) => <option key={cart.id} value={cart.id}>{cart.name ?? cartCopy.main} · {cart.positionCount} {cartCopy.positions}</option>)}
          </select>
        </label>
        <label className="block">
          {copy.name}
          <input className="mt-1 h-11 w-full rounded-md border border-zinc-300 px-3" maxLength={200} onChange={(event) => setName(event.target.value)} required value={name} />
        </label>
      </fieldset> : <p className="text-sm">{copy.cartEmpty}</p>}
      {failed && <p className="mt-2 text-sm text-red-700" role="alert">{selected?.positionCount === 0 ? copy.cartEmpty : copy.createError}</p>}
    </ConfirmationDialog>, document.body)}
  </>;
}
