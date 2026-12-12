"use server";

import { emitRequestTotal, measurePerformanceStage } from "@/src/lib/performance/request-diagnostics";
import { parseCatalogRouteState } from "../services/catalog-route-state";
import { SUGGESTION_LIMIT, toPartnerSuggestions, type PartnerSuggestion } from "../services/instant-search";
import { listCatalogProductsAction } from "./list-products.action";

export async function searchCatalogSuggestionsAction(input: {
  query: string;
  categoryId?: string;
  filters?: Record<string, string>;
}): Promise<PartnerSuggestion[] | null> {
  const search = input.query.trim();
  if (search.length < 2 || search.length > 100) return [];
  try {
    const state = parseCatalogRouteState({
      ...input.filters,
      category: input.categoryId ?? input.filters?.category,
      search,
    });
    // The catalog aggregate resolves identity and commercial visibility server-side.
    // Reuse its ranked page instead of fetching prices or stock for individual hits.
    const page = await measurePerformanceStage("catalog_search", "suggestion_query", () =>
      listCatalogProductsAction({ ...state, search, page: 1, pageSize: SUGGESTION_LIMIT, sort: "default" }),
    );
    return page.success ? toPartnerSuggestions(page.data) : null;
  } finally {
    emitRequestTotal("catalog_search");
  }
}
