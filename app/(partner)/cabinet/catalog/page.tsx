import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import {
  deferRoutePerformance,
  measurePerformanceStage,
  withRoutePerformance,
} from "@/src/lib/performance/request-diagnostics";
import {
  listCatalogMerchandisingSectionsAction,
} from "@/src/modules/catalog/actions";
import { listCatalogCategoriesAction } from "@/src/modules/catalog/actions/list-categories.action";
import { listCatalogProductsAction } from "@/src/modules/catalog/actions/list-products.action";
import { CatalogBreadcrumb } from "@/src/modules/catalog/components/CatalogBreadcrumb";
import { RESTRICTED_PRODUCT_CARD_CAPABILITIES } from "@/src/modules/catalog/components/product-card.model";
import { CatalogSearch } from "@/src/modules/catalog/components/CatalogSearch";
import { CartDestination } from "@/src/modules/orders/components/CartWorkspaceControls";
import { CatalogSortControl } from "@/src/modules/catalog/components/CatalogSortControl";
import { CatalogToolbarFrame } from "@/src/modules/catalog/components/CatalogPresentationPrimitives";
import { CategoryMegaMenu } from "@/src/modules/catalog/components/CategoryMegaMenu";
import { EmptyCatalog } from "@/src/modules/catalog/components/EmptyCatalog";
import {
  CATALOG_VIEW_COOKIE,
  buildCatalogSortHiddenFields,
  parseCatalogRouteState,
  parseCatalogViewMode,
  resolveCatalogQuickLinks,
} from "@/src/modules/catalog/services";
import { canonicalizeLegacyRollingPeriodParams, resolveRollingPeriod } from "@/src/modules/commerce-period";
import { getPartnerWorkspaceContextAction } from "@/src/modules/partner-cabinet/actions/workspace-context.action";
import { catalogNavigationIcons } from "@/src/modules/partner-cabinet/components/partner-navigation-icons";
import { getCatalogCopy } from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";

import { CatalogResults } from "./CatalogResults";
import { CuratedCatalogResults } from "./CuratedCatalogResults";

type CatalogPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const PAGE_SIZE = 20;

export default async function CatalogPage({ searchParams }: CatalogPageProps) {
  return withRoutePerformance("catalog", () => renderCatalogPage({ searchParams }));
}

