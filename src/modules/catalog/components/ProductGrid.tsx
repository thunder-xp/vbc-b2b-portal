import type { ProductCommercialViewDto } from "../../pricing-inventory";
import type { ProductCardCapabilityModel } from "../../partner-cabinet/services";
import type { CatalogProductCardDto } from "../services";
import type { PartnerLocale } from "../../partner-locale";
import { buildCatalogHref, buildCatalogProductHref } from "../services";

import { Fragment } from "react";
import type { ProductPresentationSlot } from "./CatalogPresentation";
import { ProductCard } from "./ProductCard";
import { CatalogProductGridFrame, CATALOG_PRODUCT_GRID_CLASS } from "./CatalogPresentationPrimitives";
import type { ProductListCatalogState } from "./ProductList";

type ProductGridProps = {
  commercialViews?: Record<string, ProductCommercialViewDto>;
  capabilities: ProductCardCapabilityModel;
  catalogState: ProductListCatalogState;
  companyId: string | null;
  contextBadge?: string;
  favoriteProductIds?: string[];
  locale?: PartnerLocale;
  products: CatalogProductCardDto[];
  productSlots?: Record<string, ProductPresentationSlot>;
  returnTargetOverride?: string;
  userId: string | null;
};

export { CATALOG_PRODUCT_GRID_CLASS };

export function ProductGrid({ productSlots, capabilities, catalogState, commercialViews = {}, companyId, contextBadge, favoriteProductIds = [], locale = "ru", products, returnTargetOverride, userId }: ProductGridProps) {
  const favorites = new Set(favoriteProductIds);
  const returnTarget = returnTargetOverride ?? buildCatalogHref(catalogState);
  return (
    <CatalogProductGridFrame className={catalogState.search ? "sm:grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))]!" : ""}>
      {products.map((product, index) => productSlots?.[product.id]?.replacement
        ? <Fragment key={product.id}>{productSlots[product.id].replacement}</Fragment>
        : (
        <ProductCard
          commercialView={commercialViews[product.id]}
          capabilities={capabilities}
          companyId={companyId}
          contextBadge={contextBadge}
          detailHref={buildCatalogProductHref(product.slug, returnTarget)}
          favorite={productSlots?.[product.id]?.favorite ?? favorites.has(product.id)}
          slot={productSlots?.[product.id]}
          key={product.id}
          imagePriority={index === 0}
          locale={locale}
          product={product}
          searchResult={Boolean(catalogState.search)}
          userId={userId}
        />
      ))}
    </CatalogProductGridFrame>
  );
}
