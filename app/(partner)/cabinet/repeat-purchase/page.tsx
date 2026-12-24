import Form from "next/form";
import { Search } from "lucide-react";
import styles from "@/src/modules/orders/components/RepeatSelection.module.css";
import { RepeatSelection, RepeatToggle, RepeatPeriod } from "@/src/modules/orders/components/RepeatSelection";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { BehaviorViewEvent } from "@/src/modules/behavior-analytics/components";
import type { ProductPresentationSlot } from "@/src/modules/catalog/components/CatalogPresentation";
import {
  CATALOG_VIEW_COOKIE,
  parseCategoryIds,
  parseCatalogViewMode,
  resolveCatalogQuickLinks,
  type CatalogProductCardDto,
} from "@/src/modules/catalog/services";
import { PartnerTopCategoryFilterBar } from "@/src/modules/catalog/components/PartnerTopCategoryFilterBar";
import { listMyPurchasedProductsAction } from "@/src/modules/orders/actions/previously-purchased-products.action";
import { HistoricalOrderCartButton } from "@/src/modules/orders/components/HistoricalOrderCartButton";
import { PurchaseAlternatives } from "@/src/modules/orders/components/PurchaseAlternatives";
import { repeatPurchaseHref } from "@/src/modules/orders/components/repeat-purchase-query";
import { getPartnerWorkspaceContextAction } from "@/src/modules/partner-cabinet/actions";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";
import { formatPartnerDate, formatPartnerNumber, getCatalogCopy, repeatPurchaseCopy } from "@/src/modules/partner-locale";
import { purchaseHistoryCopy } from "@/src/modules/partner-locale/purchase-history-copy";
import { NumberedPagination } from "@/src/modules/platform-ui";
import type { ProductCommercialViewDto } from "@/src/modules/pricing-inventory";
import { canonicalizeLegacyRollingPeriodParams, parseRollingPeriodState, resolveRollingPeriod, ROLLING_PERIODS } from "@/src/modules/commerce-period";

const PAGE_SIZE = 20;

type SearchParams = Promise<{
  categories?: string | string[];
  page?: string | string[];
  period?: string | string[];
  search?: string | string[];
  sort?: string | string[];
}>;

