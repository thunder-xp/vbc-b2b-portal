"use client";

import { useEffect, useRef } from "react";
import { recordBehaviorEventsAction } from "../../behavior-analytics/actions";
import { getBehaviorSessionId } from "../../behavior-analytics/client/behavior-session";
import type { CommercialOpportunity } from "../types";

/** One event per visible card and navigation, batched through Behavior Analytics.
 * The batch RPC deduplicates on navigationId + route + eventName, so distinct
 * cards need distinct navigation IDs even in the same request. */
export function OpportunityImpressions({ opportunities, route }: {
  opportunities: Array<Pick<CommercialOpportunity, "id" | "type"> & { product?: { id: string } | null }>;
  route: string;
}) {
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (!opportunities.length || !window.IntersectionObserver) return;
    const items = new Map(opportunities.slice(0, 5).map(item => [item.id, item]));
    const observer = new IntersectionObserver(entries => {
      const visible = entries.flatMap(entry => {
        const id = entry.target.getAttribute("data-opportunity-id");
        const item = id && items.get(id);
        if (!entry.isIntersecting || !item || seen.current.has(id)) return [];
        seen.current.add(id);
        observer.unobserve(entry.target);
        return [{
          eventName: "opportunity_viewed" as const,
          metadataSafe: { opportunityType: item.type, opportunityId: id },
          navigationId: crypto.randomUUID(),
          productId: item.product?.id,
          route, sessionId: getBehaviorSessionId(), sourceSurface: "opportunity_card",
        }];
      });
      if (visible.length) void recordBehaviorEventsAction(visible).catch(() => undefined);
    });
    document.querySelectorAll("[data-opportunity-id]").forEach(node => {
      const id = node.getAttribute("data-opportunity-id");
      if (id && items.has(id) && !seen.current.has(id)) observer.observe(node);
    });
    return () => observer.disconnect();
  }, [opportunities, route]);
  return null;
}
