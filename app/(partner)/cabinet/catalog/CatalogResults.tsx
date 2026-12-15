import { Suspense } from "react";
import Link from "next/link";

import {
  deferRoutePerformance,
  type DeferredPerformanceMeasurement,
} from "@/src/lib/performance/request-diagnostics";
import { listCatalogFacetsAction } from "@/src/modules/catalog/actions/list-facets.action";
import { listCatalogBrandsAction } from "@/src/modules/catalog/actions/list-brands.action";
import { CatalogSearchInteractions } from "@/src/modules/catalog/components/CatalogSearchInteractions";
import { CatalogSearchRecovery } from "@/src/modules/catalog/components/CatalogSearchRecovery";
import { interpretSearch } from "@/src/modules/catalog/services/professional-search";
import { catalogRangeLabel } from "@/src/modules/catalog/services/catalog-sort-state";
import { updateCatalogFacetSelection } from "@/src/modules/catalog/services/catalog-facet-state";
import type { listCatalogProductsAction } from "@/src/modules/catalog/actions/list-products.action";
import { CatalogFilters } from "@/src/modules/catalog/components/CatalogFilters";
import type { CatalogAvailability } from "@/src/modules/catalog/components/CatalogFilters";
import { EmptyCatalog } from "@/src/modules/catalog/components/EmptyCatalog";
import { CatalogPresentation } from "@/src/modules/catalog/components/CatalogPresentation";
import { CatalogQuickLinks } from "@/src/modules/catalog/components/CatalogQuickLinks";
import { RESTRICTED_PRODUCT_CARD_CAPABILITIES } from "@/src/modules/catalog/components/product-card.model";
import {
  buildCatalogHref,
  type CatalogCategoryDto,
  type CatalogQuickLinkCode,
  type CatalogSort,
  type CatalogViewMode,
} from "@/src/modules/catalog/services";
import type { getPartnerWorkspaceContextAction } from "@/src/modules/partner-cabinet/actions/workspace-context.action";
import type { ProductCommercialViewDto } from "@/src/modules/pricing-inventory";
import type { MerchandisingLabelCode } from "@/src/modules/merchandising/types";
import type { CatalogCollection } from "@/src/modules/catalog/types";
import { BehaviorViewEvent } from "@/src/modules/behavior-analytics/components";
import { CatalogPagination } from "@/src/modules/catalog/components/CatalogPagination";
import { CatalogResultsHeader } from "@/src/modules/catalog/components/CatalogPresentationPrimitives";
import { getCatalogCopy, type PartnerLocale } from "@/src/modules/partner-locale";
import { RollingPeriodSelector, type NewRollingPeriod, type RollingPeriodState } from "@/src/modules/commerce-period";

type Props = {
  attributeFilters: Record<string, string[]>;
  availability: CatalogAvailability;
  brandId?: string;
  categories: CatalogCategoryDto[];
  categoryId?: string;
  categoryIds?: string[];
  categorySet?: CatalogQuickLinkCode;
  collection?: CatalogCollection;
  explicitAll: boolean;
  page: number;
  performanceMeasurement: DeferredPerformanceMeasurement;
  period: NewRollingPeriod;
  periodState?: RollingPeriodState;
  initialViewMode: CatalogViewMode;
  merchandisingLabel?: MerchandisingLabelCode;
  locale: PartnerLocale;
  productsPromise: Promise<Awaited<ReturnType<typeof listCatalogProductsAction>> & { latencyMs: number }>;
  search?: string;
  sort: CatalogSort;
  workspacePromise: ReturnType<typeof getPartnerWorkspaceContextAction>;
};

export async function CatalogResults({
  performanceMeasurement,
  ...props
}: Props) {
  return performanceMeasurement(() => renderCatalogResults(props));
}

