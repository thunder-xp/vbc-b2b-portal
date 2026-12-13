import "server-only";

import { getPartnerWorkspaceContextAction } from "../../partner-cabinet/actions/workspace-context.action";
import { getProductCommercialViewsAction } from "../../pricing-inventory/actions/product-commercial-views.action";
import { projectProductWatch, type ProductWatchDetail } from "../services/product-watch";
import type { PartnerNotification } from "../types";

async function loadCurrentProducts(productIds: string[]) {
  const result = new Map<string, ProductWatchDetail>();
  const [workspace, products] = await Promise.all([
    getPartnerWorkspaceContextAction(),
    getProductCommercialViewsAction(productIds),
  ]);
  if (!workspace.success || workspace.data.accessState !== "active" || !products.success) return result;
  for (const product of products.data) {
    const detail = projectProductWatch(product, workspace.data.capabilities.productCard);
    if (detail) result.set(product.productId, detail);
  }
  return result;
}

// This is an internal server loader for one authenticated notification page.
// The inbox RPC supplies only still-visible product identities. All rows share
// a single batch, while mandatory notices do not wait for commercial data.
export function getProductWatchDetails(items: PartnerNotification[]) {
  const pending = new Map<string, Promise<ProductWatchDetail | undefined>>();
  const watched = items.flatMap((item) =>
    item.eventGroup === "products" && item.eventCode.startsWith("watched_product_")
      && !item.mandatory && item.productId && item.actionUrl
      ? [{ id: item.id, productId: item.productId }] : [],
  );
  if (!watched.length) return pending;
  const productIds = [...new Set(watched.map((item) => item.productId))];
  const batch = loadCurrentProducts(productIds).catch(() => null);
  for (const { id, productId } of watched) {
    pending.set(id, batch.then((products) => products?.get(productId)));
  }
  return pending;
}
