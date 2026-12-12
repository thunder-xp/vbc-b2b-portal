"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";

import type { ActionResult } from "../../access-control/actions/action-result";
import { getCartWorkspaceCopy, usePartnerLocale } from "../../partner-locale";
import { getCartWorkspaceAction } from "../actions/cart.actions";
import type { CartWorkspaceDto } from "../services/cart.service";
import { notifyAuthoritativeCartCount } from "./cart-badge-events";

type WorkspaceMutation = () => Promise<ActionResult<CartWorkspaceDto>>;
type AddMutation = (cartId: string | null) => Promise<number | boolean>;
type CartWorkspace = {
  workspace: CartWorkspaceDto | null;
  busy: boolean;
  change: (operation: WorkspaceMutation, confirmation?: string) => Promise<boolean>;
  add: (operation: AddMutation) => Promise<boolean>;
};

const CartContext = createContext<CartWorkspace>({
  workspace: null,
  busy: false,
  change: async () => false,
  add: async (operation) => (await operation(null)) !== false,
});

export function useCartWorkspace() {
  const context = useContext(CartContext);
  const copy = getCartWorkspaceCopy(usePartnerLocale());
  const active = context.workspace?.carts.find((cart) => cart.id === context.workspace?.activeCartId);
  return { ...context, copy, active, name: active?.name ?? copy.main };
}

export function CartWorkspaceProvider({ initial, children }: { initial: CartWorkspaceDto | null; children: ReactNode }) {
  const router = useRouter();
  const copy = getCartWorkspaceCopy(usePartnerLocale());
  const [override, setOverride] = useState<{ base: typeof initial; value: CartWorkspaceDto } | null>(null);
  const workspace = override && override.base === initial ? override.value : initial;
  const active = workspace?.carts.find((cart) => cart.id === workspace.activeCartId);
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [refreshing, refresh] = useTransition();
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const busy = pending || refreshing || !workspace;

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), notice.failed ? 5500 : 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Capture the visible destination before any await. Even same-tick clicks must
  // not start a switch while an add (including a selection) is in progress.
  async function run(operation: () => Promise<boolean>) {
    if (locked.current || busy) return false;
    locked.current = true;
    setPending(true);
    setNotice(null);
    try {
      return await operation();
    } catch {
      setNotice({ text: copy.failure, failed: true });
      return false;
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  function change(operation: WorkspaceMutation, confirmation?: string) {
    return run(async () => {
      const result = await operation();
      if (!result.success) {
        setNotice({ text: confirmation ? copy.transferFailure : copy.failure, failed: true });
        return false;
      }
      if (confirmation) setNotice({ text: confirmation, failed: false });
      refresh(() => {
        setOverride({ base: initial, value: result.data });
        // revalidatePath("/cabinet/cart") already returns the updated cart in
        // the action response. Only offers need a separate eligibility read.
        if (/^\/cabinet\/offers(\/|$)/.test(window.location.pathname)) router.refresh();
      });
      return true;
    });
  }

  function add(operation: AddMutation) {
    return run(async () => {
      const count = await operation(active?.id ?? null);
      if (count === false) return false;
      setNotice({ text: `${copy.added} · ${active?.name ?? copy.main}`, failed: false });
      if (typeof count === "number") notifyAuthoritativeCartCount(count, active?.id ?? null);
      // First insert materialises the default cart. Campaign writes do not return a badge count.
      if (!active || typeof count !== "number") {
        // A failed summary read must not make an acknowledged write look retryable.
        const result = await getCartWorkspaceAction().catch(() => null);
        if (result?.success) setOverride({ base: initial, value: result.data });
        else refresh(() => router.refresh());
      }
      return true;
    });
  }

  return <CartContext.Provider value={{ workspace, busy, change, add }}>
    {children}
    {notice && <div role={notice.failed ? "alert" : "status"} className={`pointer-events-none fixed inset-x-3 bottom-24 z-[80] mx-auto w-fit max-w-[calc(100%-1.5rem)] break-words rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg ${notice.failed ? "bg-rose-800" : "bg-emerald-800"}`}>{notice.text}</div>}
  </CartContext.Provider>;
}
