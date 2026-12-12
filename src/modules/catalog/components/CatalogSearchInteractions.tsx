"use client";

import type { ReactNode } from "react";

import { measureSearch } from "../services/search-measurement";

export function CatalogSearchInteractions({ children, searching }: { children: ReactNode; searching: boolean }) {
  return <div
    className="min-w-0 space-y-3 sm:space-y-6"
    onClickCapture={(event) => {
      const link = (event.target as Element).closest("a");
      if (!link) return;
      const productId = link.getAttribute("data-search-product");
      if (searching && productId) measureSearch("product_selected", { productId });
      else if (link.closest("#catalog-filter-panel,[data-catalog-active-filters],[data-partner-top-category-filter-bar],[data-testid='catalog-list-characteristics']")) {
        measureSearch("filter_applied");
      }
    }}
    onSubmitCapture={(event) => {
      if ((event.target as Element).closest("#catalog-filter-panel")) measureSearch("filter_applied");
    }}
  >{children}</div>;
}
