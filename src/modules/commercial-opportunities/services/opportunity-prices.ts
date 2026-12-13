import { displayUsd } from "../../pricing-inventory/services/display-usd";
import type {
  OpportunityPricing,
  PricingInventoryService,
} from "../../pricing-inventory/services/pricing-inventory.service";
import type { CommercialOpportunity } from "../types";

export async function loadDisplayBatch(
  service: PricingInventoryService,
  userId: string,
  cards: string[],
  opportunities: string[],
) {
  if (opportunities.length && service.getDisplayProductBatch) {
    return service.getDisplayProductBatch(userId, cards, opportunities);
  }
  const views = cards.length ? await service.getProductCommercialViews(userId, cards) : [];
  return { views, pricing: { prices: new Map(), partnerRate: null } };
}

export function projectOpportunityPrices(
  items: CommercialOpportunity[],
  { prices, partnerRate }: OpportunityPricing,
): CommercialOpportunity[] {
  return items.map((item) => {
    if (!item.product) return item;
    const price = prices.get(item.product.id);
    const amount = price && displayUsd(price.amount, price.currencyCode, partnerRate);
    return {
      ...item,
      product: { ...item.product, displayPartnerPrice: amount ? { amount, currency: "USD" } : null },
    };
  });
}