async function renderCatalogResults({
  attributeFilters,
  availability,
  brandId,
  categories,
  categoryId,
  categoryIds,
  categorySet,
  collection,
  explicitAll,
  page,
  period,
  periodState,
  initialViewMode,
  merchandisingLabel,
  locale,
  productsPromise,
  search,
  sort,
  workspacePromise,
}: Omit<Props, "performanceMeasurement">) {
  const copy = getCatalogCopy(locale);
  // Overlap one independent facet read with the product page. Its action
  // still checks catalog access. Keep brands behind the results boundary.
  const facetsPromise = workspacePromise.then((workspace) =>
    workspace.success && workspace.data.companyId
      ? listCatalogFacetsAction({
          attributeFilters, availability, brandId, categoryId, categoryIds,
          collection, merchandisingLabel, period, search,
        })
      : null,
  );
  const [productsResult, workspaceContextResult] = await Promise.all([
    productsPromise,
    workspacePromise,
  ]);

  if (!productsResult.success) {
    return <EmptyCatalog message={copy.unavailableMessage} title={copy.unavailableTitle} />;
  }

  const commercialViews = createCommercialViewMap(productsResult.data.commercialViews ?? []);
  const selectedCategory = categories.find((category) => category.id === categoryId);
  const resultsTitle = selectedCategory?.name ?? (categorySet ? undefined : collection === "replenishment" ? copy.latestArrival : null);
  const facetPerformanceMeasurement = deferRoutePerformance();

  const capabilities = workspaceContextResult.success ? workspaceContextResult.data.capabilities.productCard : RESTRICTED_PRODUCT_CARD_CAPABILITIES;
  const state = { attributeFilters, availability, brandId, categoryId, categoryIds, categorySet, collection, explicitAll, merchandisingLabel, page, period, search, sort };
  const parsed = search ? interpretSearch(search) : null;
  const firstBrand = productsResult.data.products.find((item) => item.brand?.id === brandId)?.brand;
  const href = (patch: Parameters<typeof buildCatalogHref>[0]) => buildCatalogHref({ ...state, ...patch, page: 1 });
  const hasFilters = categoryId || categorySet || categoryIds?.length || brandId || collection || merchandisingLabel
    || availability !== "all" || Object.keys(attributeFilters).length > 0;
  const brandLabel = locale === "ro" ? "Marcă" : "Бренд";

  return <CatalogSearchInteractions searching={Boolean(search)}>
    <BehaviorViewEvent key={`catalog:${search ?? ""}`} brandId={brandId} categoryId={categoryId} dedupeKey={`catalog:${period}:${categoryId ?? categoryIds?.join(",") ?? categorySet ?? "all"}:${availability}:${collection ?? merchandisingLabel ?? ""}:${page}`} eventName="catalog_viewed" resultCount={productsResult.data.totalCount} route="/cabinet/catalog" sourceSurface={collection === "replenishment" ? "warehouse_replenishment" : explicitAll ? "full_catalog" : "catalog_discovery"} />
    {categoryId ? <BehaviorViewEvent categoryId={categoryId} dedupeKey={`category:${categoryId}`} eventName="category_viewed" resultCount={productsResult.data.totalCount} route="/cabinet/catalog" sourceSurface="category" /> : null}
    {search ? <BehaviorViewEvent key={`search:${search}`} dedupeKey={`search:${productsResult.data.totalCount}`} metadataSafe={{ action: "submitted", resultCount: productsResult.data.totalCount, latencyMs: productsResult.latencyMs }} eventName={productsResult.data.totalCount ? "search_performed" : "search_no_results"} resultCount={productsResult.data.totalCount} route="/cabinet/catalog" sourceSurface="catalog_search" /> : null}
    {resultsTitle || merchandisingLabel === "TOP" || merchandisingLabel === "NEW" || merchandisingLabel === "HOT" ? <CatalogResultsHeader action={merchandisingLabel === "TOP" || merchandisingLabel === "NEW" || merchandisingLabel === "HOT" ? <RollingPeriodSelector activePeriod={periodState ?? null} hrefForPeriod={(target) => buildCatalogHref({ attributeFilters, availability, brandId, categoryId, categoryIds, categorySet, collection, explicitAll, merchandisingLabel, page: 1, period: target, search, sort })} locale={locale} /> : undefined} title={resultsTitle ?? merchandisingLabelName(merchandisingLabel!, copy)} /> : null}
    {(search || hasFilters) && <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm" data-catalog-active-filters>
      <span className="mr-0.5 text-zinc-500 max-sm:sr-only">{copy.activeFilters}</span>
      {categoryId && <FilterChip href={href({ categoryId: undefined })} label={selectedCategory?.name ?? copy.categories} />}
      {categorySet || categoryIds?.length ? <FilterChip href={href({ categoryIds: undefined, categorySet: undefined })} label={copy.categories} /> : null}
      {brandId && <FilterChip href={href({ brandId: undefined })} label={firstBrand?.name ?? brandLabel} />}
      {search && (!parsed?.chips.length || parsed.text) && (
        <FilterChip href={href({ search: undefined })} label={`${copy.searchFilter}: ${search}`} />
      )}
      {parsed?.chips.map((chip) => <FilterChip
        href={href({ search: chip.without || undefined, explicitAll: !chip.without || explicitAll })}
        key={`${chip.kind}:${chip.label}`}
        label={chip.label}
        prefix={chip.kind === "brand" ? brandLabel : chip.kind === "category" ? copy.categories : copy.characteristicFilter}
      />)}
      {collection && <FilterChip href={href({ collection: undefined })} label={copy.replenishment} />}
      {merchandisingLabel && <FilterChip href={href({ merchandisingLabel: undefined })} label={merchandisingLabelName(merchandisingLabel, copy)} />}
      {availability !== "all" && <FilterChip href={href({ availability: "all" })} label={availability === "in_stock" ? copy.inStock : copy.expected} />}
      {Object.entries(attributeFilters).flatMap(([key, values]) => values.map((value) => {
        const group = catalogRangeLabel(key, locale);
        const sign = key.startsWith("min_") || key === "price_min" ? "≥ " : key.startsWith("max_") || key === "price_max" ? "≤ " : "";
        return <FilterChip
          href={href({ attributeFilters: updateCatalogFacetSelection(attributeFilters, key, value) })}
          key={`${key}:${value}`}
          label={group ? `${group}: ${sign}${value}` : `${copy.characteristicFilter}: ${value}`}
        />;
      }))}
      <Link className="ml-0.5 inline-flex min-h-9 items-center text-sm font-medium text-emerald-700" href="/cabinet/catalog?view=all" prefetch={false}>{copy.clearAll}</Link>
    </div>}
    <div className="grid min-w-0 gap-3 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-6">
      <Suspense fallback={<CatalogFacetFallback copy={copy} />}>
        <CatalogFacetResults
          facetsPromise={facetsPromise}
          {...state}
          locale={locale}
          performanceMeasurement={facetPerformanceMeasurement}
          recognizedCount={parsed?.chips.length ?? 0}
          showAvailability={capabilities.showStock}
          showPriceRange={Boolean(capabilities.showPrice && capabilities.showPartnerPrice)}
          totalCount={productsResult.data.totalCount}
        />
      </Suspense>
      <section className="min-w-0 space-y-5">
        <CatalogPresentation
          capabilities={capabilities}
          catalogState={state}
          commercialViews={commercialViews}
          companyId={workspaceContextResult.success ? workspaceContextResult.data.companyId : null}
          contextBadge={collection === "replenishment" ? copy.replenishment : undefined}
          emptyState={!productsResult.data.products.length ? <CatalogSearchRecovery categories={categories} locale={locale} parsed={parsed} state={state} /> : null}
          initialMode={initialViewMode}
          products={productsResult.data.products}
          quickLinks={<CatalogQuickLinks categories={categories} locale={locale} state={{ ...state, categoryIds: categoryIds ?? [], mode: "discovery" }} />}
          userId={workspaceContextResult.success ? workspaceContextResult.data.userId : null}
        />
        {productsResult.data.products.length > 0 ? <CatalogPagination availability={availability} brandId={brandId} categoryId={categoryId} categoryIds={categoryIds} categorySet={categorySet} collection={collection} explicitAll={explicitAll} merchandisingLabel={merchandisingLabel} locale={locale} page={productsResult.data.page} pageSize={productsResult.data.pageSize} period={period} search={search} sort={sort} totalCount={productsResult.data.totalCount} attributeFilters={attributeFilters} /> : null}
      </section>
    </div>
  </CatalogSearchInteractions>;
}

