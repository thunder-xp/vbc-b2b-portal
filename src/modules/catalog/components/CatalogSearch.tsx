"use client";

import { AddToCartButton } from "../../orders/components/AddToCartButton";
import { CartDestination } from "../../orders/components/CartWorkspaceControls";
import type { ProductCardCapabilityModel } from "../../partner-cabinet/services";
import { getCatalogCopy, usePartnerLocale } from "../../partner-locale";
import type { CatalogSort } from "../services";
import { buildCatalogSortHiddenFields, type CatalogSortHiddenField } from "../services/catalog-sort-state";
import type { PartnerSuggestion } from "../services/instant-search";
import { measureSearch } from "../services/search-measurement";
import { CatalogSearchDetails } from "./CatalogSearchDetails";
import { InstantSearchInput } from "./InstantSearchInput";
import { RESTRICTED_PRODUCT_CARD_CAPABILITIES } from "./product-card.model";
import { ProductAvailabilityBlock } from "./ProductAvailabilityBlock";
import { ProductPricingBlock } from "./ProductPricingBlock";

type CatalogSearchProps = Omit<Parameters<typeof buildCatalogSortHiddenFields>[0], "attributeFilters" | "search"> & {
  categories?: { id: string; name: string }[];
  capabilities?: ProductCardCapabilityModel;
  hiddenFields?: CatalogSortHiddenField[];
  initialSearch?: string;
  sort?: CatalogSort;
  workspace?: { label: string; placeholder: string };
};

export function CatalogSearch({
  capabilities = RESTRICTED_PRODUCT_CARD_CAPABILITIES, categories, hiddenFields, initialSearch,
  sort = "default", workspace, ...filters
}: CatalogSearchProps) {
  const locale = usePartnerLocale();
  const copy = getCatalogCopy(locale);
  const fields = hiddenFields ?? buildCatalogSortHiddenFields({ ...filters, attributeFilters: {} });
  return <form action={workspace ? "/cabinet/search" : "/cabinet/catalog"}
    className="relative flex min-w-0 flex-1 items-center gap-2"
    method="get" role="search">
    {fields.filter(({ name }) => name !== "search" && name !== "sort" && name !== "page").map(({ name, value }) =>
      <input key={name} name={name} type="hidden" value={value} />)}
    {sort !== "default" && <input name="sort" type="hidden" value={sort} />}
    <InstantSearchInput<PartnerSuggestion>
      categories={categories}
      commercialHeader={capabilities.canAddToOrder ? <CartDestination /> : null}
      commercial={({ commercialView, id }) => <div className="flex min-w-0 items-center justify-between gap-1 @lg:w-[55%]">
        {capabilities.showPrice && <ProductPricingBlock commercialView={commercialView} locale={locale}
          showPartnerPrice={capabilities.showPartnerPrice}
          showRetailPrice={capabilities.showRetailPrice !== false && (
            !capabilities.showPartnerPrice || !commercialView?.partnerPrice || Boolean(commercialView.retailPrice || commercialView.msrpPriceUsd)
          )}
          variant="list" />}
        {capabilities.showStock && <ProductAvailabilityBlock compact locale={locale} stock={commercialView?.stock && {
          ...commercialView.stock,
          exactAvailableQuantity: capabilities.showExactQuantity ? commercialView.stock.exactAvailableQuantity : null,
          expectedArrival: capabilities.showExpectedArrival ? commercialView.stock.expectedArrival : null,
        }} />}
        {capabilities.canAddToOrder && commercialView?.partnerPrice && <AddToCartButton compact fromSearch productId={id} />}
      </div>}
      details={(product) => <CatalogSearchDetails compact locale={locale} product={product} />}
      id={workspace ? "partner-global-search" : undefined}
      initialSearch={initialSearch}
      key={JSON.stringify([initialSearch, fields, sort])}
      label={workspace?.label ?? copy.searchLabel}
      locale={locale}
      mode={workspace ? "workspace" : "catalog"}
      onSelect={(productId, latencyMs) => {
        measureSearch("suggestion_selected", { productId, latencyMs });
      }}
      placeholder={workspace?.placeholder ?? copy.searchPlaceholder}
    />
    {!workspace && <button className="h-11 shrink-0 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 text-sm font-medium text-white" type="submit">{copy.searchButton}</button>}
  </form>;
}
