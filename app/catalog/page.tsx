import { PublicCatalogUnavailable } from "@/src/modules/public-retail/components/PublicCatalogUnavailable";
import { publicReads } from "@/src/lib/performance/public-read-pool";
import { Suspense } from "react";
import { PublicBlogInlineLinks } from "@/src/modules/public-blog/components";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { PublicRetailCatalog } from "@/src/modules/public-retail/components/PublicRetailCatalog";
import { PublicRetailShowcase } from "@/src/modules/public-retail/components/PublicRetailShowcase";
import { PublicRetailShell } from "@/src/modules/public-retail/components/PublicRetailShell";
import { PublicStructuredData } from "@/src/modules/public-retail/components/PublicStructuredData";
import { publicRetailLocale, publicRetailVisibleCategories } from "@/src/modules/public-retail/presentation";
import { buildPublicCategoryContent, loadPublicCategoryMetadata, type PublicCategoryContent } from "@/src/modules/public-retail/content";
import { buildPublicMetadata, publicBreadcrumbSchema, publicCatalogSeoState, publicCategorySeoDescription, publicLocalizedUrl } from "@/src/modules/public-retail/seo";
import { getPublicRetailCategories, getPublicRetailCategoryFacets, getPublicRetailFacets, getPublicRetailProducts, getPublicRetailShowcase } from "@/src/modules/public-retail/server";
import { parseCatalogAttributeFilters } from "@/src/modules/catalog/services/catalog-sort-state";
import { publicRetailCatalogReturnHref } from "@/src/modules/public-retail/catalog-links";
import type { PublicRetailMerchandisingMode, PublicRetailPriceSort } from "@/src/modules/public-retail/types";
import { isValidPublicCatalogRequest, publicCatalogDailyRotationSeed } from "@/src/modules/public-retail/public-catalog-request";
import { getPublicBlogForCategory } from "@/src/modules/public-blog/server";
import { canonicalizeLegacyRollingPeriodParams, parseRollingPeriodState, resolveRollingPeriod } from "@/src/modules/commerce-period";

type Params = Record<string, string | string[] | undefined>;

export async function generateMetadata({ searchParams }: { searchParams: Promise<Params> }): Promise<Metadata> {
  const params = await searchParams;
  if (!isValidPublicCatalogRequest(params)) notFound();
  const locale = publicRetailLocale(params.lang);
  const requestedCategory = single(params.category)?.trim();
  const categories = requestedCategory ? publicRetailVisibleCategories(await getPublicRetailCategories(locale).catch(() => [])) : [];
  const state = publicCatalogSeoState(params, new Set(categories.map((category) => category.slug)));
  const category = categories.find((item) => item.slug === state.categorySlug);
  const content = category ? await loadPublicCategoryMetadata(category, locale, (slug, lang) => getPublicRetailCategoryFacets(slug, lang).catch(() => [])) : null;
  const title = content
    ? content.metaTitle
    : locale === "ro" ? "Catalog de sisteme de securitate | Novotech" : "Каталог систем безопасности | Novotech";
  const metadata = buildPublicMetadata({
    locale,
    path: "/catalog",
    title,
    description: content?.metaDescription ?? publicCategorySeoDescription(undefined, undefined, locale),
    canonicalParams: state.canonicalParams,
    index: state.index,
    follow: true,
  });
  // Index/follow is the default. Never send a conflicting positive directive
  // if a critical read fails after metadata has already streamed.
  if (state.index) delete metadata.robots;
  return metadata;
}

