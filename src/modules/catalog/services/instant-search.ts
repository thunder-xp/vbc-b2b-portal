import type { ProductCommercialViewDto, ProductPriceViewDto } from "../../pricing-inventory";
import type { CatalogProductListResult, CatalogSearchSuggestionDto } from "./catalog.service";

export const SUGGESTION_LIMIT = 6;
export const CATEGORY_LIMIT = 3;

export type InstantProduct = CatalogSearchSuggestionDto & {
  brand: string | null;
};

export type PartnerSuggestion = InstantProduct & {
  shortDescription: string | null;
  keyCharacteristics: { key?: string; label: string; value: string }[];
  commercialView?: ProductCommercialViewDto;
};

// Keep only display fields from the permission-filtered catalog projection.
// Conversion evidence, opportunity metrics and warehouse details stay server-side.
function price(value: ProductPriceViewDto | null | undefined) {
  return value ? { amount: value.amount, currencyCode: value.currencyCode, formattedAmount: value.formattedAmount } : null;
}

function displayCommercialView(view: ProductCommercialViewDto | undefined): ProductCommercialViewDto | undefined {
  if (!view) return;
  const { productId, isDemoData, stock } = view;
  return {
    productId,
    isDemoData,
    partnerPrice: price(view.partnerPrice),
    partnerPriceMdl: view.partnerPrice ? price(view.partnerPriceMdl) : null,
    retailPrice: price(view.retailPrice),
    msrpPriceUsd: price(view.msrpPriceUsd),
    stock: stock ? {
      status: stock.status,
      label: stock.label,
      exactAvailableQuantity: stock.exactAvailableQuantity,
      exactIncomingQuantity: null,
      exactPhysicalQuantity: null,
      exactReservedQuantity: null,
      hasVariantStock: stock.hasVariantStock,
      lastUpdatedAt: null,
      expectedArrival: stock.expectedArrival ? {
        expectedDate: stock.expectedArrival.expectedDate,
        expectedQuantity: null,
        sourceStatus: stock.expectedArrival.sourceStatus,
      } : null,
    } : null,
  };
}

export function toPartnerSuggestions(page: CatalogProductListResult): PartnerSuggestion[] {
  const views = new Map(page.commercialViews?.map((view) => [view.productId, view]));
  return page.products.slice(0, SUGGESTION_LIMIT).map((product) => ({
    id: product.id,
    name: product.name,
    sku: product.sku,
    slug: product.slug,
    imageUrl: product.imageUrl,
    brand: product.brand?.name ?? null,
    category: product.category ? { id: product.category.id, name: product.category.name } : null,
    shortDescription: product.shortDescription,
    keyCharacteristics: product.keyCharacteristics.slice(0, 4).map(({ key, label, value }) => ({ key, label, value })),
    commercialView: displayCommercialView(views.get(product.id)),
  }));
}
