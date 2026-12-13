import { notFound } from "next/navigation";
import { readCommercial, readIdentity, readProduct, readWorkspace } from "./product-reads";
import { parseTab, type ProductDetailTab } from "@/src/modules/catalog/components/product-detail-tab";

import { measurePerformanceStage, withRoutePerformance } from "@/src/lib/performance/request-diagnostics";
import { getCatalogProductDetailByIdAction } from "@/src/modules/catalog/actions/product-page.action";
import { EmptyCatalog } from "@/src/modules/catalog/components/EmptyCatalog";
import { ProductTabContent } from "@/src/modules/catalog/components/ProductDetail";
import { parseCatalogReturnTarget } from "@/src/modules/catalog/services";
import { evaluateFreshness } from "@/src/modules/integration/freshness";
import { getRetailPriceHistoryAction } from "@/src/modules/pricing-inventory/actions";
import { BehaviorViewEvent } from "@/src/modules/behavior-analytics/components";
import {
  getProductRelationSectionsAction,
  getProductRelationSummaryAction,
  ProductRelationSectionsView,
} from "@/src/modules/product-relations";
import { getProductKnowledgeAction } from "@/src/modules/knowledge-base/actions";
import { KnowledgeCardView } from "@/src/modules/knowledge-base/landing-components";
import { getCatalogCopy } from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";
import { PartnerProductCompetitiveIntelligenceService } from "@/src/modules/competitive-intelligence";
import { ProductCompetitiveIntelligence } from "@/src/modules/competitive-intelligence/components";
import { CompetitorRetailPricingService } from "@/src/modules/competitive-intelligence/retail-pricing.service";

type ProductDetailPageProps = {
  params: Promise<{
    slug: string;
  }>;
  searchParams?: Promise<{
    tab?: string | string[];
    returnTo?: string | string[];
  }>;
};

export default async function ProductDetailPage({
  params,
  searchParams,
}: ProductDetailPageProps) {
  return withRoutePerformance("product_detail", () => renderProductDetailPage({ params, searchParams }));
}