export default async function RepeatPurchasePage({ searchParams }: { searchParams: SearchParams }) {
  const [params, locale, cookieStore, workspaceResult] = await Promise.all([
    searchParams,
    getPartnerLocale(),
    cookies(),
    getPartnerWorkspaceContextAction(),
  ]);
  if (!workspaceResult.success && workspaceResult.errorCode === "AUTH_REQUIRED") redirect("/auth/sign-in");
  const canonicalHref = canonicalizeLegacyRollingPeriodParams("/cabinet/repeat-purchase", params);
  if (canonicalHref) redirect(canonicalHref);

  const copy = repeatPurchaseCopy(locale);
  const history = purchaseHistoryCopy(locale);
  const requestedSort = single(params.sort);
  const sort = requestedSort === "name" || requestedSort === "frequent" ? requestedSort : "recent";
  const page = positivePage(single(params.page));
  const periodState = parseRollingPeriodState(single(params.period));
  const period = resolveRollingPeriod(periodState);
  const search = single(params.search).trim().slice(0, 100);
  const categoryIds = parseCategoryIds(params.categories);
  const result = await listMyPurchasedProductsAction({
    sort,
    categoryIds,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
    period,
    search,
  });
  if (!result.success && result.errorCode === "AUTH_REQUIRED") redirect("/auth/sign-in");
  if (!result.success || !workspaceResult.success) {
    return <section className="border border-rose-200 bg-rose-50 p-6"><h1 className="font-semibold text-rose-900">{copy.unavailableTitle}</h1><p className="mt-1 text-sm text-rose-800">{copy.unavailableMessage}</p></section>;
  }

  const data = result.data;
  const topCategories = resolveCatalogQuickLinks(data.categories, locale)
    .filter((category) => (category.productCount ?? 0) > 0);
  const allowedCategoryIds = new Set(topCategories.flatMap((category) => category.categoryIds));
  const selectedCategoryIds = categoryIds.filter((id) => allowedCategoryIds.has(id));
  if (selectedCategoryIds.length !== categoryIds.length) {
    redirect(repeatPurchaseHref({ categoryIds: selectedCategoryIds, page: 1, period, search, sort }));
  }
  const totalPages = Math.max(1, Math.ceil(data.totalCount / PAGE_SIZE));
  const query = { categoryIds: selectedCategoryIds, period, search, sort } as const;
  if (page > totalPages) redirect(repeatPurchaseHref({ ...query, page: totalPages }));
  const currentHref = repeatPurchaseHref({ ...query, page });
  const capabilities = workspaceResult.data.capabilities.productCard;
  const catalog = getCatalogCopy(locale);
  const commercialViews: Record<string, ProductCommercialViewDto> = {};
  const productSlots: Record<string, ProductPresentationSlot> = {};
  const products: CatalogProductCardDto[] = data.items.map((item) => {
    const id = item.id ?? item.lineId;
    const name = item.name ?? copy.unknownProduct;
    const archived = !item.id || !item.slug || !item.current.productId;
    const date = formatPartnerDate(item.lastPurchasedAt, locale, { dateStyle: "short", timeZone: "Europe/Chisinau" });
    const context = <div className="space-y-1 pt-1 text-xs text-zinc-600" data-purchase-history={item.lineId}>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span>{history.orders} <strong className="text-zinc-900">{formatPartnerNumber(item.purchaseCount, locale)}</strong></span>
        <span>{history.quantity} <strong className="text-zinc-900">{formatPartnerNumber(item.totalQuantity, locale)}</strong></span>
      </div>
      <Link className="inline-block text-emerald-800 underline underline-offset-2" href={`/cabinet/orders/${item.orderId}?back=${encodeURIComponent(currentHref)}`} prefetch={false}>{history.last} · {date}</Link>
      <PurchaseAlternatives current={item.current} locale={locale} returnHref={currentHref} />
      {!archived && item.current.price && capabilities.showPartnerPrice && workspaceResult.data.capabilities.canCreateCommercialProposal ? (
        <Link className="inline-flex min-h-9 items-center font-semibold text-emerald-800 underline underline-offset-2"
          href={`/cabinet/estimates/new?source=purchase&productId=${encodeURIComponent(id)}`} prefetch={false}>
          {locale === "ro" ? "Deviz cu acest produs" : "Создать смету с товаром"}
        </Link>
      ) : null}
    </div>;
    productSlots[id] = {
      context,
      favorite: item.current.watching === true,
      hasFavoriteAction: item.current.canWatch,
      commercial: capabilities.showPartnerPrice && !archived ? <div className="flex h-full w-full min-w-0 flex-col justify-center gap-1 bg-zinc-50 px-3 text-xs">
        <span className="text-zinc-600">{catalog.partnerPrice}</span>
        {item.current.price
          ? <strong className="text-base text-emerald-800">{item.current.price}</strong>
          : <span className="font-semibold text-amber-800">{history.missing_price}</span>}
      </div> : undefined,
      actions: capabilities.canAddToOrder && item.current.canRepeat && !archived
        ? <HistoricalOrderCartButton orderId={item.orderId} lineId={item.lineId} locale={locale} productName={name} single />
        : null,
      replacement: archived ? <article aria-label={history.archived} className="min-w-0 space-y-2 rounded-md border border-zinc-200 bg-zinc-50 p-3 [overflow-wrap:anywhere]">
        {item.sku ? <p className="text-xs font-medium text-zinc-500">SKU {item.sku}</p> : null}
        <h2 className="text-sm font-semibold text-zinc-950">{name}</h2>
        <p className="text-sm font-medium text-amber-800">{history.inactive}</p>
        {context}
      </article> : undefined,
    };
    if (item.commercialView && !archived) commercialViews[id] = item.commercialView;
    return {
      id,
      sku: item.sku ?? "",
      name,
      slug: item.slug ?? "",
      shortDescription: null,
      imageUrl: item.imageUrl,
      brand: null,
      category: item.categoryId && item.categoryName && item.categorySlug ? {
        id: item.categoryId,
        parentId: null,
        name: item.categoryName,
        slug: item.categorySlug,
        description: null,
      } : null,
      keyCharacteristics: [],
      datasheet: null,
      merchandisingLabels: [],
    };
  });

  return <div className="min-w-0 space-y-4" data-repeat-purchase-page>
    <BehaviorViewEvent dedupeKey={`repeat-purchase:${period}:${selectedCategoryIds.join(",") || "all"}:${search}:${page}`} eventName="catalog_viewed" resultCount={data.totalCount} route="/cabinet/repeat-purchase" searchQuery={search || undefined} sourceSurface="repeat_purchase_history" />
    <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1" data-partner-page-header>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4"><h1 className="text-2xl font-semibold text-zinc-950">{history.products}</h1><RepeatPeriod active={periodState} periods={ROLLING_PERIODS.map(days => ({ days, href: repeatPurchaseHref({ ...query, period: days }) }))} /></div>
      {capabilities.canAddToOrder && <RepeatToggle />}
      <p className="text-sm font-medium text-zinc-600" data-repeat-purchase-total><strong className="text-zinc-950">{data.totalCount}</strong> {copy.products}</p>
    </header>
    <RepeatSelection
      controls={<div className={`${styles.filters} border-y border-zinc-200 bg-white py-3`}>
      <Form prefetch={false} action="/cabinet/repeat-purchase" className="flex min-w-0 flex-wrap gap-2" role="search">
        <input name="sort" type="hidden" value={sort} />
        {selectedCategoryIds.length ? <input name="categories" type="hidden" value={selectedCategoryIds.join(",")} /> : null}
        {periodState ? <input name="period" type="hidden" value={periodState} /> : null}
        <label className="min-w-[12rem] flex-[1_1_24rem]"><span className="sr-only">{copy.searchLabel}</span><input className="h-11 w-full rounded border border-zinc-300 px-3 text-sm outline-none focus:border-emerald-600 focus-visible:ring-2 focus-visible:ring-emerald-200" defaultValue={search} name="search" placeholder={copy.searchPlaceholder} type="search" /></label>
        <button className="inline-flex h-11 items-center justify-center rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white" type="submit" aria-label={copy.search}><Search aria-hidden size={19} /><span>{copy.search}</span></button>
        <Link className="inline-flex h-11 items-center justify-center rounded-none border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 hover:border-emerald-600 hover:text-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600" href="/cabinet/catalog" data-full-catalog prefetch={false}>{copy.wholeCatalog}</Link>
        {search ? <Link className="inline-flex h-11 items-center justify-center rounded border border-zinc-300 px-3 text-sm font-semibold text-zinc-700" href={repeatPurchaseHref({ ...query, search: "" })} prefetch={false}>{copy.clearSearch}</Link> : null}
      </Form>
      <nav aria-label={history.sort} className="mt-2 flex flex-wrap items-center gap-x-4 text-sm">
        {(["recent", "frequent", "name"] as const).map((key) => <Link
          aria-current={sort === key ? "page" : undefined}
          className={`inline-flex min-h-10 items-center border-b-2 ${sort === key ? "border-emerald-700 font-semibold text-emerald-800" : "border-transparent text-zinc-600 hover:text-emerald-700"}`}
          href={repeatPurchaseHref({ ...query, sort: key })}
          key={key}
          prefetch={false}
        >{history[key]}</Link>)}
      </nav>
    </div>}
      catalogLabel={copy.wholeCatalog}
      preferList={!cookieStore.has(CATALOG_VIEW_COOKIE)}
      history={data.items.map(item => ({
        alternatives: item.current.canWatch || item.current.analogs.length > 0,
        last: item.lastQuantity,
        date: formatPartnerDate(item.lastPurchasedAt, locale, { dateStyle: "short", timeZone: "Europe/Chisinau" }),
        enabled: item.current.canRepeat && item.current.productId === item.id && item.current.status !== "temporarily_unavailable",
      }))}
      capabilities={capabilities}
      catalogState={{ attributeFilters: {}, availability: "all", categoryId: undefined, categoryIds: selectedCategoryIds, explicitAll: true, page, search: search || undefined, sort: "default" }}
      commercialViews={commercialViews}
      companyId={workspaceResult.data.companyId}
      detailReturnHref={currentHref}
      emptyState={<section className="border border-zinc-200 bg-white p-6"><h2 className="font-semibold text-zinc-950">{copy.emptyTitle}</h2><p className="mt-1 text-sm text-zinc-600">{copy.emptyMessage}</p>
        <Link prefetch={false} className="inline-flex min-h-11 items-center text-emerald-800 underline"
          href={data.allCount ? "/cabinet/repeat-purchase" : "/cabinet/catalog"}>
          {data.allCount ? (locale === "ro" ? "Resetează filtrele" : "Сбросить фильтры") : copy.wholeCatalog}
        </Link></section>}
      initialMode={parseCatalogViewMode(cookieStore.get(CATALOG_VIEW_COOKIE)?.value)}
      products={products}
      productSlots={productSlots}
      quickLinks={<PartnerTopCategoryFilterBar allCount={data.allCount} allLabel={copy.allCategories} categories={topCategories} currentHref={currentHref} selectedCategoryIds={selectedCategoryIds} />}
      userId={workspaceResult.data.userId}
    />
    <NumberedPagination ariaLabel={copy.pages} currentPage={Math.min(page, totalPages)} hrefForPage={(target) => repeatPurchaseHref({ ...query, page: target })} locale={locale} totalPages={totalPages} />
  </div>;
}

function positivePage(value: string): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

function single(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}