async function renderCatalogPage({ searchParams }: CatalogPageProps) {
  const [params, cookieStore, locale] = await Promise.all([searchParams, cookies(), getPartnerLocale()]);
  const canonicalHref = canonicalizeLegacyRollingPeriodParams("/cabinet/catalog", params ?? {}, ["period", "newPeriod", "hotPeriod"]);
  if (canonicalHref) redirect(canonicalHref);
  const copy = getCatalogCopy(locale);
  const routeState = parseCatalogRouteState(params);
  const initialViewMode = parseCatalogViewMode(cookieStore.get(CATALOG_VIEW_COOKIE)?.value);
  const categoriesResult = await measurePerformanceStage(
    "catalog",
    "taxonomy",
    listCatalogCategoriesAction,
  );

  if (!categoriesResult.success) {
    return <EmptyCatalog message={categoriesResult.message} title={copy.unavailableTitle} />;
  }
  const quickLinks = resolveCatalogQuickLinks(categoriesResult.data, locale);
  const selectedQuickLink = quickLinks.find((link) => link.code === routeState.categorySet);
  if (routeState.categorySet && !selectedQuickLink) {
    return <EmptyCatalog message={copy.noCategoryProducts} title={copy.notFoundTitle} />;
  }
  const allowedTopCategoryIds = new Set(quickLinks.flatMap((link) => link.categoryIds));
  const selectedTopCategoryIds = routeState.categoryIds.length
    ? routeState.categoryIds.filter((id) => allowedTopCategoryIds.has(id))
    : selectedQuickLink?.categoryIds ?? [];

  const sortHiddenFields = buildCatalogSortHiddenFields({
    attributeFilters: routeState.attributeFilters,
    availability: routeState.availability,
    brandId: routeState.brandId,
    categoryId: routeState.categoryId,
    categoryIds: selectedTopCategoryIds,
    categorySet: routeState.categorySet,
    collection: routeState.collection,
    explicitAll: routeState.explicitAll,
    merchandisingLabel: routeState.merchandisingLabel,
    period: routeState.period,
    search: routeState.search,
  });
  const categories = categoriesResult.data.map(({ id, name, parentId }) => ({ id, name, parentId }));
  const categoryContext = {
    search: routeState.search, brandId: routeState.brandId, availability: routeState.availability,
    explicitAll: routeState.explicitAll, sort: routeState.sort,
    attributeFilters: routeState.attributeFilters, collection: routeState.collection,
    merchandisingLabel: routeState.merchandisingLabel, period: routeState.period,
  };
  const workspacePromise = measurePerformanceStage("catalog", "commercial_context", getPartnerWorkspaceContextAction);
  const resultsPerformanceMeasurement = deferRoutePerformance();
  const searchStarted = performance.now();

  return <div className="min-w-0 space-y-3 sm:space-y-6">
    <h1>{copy.equipmentCatalog}</h1>
    <CatalogToolbarFrame>
      <CategoryMegaMenu categories={categories} context={categoryContext} collection={routeState.collection} merchandisingLabel={routeState.merchandisingLabel} period={routeState.period} sort={routeState.sort} />
      <div className="order-first col-span-2 min-w-0 sm:order-none sm:col-span-1" data-partner-search>
        <Suspense fallback={<div aria-label={copy.loading} className="h-11 animate-pulse rounded-md bg-zinc-100" />}>
          <CatalogSearchWithWorkspace workspacePromise={workspacePromise} categories={categories} hiddenFields={sortHiddenFields} categoryId={routeState.categoryId} categoryIds={selectedTopCategoryIds} categorySet={routeState.categorySet} collection={routeState.collection} explicitAll={routeState.explicitAll} initialSearch={routeState.search} merchandisingLabel={routeState.merchandisingLabel} period={routeState.period} sort={routeState.sort} />
        </Suspense>
      </div>
      {routeState.mode === "discovery" ? <CatalogSortControl hiddenFields={sortHiddenFields} locale={locale} sort={routeState.sort} /> : null}
      <CatalogModeLink curated={routeState.mode === "curated"} labels={{ allCatalog: copy.allCatalog, showcase: copy.showcase }} />
    </CatalogToolbarFrame>
    <CartDestination />
    {routeState.mode === "discovery" ? <CatalogBreadcrumb context={categoryContext} categories={categoriesResult.data} locale={locale} selectedId={routeState.categoryId} /> : null}
    <Suspense fallback={<CatalogResultsFallback ariaLabel={copy.loading} curated={routeState.mode === "curated"} />}>
      {routeState.mode === "curated"
        ? <CuratedCatalogResults locale={locale} merchandisingPromise={listCatalogMerchandisingSectionsAction({ popular: resolveRollingPeriod(routeState.popularPeriodState), new: resolveRollingPeriod(routeState.newPeriodState), hot: resolveRollingPeriod(routeState.hotPeriodState) })} performanceMeasurement={resultsPerformanceMeasurement} periods={{ popular: routeState.popularPeriodState ?? null, new: routeState.newPeriodState ?? null, hot: routeState.hotPeriodState ?? null }} workspacePromise={workspacePromise} />
        : <CatalogResults
            attributeFilters={routeState.attributeFilters}
            availability={routeState.availability}
            brandId={routeState.brandId}
            categories={categoriesResult.data}
            categoryId={routeState.categoryId}
            categoryIds={selectedTopCategoryIds}
            categorySet={routeState.categorySet}
            collection={routeState.collection}
            explicitAll={routeState.explicitAll}
            initialViewMode={initialViewMode}
            locale={locale}
            merchandisingLabel={routeState.merchandisingLabel}
            page={routeState.page}
            performanceMeasurement={resultsPerformanceMeasurement}
            period={routeState.period}
            periodState={routeState.periodState}
            productsPromise={listCatalogProductsAction({
              attributeFilters: routeState.attributeFilters,
              availability: routeState.availability,
              brandId: routeState.brandId,
              categoryId: routeState.categoryId,
              categoryIds: selectedTopCategoryIds,
              collection: routeState.collection,
              merchandisingLabel: routeState.merchandisingLabel,
              page: routeState.page,
              pageSize: PAGE_SIZE,
              period: routeState.period,
              search: routeState.search,
              sort: routeState.sort,
            }).then((result) => ({ ...result, latencyMs: Math.round(performance.now() - searchStarted) }))}
            search={routeState.search}
            sort={routeState.sort}
            workspacePromise={workspacePromise}
          />}
    </Suspense>
  </div>;
}

async function CatalogSearchWithWorkspace({ workspacePromise, ...props }: React.ComponentProps<typeof CatalogSearch> & {
  workspacePromise: ReturnType<typeof getPartnerWorkspaceContextAction>;
}) {
  const workspace = await workspacePromise;
  return <CatalogSearch {...props} capabilities={workspace.success ? workspace.data.capabilities.productCard : RESTRICTED_PRODUCT_CARD_CAPABILITIES} />;
}

function CatalogModeLink({ curated, labels }: { curated: boolean; labels: { allCatalog: string; showcase: string } }) {
  const Icon = curated ? catalogNavigationIcons.catalog : catalogNavigationIcons.showcase;
  return <Link
    className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-zinc-300 bg-white px-2 sm:px-4 text-sm font-semibold text-zinc-900 hover:border-emerald-600 hover:text-emerald-800"
    href={curated ? "/cabinet/catalog?view=all" : "/cabinet/catalog"}
    prefetch={false}
  >
    <Icon aria-hidden="true" className="size-4" />
    <span>{curated ? labels.allCatalog : labels.showcase}</span>
  </Link>;
}

function CatalogResultsFallback({ ariaLabel, curated }: { ariaLabel: string; curated: boolean }) {
  return <div aria-busy="true" aria-label={ariaLabel} className="space-y-6">
    <div className="h-16 animate-pulse border-b border-zinc-200 bg-zinc-100" />
    {curated
      ? <div className="grid min-h-[300px] grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">{Array.from({ length: 5 }, (_, index) => <div className="h-[300px] animate-pulse rounded-md bg-zinc-100" key={index} />)}</div>
      : <div className="grid min-w-0 gap-3 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-6"><div className="h-11 lg:h-80 animate-pulse rounded-lg bg-zinc-100" /><div className="grid min-h-[620px] grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">{Array.from({ length: 10 }, (_, index) => <div className="h-[300px] animate-pulse rounded-md bg-zinc-100" key={index} />)}</div></div>}
  </div>;
}
