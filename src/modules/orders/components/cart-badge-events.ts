export const CART_UPDATED_EVENT = "novotech:cart-updated";

// Invalidation only. No commercial values or permissions pass between tabs.
export function cartChannel(id: string) {
  try { return new BroadcastChannel(CART_UPDATED_EVENT + ":" + id); }
  catch { return null; }
}

export function invalidateOtherTabs(id?: string | null) {
  if (!id) return;
  const channel = cartChannel(id);
  try { channel?.postMessage("changed"); }
  finally { channel?.close(); }
}

export function notifyAuthoritativeCartCount(totalUnitCount: number, cartId?: string | null): void {
  if (!Number.isFinite(totalUnitCount) || totalUnitCount < 0) return;
  invalidateOtherTabs(cartId);
  window.dispatchEvent(new CustomEvent(CART_UPDATED_EVENT, {
    detail: { totalUnitCount: Math.trunc(totalUnitCount), cartId },
  }));
}
