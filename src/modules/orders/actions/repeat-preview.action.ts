"use server";

import { withAccessReads } from "../../access-control/services/access-read-scope";
import { createPermissionService } from "../../access-control/actions/service-factory";
import { getPartnerWorkspaceContextAction } from "../../partner-cabinet/actions/workspace-context.action";
import { selectionScope } from "../../partner-cabinet/services/selection-scope";
import { validSelectionLines } from "../../catalog/services/live-commerce-selection";
import { createPricingInventoryService } from "../../pricing-inventory/actions/service-factory";
import { SupabaseCartRepository } from "../repositories/supabase/order.supabase-repository";
import { SupabasePurchaseCatalogRepository } from "../repositories/supabase/purchase-catalog.supabase-repository";
import { PurchaseCurrentService } from "../services/purchase-current";
import { projectRepeatCheck } from "../services/repeat-preview";

// Read-only even on a direct POST. There is no confirmation or write branch.
export async function inspectRepeatSelection(scope: string, cartId: string,
  lines: { id: string; quantity: number }[], review: boolean) {
  if (!scope || !cartId || !validSelectionLines(lines)) return null;
  return withAccessReads(async () => {
    const workspace = await getPartnerWorkspaceContextAction();
    if (!workspace.success || selectionScope(workspace.data) !== scope) return null;
    const { userId, companyId, capabilities } = workspace.data;
    if (!companyId || !capabilities.productCard.canAddToOrder) return null;
    const permissions = createPermissionService();
    await Promise.all(["cart.manage", "orders.manage", "orders.view", "catalog.view"].map(permission =>
      permissions.ensurePermission(userId, companyId, permission)));
    const carts = new SupabaseCartRepository();
    const cart = await carts.findActive(companyId, userId);
    if (cart?.id !== cartId || cart.status !== "active" || cart.companyId !== companyId || cart.createdBy !== userId) return null;
    const ids = lines.map(row => row.id);
    const [existing, current] = await Promise.all([
      carts.listStandardQuantities(cartId, ids),
      review ? new PurchaseCurrentService(new SupabasePurchaseCatalogRepository(), createPricingInventoryService())
        .getForProducts(userId, companyId, ids) : null,
    ]);
    const latest = await carts.findActive(companyId, userId);
    if (latest?.id !== cart.id || latest.status !== "active" || latest.intentVersion !== cart.intentVersion) return null;
    return {
      existing,
      review: current ? projectRepeatCheck(lines, existing, current, capabilities.productCard) : null,
    };
  }).catch(() => null);
}
