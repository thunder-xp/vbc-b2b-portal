"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import type { ProductCardCapabilityModel } from "../../partner-cabinet/services";
import type { ProductCommercialViewDto } from "../../pricing-inventory";
import type { CatalogProductCardDto, CatalogViewMode } from "../services";
import { listFavoriteProductIdsAction } from "../../purchasing-lists/actions";
import { ProductGrid } from "./ProductGrid";
import { ProductList } from "./ProductList";
import type { ProductListCatalogState } from "./ProductList";
import { CatalogViewSwitcher } from "./CatalogViewSwitcher";
import { usePartnerLocale } from "../../partner-locale";

export type ProductPresentationSlot = {
  context: ReactNode;
  actions: ReactNode;
  commercial?: ReactNode;
  replacement?: ReactNode;
  favorite: boolean;
  hasFavoriteAction?: boolean;
};

export function CatalogPresentation({ productSlots, capabilities, catalogState, commercialViews, companyId, contextBadge, detailReturnHref, emptyState, initialMode, products, quickLinks, userId }: {
  capabilities: ProductCardCapabilityModel;
  catalogState: ProductListCatalogState;
  commercialViews: Record<string, ProductCommercialViewDto>;
  companyId: string | null;
  contextBadge?: string;
  detailReturnHref?: string;
  emptyState?: ReactNode;
  initialMode: CatalogViewMode;
  products: CatalogProductCardDto[];
  productSlots?: Record<string, ProductPresentationSlot>;
  quickLinks?: ReactNode;
  userId: string | null;
}) {
  const locale = usePartnerLocale();
  const [mode, setMode] = useState(initialMode);
  const [favoriteProductIds, setFavoriteProductIds] = useState<string[]>([]);
  useEffect(() => {
    if (productSlots || !capabilities.canManagePurchasingLists || !products.length) return;
    let active = true;
    void listFavoriteProductIdsAction(products.map((product) => product.id)).then((result) => {
      if (active && result.success) setFavoriteProductIds(result.data);
    });
    return () => { active = false; };
  }, [capabilities.canManagePurchasingLists, products, productSlots]);
  return <div className="space-y-3">
    <div className="flex min-w-0 items-center gap-2" data-testid="catalog-results-toolbar">
      <div className="min-w-0 flex-1">{quickLinks}</div>
      {products.length > 0 && <div className="shrink-0"><CatalogViewSwitcher mode={mode} onChange={setMode} /></div>}
    </div>
    {!products.length ? emptyState : mode === "list"
      ? <ProductList capabilities={capabilities} catalogState={catalogState} commercialViews={commercialViews} companyId={companyId} contextBadge={contextBadge} favoriteProductIds={favoriteProductIds} locale={locale} productSlots={productSlots} products={products} returnTargetOverride={detailReturnHref} userId={userId} />
      : <ProductGrid capabilities={capabilities} catalogState={catalogState} commercialViews={commercialViews} companyId={companyId} contextBadge={contextBadge} favoriteProductIds={favoriteProductIds} locale={locale} productSlots={productSlots} products={products} returnTargetOverride={detailReturnHref} userId={userId} />}
  </div>;
}
