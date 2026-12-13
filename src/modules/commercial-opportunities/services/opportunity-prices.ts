import { displayUsd } from "../../pricing-inventory/services/display-usd";
import type {
  ProductCommercialViewDto,
  PricingInventoryService,
} from "../../pricing-inventory/services/pricing-inventory.service";
import type { CommercialOpportunity } from "../types";

export async function projectOpportunityPrices(
  items: CommercialOpportunity[],
  views: ProductCommercialViewDto[],
  pricing: Pick<PricingInventoryService, "getApprovedUsdMdlRate">,
  userId: string,
): Promise<CommercialOpportunity[]> {
  const prices = new Map(views.map((view) => [view.productId, view.partnerPrice]));
  const needsRate = items.some(({ product }) => product && prices.get(product.id)?.currencyCode === "MDL");
  const rate = needsRate ? await pricing.getApprovedUsdMdlRate?.(userId).catch(() => null) : null;
  return items.map((item) => {
    if (!item.product) return item;
    const price = prices.get(item.product.id);
    const amount = price && displayUsd(price.amount, price.currencyCode, rate);
    return {
      ...item,
      product: { ...item.product, displayPartnerPrice: amount ? { amount, currency: "USD" } : null },
    };
  });
}