export default async function PublicCatalogPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  if (!isValidPublicCatalogRequest(params)) notFound();
  const canonicalHref = canonicalizeLegacyRollingPeriodParams("/catalog", params, ["period", "newPeriod", "hotPeriod"]);
  if (canonicalHref) redirect(canonicalHref);
  const locale = publicRetailLocale(params.lang);
  const single = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
  const q = single(params.q)?.trim() || undefined;
  const category = single(params.category)?.trim() || undefined;
  const availability = single(params.availability)?.trim() || undefined;
  const view = single(params.view)?.trim();
  const sort = single(params.sort)?.trim();
  const returnHref = publicRetailCatalogReturnHref(locale, single(params.return));
  const page = Math.max(1, Number(single(params.page)) || 1);
  const periodState = parseRollingPeriodState(single(params.period));
  const period = resolveRollingPeriod(periodState);
  const showcasePeriods = {
    popular: parseRollingPeriodState(single(params.period)),
    new: parseRollingPeriodState(single(params.newPeriod)),
    hot: parseRollingPeriodState(single(params.hotPeriod)),
  };
  const attributeFilters = parseCatalogAttributeFilters(params);
  if (!hasListingIntent(params)) {
    const rotationSeed = publicCatalogDailyRotationSeed();
    const [showcase, categories] = await Promise.all([
      getPublicRetailShowcase(locale, rotationSeed, { popular: resolveRollingPeriod(showcasePeriods.popular), new: resolveRollingPeriod(showcasePeriods.new), hot: resolveRollingPeriod(showcasePeriods.hot) }),
      getPublicRetailCategories(locale),
    ]).catch(() => [null, null] as const);
    if (!showcase || !categories) return unavailable(locale);
    publicReads.response("full");
    const schema = [
      { "@type": "CollectionPage", name: locale === "ro" ? "Catalog de sisteme de securitate" : "Каталог систем безопасности", url: publicLocalizedUrl("/catalog", locale) },
      publicBreadcrumbSchema([
        { name: locale === "ro" ? "Principală" : "Главная", url: publicLocalizedUrl("/", locale) },
        { name: locale === "ro" ? "Catalog" : "Каталог", url: publicLocalizedUrl("/catalog", locale) },
      ]),
    ];
    return <PublicRetailShell deferCartSummary languagePath="/catalog" locale={locale}><PublicStructuredData data={schema} /><main><PublicRetailShowcase categories={categories} locale={locale} periods={showcasePeriods} showcase={showcase} /></main></PublicRetailShell>;
  }
  const merchandisingMode: PublicRetailMerchandisingMode | undefined = q && view !== "hot" ? undefined : view === "replenishment" ? "replenishment" : view === "special" ? "special" : view === "new" ? "new" : view === "hot" ? "hot" : view === "popular" ? "popular" : undefined;
  const priceSort: PublicRetailPriceSort | undefined = sort === "price_desc" ? "price_desc" : sort === "price_asc" ? "price_asc" : undefined;
  const mode = merchandisingMode ?? priceSort;
  const categoryFacetRead = category && !q && !availability && Object.keys(attributeFilters).length === 0
    ? getPublicRetailCategoryFacets(category, locale)
    : getPublicRetailFacets({ categorySlug: category, search: q, availability, facets: attributeFilters, locale });
  const [categories, products, facetResult] = await Promise.all([
    getPublicRetailCategories(locale),
    getPublicRetailProducts({ locale, categorySlug: category, search: q, availability, facets: attributeFilters, mode, page, pageSize: 24, period }),
    categoryFacetRead.catch(() => null),
  ]).catch(() => [null, null, null] as const);
  if (!products || !categories) return unavailable(locale);
  // The product RPC itself enforces all selected filters, including the ones
  // temporarily missing from the optional facet controls.
  const categoryFacets = facetResult ?? [];
  if (!facetResult) publicReads.record("degraded");

  const visibleCategories = publicRetailVisibleCategories(categories);
  const seoState = publicCatalogSeoState(params, new Set(visibleCategories.map((item) => item.slug)));
  const activeCategory = visibleCategories.find((item) => item.slug === seoState.categorySlug);
  const categoryContent = activeCategory
    ? buildPublicCategoryContent({ category: activeCategory, categories: visibleCategories, facets: categoryFacets, locale })
    : null;
  const canonicalUrl = publicLocalizedUrl("/catalog", locale, seoState.canonicalParams);
  const breadcrumbItems = publicCategoryBreadcrumbs(categoryContent, locale);
  const schema = [
    {
      "@type": "CollectionPage",
      name: activeCategory?.name ?? (locale === "ro" ? "Catalog" : "Каталог"),
      url: canonicalUrl,
      numberOfItems: products.totalCount,
      ...(activeCategory ? { mainEntity: {
        "@type": "ItemList",
        itemListElement: products.items.map((product, index) => ({
          "@type": "ListItem",
          position: products.offset + index + 1,
          name: product.name,
          url: publicLocalizedUrl(`/products/${product.slug}`, locale),
        })),
      } } : {}),
    },
    publicBreadcrumbSchema(breadcrumbItems),
  ];
  if (!activeCategory) publicReads.response(facetResult ? "full" : "partial");
  return <PublicRetailShell deferCartSummary languagePath="/catalog" locale={locale}><PublicStructuredData data={schema} /><main><PublicRetailCatalog facetsUnavailable={!facetResult} materials={activeCategory ? (
    <Suspense fallback={null}><CategoryMaterials partial={!facetResult} activeCategory={activeCategory} locale={locale} /></Suspense>
  ) : null} breadcrumbs={breadcrumbItems} categories={categories} categoryContent={categoryContent} facets={categoryFacets} locale={locale} products={products} state={{ q, category, availability, attributeFilters, mode: merchandisingMode, sort: priceSort, returnHref, page, period, periodState }} /></main></PublicRetailShell>;
}

function publicCategoryBreadcrumbs(content: PublicCategoryContent | null, locale: "ru" | "ro") {
  return [
    { name: locale === "ro" ? "Principală" : "Главная", url: publicLocalizedUrl("/", locale) },
    { name: locale === "ro" ? "Catalog" : "Каталог", url: publicLocalizedUrl("/catalog", locale) },
    ...(content?.path.map((category) => ({
      name: category.name,
      url: publicLocalizedUrl("/catalog", locale, { category: category.slug }),
    })) ?? []),
  ];
}

function hasListingIntent(params: Params): boolean {
  return Object.keys(params).some((key) => ["q", "category", "availability", "view", "sort", "page", "return"].includes(key) || key.startsWith("attr."));
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function unavailable(locale: "ru" | "ro") {
  publicReads.response("criticalUnavailable");
  return <PublicCatalogUnavailable locale={locale} />;
}

async function CategoryMaterials({ activeCategory, locale, partial }: { partial: boolean; activeCategory: { id: string }; locale: "ru" | "ro" }) {
  const articles = await getPublicBlogForCategory(activeCategory.id, locale).catch(() => null);
  publicReads.response(partial || !articles ? "partial" : "full");
  return <PublicBlogInlineLinks articles={articles ?? []} locale={locale} title={locale === "ro" ? "Ghiduri pentru această categorie" : "Материалы по этой категории"} />;
}