type FacetProps = Pick<Props, "attributeFilters" | "availability" | "brandId" | "categoryId" | "categoryIds" | "categorySet" | "collection" | "explicitAll" | "locale" | "merchandisingLabel" | "period" | "search" | "sort"> & {
  facetsPromise: Promise<Awaited<ReturnType<typeof listCatalogFacetsAction>> | null>;
  recognizedCount: number;
  showPriceRange: boolean;
  showAvailability: boolean;
  totalCount: number;
};

export async function CatalogFacetResults({
  performanceMeasurement,
  ...props
}: FacetProps & { performanceMeasurement: DeferredPerformanceMeasurement }) {
  return performanceMeasurement(() => renderCatalogFacetResults(props));
}

async function renderCatalogFacetResults({
  facetsPromise,
  attributeFilters,
  availability,
  categoryId,
  categoryIds,
  categorySet,
  collection,
  locale,
  merchandisingLabel,
  period,
  search,
  sort,
  brandId,
  explicitAll,
  recognizedCount,
  showPriceRange,
  showAvailability,
  totalCount,
}: FacetProps) {
  const [result, brands] = await Promise.all([facetsPromise, listCatalogBrandsAction()]);
  return <CatalogFilters
    brands={brands.success ? brands.data : []}
    recognizedCount={recognizedCount}
    showAvailability={showAvailability}
    showPriceRange={showPriceRange}
    totalCount={totalCount}
    attributeFilters={attributeFilters}
    availability={availability}
    brandId={brandId}
    categoryId={categoryId}
    categoryIds={categoryIds}
    categorySet={categorySet}
    collection={collection}
    explicitAll={explicitAll}
    locale={locale}
    merchandisingLabel={merchandisingLabel}
    period={period}
    facets={result?.success ? result.data : []}
    search={search}
    sort={sort}
  />;
}

