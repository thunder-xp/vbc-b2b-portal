import { evaluateFreshness } from "../../integration/freshness";
import type { ProductCardCapabilityModel } from "../../partner-cabinet/services/workspace-capability.service";
import type { ProductCommercialViewDto } from "../../pricing-inventory/services";

type WatchCapabilities = Pick<ProductCardCapabilityModel,
  "showStock" | "showExpectedArrival" | "showPrice" | "showPartnerPrice" | "showRetailPrice" | "canAddToOrder"
>;

const businessDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Chisinau" });

function current(timestamp: string | null | undefined, domain: "price" | "stock", now: number) {
  const { status } = evaluateFreshness(timestamp, domain, "", now);
  return status === "fresh" || status === "aging";
}

// An inbox entry records a past transition. Only the current, permission-filtered
// catalog view may supply a price, availability or an expected delivery date.
export function projectProductWatch(
  view: ProductCommercialViewDto,
  capabilities: WatchCapabilities,
  now = Date.now(),
) {
  if (view.isDemoData) return null;
  const price = capabilities.showPartnerPrice ? view.partnerPrice
    : capabilities.showRetailPrice ? view.retailPrice : null;
  const amount = capabilities.showPrice && price?.currencyCode && price.amount > 0
    && current(price.lastUpdatedAt, "price", now) ? price.formattedAmount : null;
  const stock = capabilities.showStock && view.stock && current(view.stock.lastUpdatedAt, "stock", now)
    ? view.stock : null;
  const arrival = stock?.expectedArrival;
  const expectedDate = capabilities.showExpectedArrival && arrival?.sourceStatus === "confirmed_supply"
    && arrival.expectedDate && arrival.expectedDate >= businessDay.format(now)
    && Number.isFinite(Date.parse(arrival.expectedDate)) ? arrival.expectedDate : null;
  const status = stock?.status === "expected" && !expectedDate ? "unknown" : stock?.status;
  return {
    productId: view.productId,
    price: amount ? { amount, type: capabilities.showPartnerPrice ? "partnerPrice" : "retailPrice" } as const : null,
    status: capabilities.showStock ? status ?? "unknown" : null,
    expectedDate,
    canAdd: capabilities.canAddToOrder && (status === "in_stock" || status === "low_stock"),
  };
}

export type ProductWatchDetail = NonNullable<ReturnType<typeof projectProductWatch>>;
