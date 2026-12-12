"use client";

import { recordBehaviorInteraction } from "../../behavior-analytics/components/BehaviorViewEvent";

type SearchInteraction = "suggestion_selected" | "product_selected" | "filter_applied";

// The result view owns search_performed / search_no_results. The cart owns
// product_added_to_cart. Attribute clicks separately without counting either twice.
export function measureSearch(action: SearchInteraction, data: { productId?: string; latencyMs?: number } = {}) {
  if (!location.pathname.startsWith("/cabinet")) return;
  const latency = data.latencyMs;
  recordBehaviorInteraction({
    eventName: action === "filter_applied" ? "filters_applied" : "merchandising_product_clicked",
    sourceSurface: "catalog_search",
    route: "/cabinet/catalog",
    productId: data.productId,
    metadataSafe: {
      action,
      ...(data.productId ? { productSelected: true } : {}),
      ...(latency !== undefined && Number.isFinite(latency)
        ? { latencyMs: Math.max(0, Math.min(60_000, Math.round(latency))) } : {}),
    },
  });
}
