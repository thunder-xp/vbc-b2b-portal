"use client";

import { useRef } from "react";
import { useCartWorkspace } from "../../orders/components/CartWorkspaceProvider";

type CampaignRequest = { cartId: string | null; requestId: string };

export function useCampaignCartRequest() {
  const cart = useCartWorkspace();
  const retry = useRef<CampaignRequest | null>(null);
  async function submit(send: (request: CampaignRequest) => Promise<boolean>) {
    await cart.add(async (cartId) => {
      if (retry.current?.cartId !== cartId) retry.current = { cartId, requestId: crypto.randomUUID() };
      const success = await send(retry.current);
      if (success) retry.current = null;
      return success;
    });
  }
  return { submit, busy: cart.busy || cart.active?.submitting };
}