function CatalogFacetFallback({ copy }: { copy: CatalogCopy }) {
  return <aside aria-busy="true" aria-label={copy.filtersLoading} className="lg:min-h-80 rounded-lg border border-zinc-200 bg-white p-4 shadow-sm">
    <div className="h-10 animate-pulse rounded bg-zinc-100" />
    <div className="mt-5 hidden space-y-4 lg:block">{Array.from({ length: 5 }, (_, index) => <div className="h-9 animate-pulse rounded bg-zinc-100" key={index} />)}</div>
  </aside>;
}

function FilterChip({ href, label, prefix }: { href: string; label: string; prefix?: string }) { return <Link className="max-w-full truncate whitespace-nowrap lg:max-w-64 rounded-full border border-zinc-300 bg-white px-2.5 py-1 text-xs text-zinc-700 hover:border-emerald-500" href={href} prefetch={false} title={label}>{prefix && <span className="max-sm:sr-only">{prefix}: </span>}{label} ×</Link>; }
function createCommercialViewMap(views: ProductCommercialViewDto[]): Record<string, ProductCommercialViewDto> { return Object.fromEntries(views.map((view) => [view.productId, view])); }
function merchandisingLabelName(label: MerchandisingLabelCode, copy: CatalogCopy): string { return label === "TOP" ? copy.popular : label === "NEW" ? copy.newItems : copy.hotPrice; }
type CatalogCopy = ReturnType<typeof getCatalogCopy>;
