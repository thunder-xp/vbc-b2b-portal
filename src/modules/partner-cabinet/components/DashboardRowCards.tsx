import { ProductCard } from "../../catalog/components/ProductCard";
import { OpportunityCard } from "../../commercial-opportunities/components/OpportunityCard";
import { partnerText, type PartnerLocale } from "../../partner-locale";
import type { DashboardCursor, WorkspaceHomeDto } from "../services/workspace-home.service";

type RowData = Pick<WorkspaceHomeDto, "capabilities" | "viewer" | "opportunities" | "reorderProducts" | "discoveryProducts" | "specialOfferProducts">;

// Render both the first batch and subsequent batches on the server. Keep commercial
// projections and capabilities in the same card components for every page.
export function dashboardRowCards(row: DashboardCursor["row"], data: RowData, locale: PartnerLocale) {
  const capabilities = data.capabilities.productCard;
  if (row === "opportunities") {
    return data.opportunities.map((opportunity) => ({
      id: opportunity.product?.id ?? opportunity.id,
      impression: { id: opportunity.id, type: opportunity.type, product: opportunity.product && { id: opportunity.product.id } },
      content: <OpportunityCard
        canAddToOrder={capabilities.canAddToOrder}
        canAddToSpecification={capabilities.canAddToSpecification}
        canManagePurchasingLists={capabilities.canManagePurchasingLists}
        companyId={data.viewer?.companyId}
        locale={locale}
        opportunity={opportunity}
        route="/cabinet"
        userId={data.viewer?.userId}
      />,
    }));
  }
  const offers = row === "offers";
  const repeat = row === "repeat";
  const products = offers ? data.specialOfferProducts : repeat ? data.reorderProducts : data.discoveryProducts;
  return products.map((item) => ({
    id: item.product.id,
    content: <ProductCard
      analyticsEventName={repeat ? "dashboard_previous_purchase_opened" : "dashboard_novotech_offer_opened"}
      analyticsSurface={offers ? "dashboard_offers" : repeat ? "dashboard_reorder" : "dashboard_discovery"}
      cartSuccessEventName={repeat ? "dashboard_reorder_product_added" : undefined}
      capabilities={capabilities}
      commercialView={item.commercialView}
      companyId={offers ? data.viewer?.companyId : undefined}
      contextBadge={offers ? partnerText(locale, "dashboard.specialOfferBadge")
        : item.primaryDiscoverySignal === "ARRIVAL" ? partnerText(locale, "dashboard.arrival") : undefined}
      contextBadgeVariant={offers ? "SPECIAL_OFFER" : undefined}
      locale={locale}
      product={item.product}
      userId={offers ? data.viewer?.userId : undefined}
    />,
  }));
}
