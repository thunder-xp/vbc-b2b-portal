import { cache } from "react";
import { measurePerformanceStage } from "@/src/lib/performance/request-diagnostics";
import {
  getCatalogProductDetailByIdAction,
  getCatalogProductRouteIdentityAction,
} from "@/src/modules/catalog/actions/product-page.action";
import { getProductCommercialViewsAction } from "@/src/modules/pricing-inventory/actions";
import { getPartnerWorkspaceContextAction } from "@/src/modules/partner-cabinet/actions";

// The layout and the selected tab can render in parallel on a deep link.
// Share only within that server render, never between sessions or products.
export const readIdentity = cache(getCatalogProductRouteIdentityAction);
export const readWorkspace = cache(() =>
  measurePerformanceStage("product_detail", "workspace_context", getPartnerWorkspaceContextAction),
);
export const readCommercial = cache((productId: string) =>
  measurePerformanceStage("product_detail", "commercial_context", () => getProductCommercialViewsAction([productId])),
);
export const readProduct = cache((productId: string) =>
  getCatalogProductDetailByIdAction(productId, {
    includeAttributes: true,
    includeImages: true,
    includeDocuments: false,
  }),
);
