"use client";

import Link from "next/link";

import { catalogFacetQueryFields, type CatalogFacetSelection, updateCatalogFacetSelection } from "../services/catalog-facet-state";
import { CatalogRangeFields } from "./CatalogRangeFields";
import { catalogFacetLabel, catalogRangeLabel } from "../services/catalog-sort-state";
import { catalogFilterOptionClassName, CatalogFilterGroup } from "./CatalogFilterPanel";

export type CatalogFacetGroupViewModel = {
  key: string;
  label: string;
  values: Array<{ count: number; selected: boolean; value: string }>;
};

export function CatalogTechnicalFacetGroupsClient({ baseHref, groups, rangeLocale, selection, tone }: { baseHref: string; groups: CatalogFacetGroupViewModel[]; rangeLocale?: "ru" | "ro"; selection: CatalogFacetSelection; tone: "default" | "retail" }) {
  const compact = tone === "default";
  return <>{groups.map((facet) => {
    const rangeLabel = rangeLocale && catalogRangeLabel(facet.key, rangeLocale);
    return <CatalogFilterGroup compact={compact} key={facet.key} title={rangeLocale ? catalogFacetLabel(facet.key, facet.label, rangeLocale) : facet.label}>
    {rangeLocale && rangeLabel && <CatalogRangeFields href={facetHref(baseHref, selection)} locale={rangeLocale} property={facet.key} />}
    {facet.values.map((item) => <Link
      className={`${catalogFilterOptionClassName(item.selected, compact)} gap-2`}
      href={facetHref(baseHref, updateCatalogFacetSelection(selection, facet.key, item.value))}
      key={item.value}
      prefetch={false}
      scroll={false}
    >
      <span aria-hidden className={`size-4 rounded border ${compact ? "shrink-0 self-center" : ""} ${item.selected ? tone === "retail" ? "border-blue-700 bg-blue-700" : "border-emerald-700 bg-emerald-700" : "border-zinc-300"}`} />
      <span className="min-w-0 flex-1 break-words">{item.value}</span>
      <span className={compact ? "shrink-0 text-[11px] font-medium leading-[1.35] text-zinc-500 tabular-nums" : "text-xs text-zinc-400"}>{item.count}</span>
    </Link>)}
  </CatalogFilterGroup>;
  })}</>;
}

function facetHref(baseHref: string, selection: CatalogFacetSelection): string {
  const [pathname, query = ""] = baseHref.split("?", 2);
  const params = new URLSearchParams(query);
  for (const key of [...params.keys()]) if (key.startsWith("attr.")) params.delete(key);
  for (const [key, value] of Object.entries(catalogFacetQueryFields(selection))) params.set(key, value);
  const next = params.toString();
  return next ? `${pathname}?${next}` : pathname;
}