async function renderProductDetailPage({
  params,
  searchParams,
}: ProductDetailPageProps) {
  const [resolvedParams, resolvedSearchParams, locale] = await Promise.all([
    params,
    searchParams,
    getPartnerLocale(),
  ]);
  const { slug } = resolvedParams;
  const copy = getCatalogCopy(locale);
  const activeTab = parseTab(resolvedSearchParams?.tab);
  const returnTarget = parseCatalogReturnTarget(resolvedSearchParams?.returnTo);
  const identityResult = await readIdentity(slug);

  if (!identityResult.success) {
    return (
      <EmptyCatalog
        message={identityResult.message}
        title={copy.productUnavailable}
      />
    );
  }

  if (!identityResult.data) {
    notFound();
  }
  const productId = identityResult.data.id;

  const needsCommercialContext =
    activeTab === "overview" || activeTab === "analogs";
  const [
    productResult,
    commercialViewsResult,
    workspaceResult,
    retailHistoryResult,
    relationResult,
    relationSummaryResult,
    knowledgeResult,
  ] = await Promise.all([
    activeTab === "datasheet"
      ? getCatalogProductDetailByIdAction(productId, { includeAttributes: true, includeDocuments: true, includeImages: false })
      : activeTab === "characteristics" || activeTab === "description"
        ? readProduct(productId)
        : null,
    needsCommercialContext ? readCommercial(productId) : null,
    readWorkspace(),
    activeTab === "pricing"
      ? getRetailPriceHistoryAction(productId, "all")
      : Promise.resolve(null),
    activeTab === "analogs" || activeTab === "related"
      ? measurePerformanceStage("product_detail", "relation_summary", () => getProductRelationSectionsAction(productId))
      : Promise.resolve(null),
    activeTab === "overview"
      ? measurePerformanceStage("product_detail", "relation_summary", () => getProductRelationSummaryAction(productId))
      : Promise.resolve(null),
    activeTab === "overview"
      ? measurePerformanceStage("product_detail", "knowledge", () => getProductKnowledgeAction(productId))
      : Promise.resolve(null),
  ]);

  if (productResult && !productResult.success)
    return (
      <EmptyCatalog
        message={productResult.message}
        title={copy.productUnavailable}
      />
    );
  if (productResult && !productResult.data) notFound();

  const commercialView = commercialViewsResult?.success
    ? commercialViewsResult.data[0]
    : undefined;
  const companyId = workspaceResult.success ? workspaceResult.data.companyId : null;
  const userId = workspaceResult.success ? workspaceResult.data.userId : null;
  const canViewCompetitiveIntelligence = Boolean(
    workspaceResult.success &&
    workspaceResult.data.capabilities.canViewCompetitiveIntelligence,
  );
  const competitorPricing = await (
    activeTab === "overview" && companyId && canViewCompetitiveIntelligence
      ? measurePerformanceStage("product_detail", "competitor_pricing", () =>
          new CompetitorRetailPricingService()
            .getProductPricing(companyId, productId, commercialView)
            .catch((error: unknown) => {
              console.error({
                event: "product_competitor_pricing_read_failed",
                errorType: error instanceof Error ? error.name : typeof error,
              });
              return [];
            }))
      : Promise.resolve([]));
  const competitiveIntelligence =
    activeTab === "analytics" && companyId && workspaceResult?.success &&
    canViewCompetitiveIntelligence
      ? await new PartnerProductCompetitiveIntelligenceService().getPartnerProduct(companyId, productId)
      : null;
  const priceUpdatedAt = latestTimestamp([
    commercialView?.partnerPrice?.lastUpdatedAt,
    commercialView?.retailPrice?.lastUpdatedAt,
  ]);
  const priceFreshness = priceUpdatedAt
    ? evaluateFreshness(priceUpdatedAt, "price", "Цены")
    : null;
  const stockFreshness = commercialView?.stock?.lastUpdatedAt
    ? evaluateFreshness(commercialView.stock.lastUpdatedAt, "stock", "Остатки")
    : null;

  return (
    <>
      <ProductTabContent
        activeTab={activeTab}
        commercialView={commercialView}
        priceFreshness={priceFreshness}
        locale={locale}
        hasAnalogs={
          activeTab === "overview" && relationSummaryResult?.success
            ? relationSummaryResult.data.hasAnalogs
            : false
        }
        relationsContent={
          (activeTab === "analogs" || activeTab === "related") &&
          relationResult?.success &&
          workspaceResult?.success ? (
            <ProductRelationSectionsView
              capabilities={workspaceResult.data.capabilities.productCard}
              companyId={companyId}
              locale={locale}
              sections={relationResult.data}
              type={activeTab === "analogs" ? "analog" : "related"}
              sourceProductId={productId}
              sourceSlug={identityResult.data.slug}
              sourceStock={commercialView?.stock}
              userId={userId}
            />
          ) : activeTab === "analogs" || activeTab === "related" ? (
            <p className="rounded-md border border-zinc-200 bg-zinc-50 p-6 text-sm text-zinc-600">
              {copy.relationsLoadError}
            </p>
          ) : null
        }
        analyticsContent={
          activeTab === "analytics" && competitiveIntelligence ? (
            <ProductCompetitiveIntelligence
              data={competitiveIntelligence}
              locale={locale}
              productId={productId}
            />
          ) : activeTab === "analytics" ? (
            <p className="border-y border-zinc-200 py-8 text-center text-sm text-zinc-600">
              {locale === "ro" ? "Analiza competitivă nu este disponibilă." : "Конкурентная аналитика недоступна."}
            </p>
          ) : null
        }
        productId={productId}
        product={productResult?.data ?? undefined}
        retailPriceHistory={
          retailHistoryResult?.success ? retailHistoryResult.data : null
        }
        retailPriceHistoryError={
          retailHistoryResult && !retailHistoryResult.success
            ? retailHistoryResult.message
            : null
        }
        returnTarget={returnTarget}
        stockFreshness={stockFreshness}
        competitorPricing={competitorPricing}
      />
      {activeTab === "overview" &&
      knowledgeResult?.success &&
      knowledgeResult.data.length ? (
        <section className="mx-auto max-w-7xl px-4 pb-10">
          <h2 className="text-lg font-semibold">{copy.usefulMaterials}</h2>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            {knowledgeResult.data.map((article) => (
              <KnowledgeCardView article={article} key={article.id} />
            ))}
          </div>
        </section>
      ) : null}
      {tabViewEvent(activeTab) ? (
        <BehaviorViewEvent
          dedupeKey={`product-tab:${activeTab}:${productId}`}
          eventName={tabViewEvent(activeTab)!}
          productId={productId}
          route={`/cabinet/catalog/${identityResult.data.slug}?tab=${activeTab}`}
          sourceSurface={`product_${activeTab}_tab`}
        />
      ) : null}
    </>
  );
}

function tabViewEvent(tab: ProductDetailTab) {
  switch (tab) {
    case "overview":
      return "product_overview_viewed" as const;
    case "description":
      return "product_description_viewed" as const;
    case "characteristics":
      return "product_characteristics_viewed" as const;
    case "datasheet":
      return "product_datasheet_viewed" as const;
    case "pricing":
      return "product_pricing_tab_viewed" as const;
    case "analogs":
    case "related":
      return "product_relations_tab_viewed" as const;
    case "analytics":
      return null;
  }
}

function latestTimestamp(
  values: Array<string | null | undefined>,
): string | null {
  const timestamps = values.flatMap((value) =>
    value && Number.isFinite(Date.parse(value)) ? [Date.parse(value)] : [],
  );
  return timestamps.length
    ? new Date(Math.max(...timestamps)).toISOString()
    : null;
}
