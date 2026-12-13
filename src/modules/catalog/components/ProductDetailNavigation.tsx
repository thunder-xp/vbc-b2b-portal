"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";
import { buildProductDetailTabHref, parseCatalogReturnTarget } from "../services/catalog-return-target";
import { parseTab, type ProductDetailTab } from "./product-detail-tab";

export function ProductDetailNavigation({ locale, showAnalyticsTab }: {
  locale: PartnerLocale;
  showAnalyticsTab: boolean;
}) {
  const params = useSearchParams();
  const activeTab = parseTab(params.get("tab") ?? undefined);
  const returnTarget = params.get("returnTo") ?? undefined;
  const copy = getCatalogCopy(locale);
  const catalogReturnTarget = parseCatalogReturnTarget(returnTarget);
  const tabs: Array<{ id: ProductDetailTab; label: string }> = [
    { id: "overview", label: copy.overview },
    { id: "description", label: copy.description },
    { id: "characteristics", label: copy.characteristics },
    { id: "datasheet", label: copy.instructions },
    { id: "pricing", label: copy.pricing },
    ...(showAnalyticsTab ? [{ id: "analytics" as const, label: locale === "ro" ? "Analiză" : "Аналитика" }] : []),
    { id: "analogs", label: copy.analogs },
    { id: "related", label: copy.related },
  ];
  return (
    <nav
      aria-label={copy.productSections}
      className="min-w-0 border-b border-zinc-200"
    >
      <div className="flex flex-wrap gap-x-3 lg:gap-x-5">
        <Link
          className="inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-1 text-sm font-semibold text-zinc-700 hover:text-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          href={catalogReturnTarget}
          prefetch={false}
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          {copy.backTab}
        </Link>
        {tabs.map((tab) => (
          <Link
            aria-current={activeTab === tab.id ? "page" : undefined}
            className={`inline-flex min-h-11 max-w-full items-center border-b-2 px-1 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${activeTab === tab.id ? "border-emerald-600 text-emerald-800" : "border-transparent text-zinc-500 hover:text-zinc-900"}`}
            href={buildProductDetailTabHref(tab.id, catalogReturnTarget)}
            key={tab.id}
            prefetch={false}
          >
            {tab.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}
