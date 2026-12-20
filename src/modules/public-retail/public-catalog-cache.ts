import { normalizePublicFilters, normalizePublicList, type PublicRetailListInput } from "./services/public-retail.service";

export function publicCatalogKey(input: PublicRetailListInput, kind: "products" | "facets") {
  const normalized: PublicRetailListInput = kind === "products" ? normalizePublicList(input) : normalizePublicFilters(input);
  // Only these modes consume the rolling period in the public RPCs.
  if (kind === "products" && normalized.mode !== "popular" && normalized.mode !== "new" && normalized.mode !== "hot") {
    normalized.period = 365;
  }
  // Public product, hot and facet RPCs all fold search case in Postgres.
  // Limit folding to ASCII to avoid JS/DB Unicode and collation differences.
  if (normalized.search) normalized.search = normalized.search.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const facets = normalized.facets;
  if (facets) {
    normalized.facets = Object.fromEntries(Object.keys(facets).sort()
      .map((key) => [key, [...facets[key]].sort()]));
  }
  return JSON.stringify(normalized);
}
