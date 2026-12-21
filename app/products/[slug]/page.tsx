import { publicReads } from "@/src/lib/performance/public-read-pool";
import { PublicCatalogUnavailable } from "@/src/modules/public-retail/components/PublicCatalogUnavailable";
import { Suspense } from "react";
import type { PublicRetailProductDetailDto, PublicRetailLocale } from "@/src/modules/public-retail/types";
import type { Metadata } from "next";
import { ArrowLeft, ExternalLink, FileText, ImageIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PublicRetailShell } from "@/src/modules/public-retail/components/PublicRetailShell";
import { PublicStructuredData } from "@/src/modules/public-retail/components/PublicStructuredData";
import { availabilityCopy, availabilityTone, formatRetailPrice, publicRetailLocale, retailCopy } from "@/src/modules/public-retail/presentation";
import { buildPublicMetadata, publicBreadcrumbSchema, publicLocalizedUrl, publicMerchantProductImageUrls, publicProductMedia, publicProductSchema } from "@/src/modules/public-retail/seo";
import { getPublicRetailProduct } from "@/src/modules/public-retail/server";
import { PublicRetailAddToCartButton } from "@/src/modules/public-retail/components/PublicRetailAddToCartButton";
import { PublicRetailProductCard } from "@/src/modules/public-retail/components/PublicRetailProductCard";
import { PublicBreadcrumbs } from "@/src/modules/public-retail/components/PublicBreadcrumbs";
import { CatalogProductGridFrame } from "@/src/modules/catalog/components/CatalogPresentationPrimitives";
import { publicRetailFilterHref } from "@/src/modules/public-retail/catalog-links";
import { isUsefulPublicDescription, publicProductMetaDescription, resolvePublicProductDescription, sanitizePublicContentText } from "@/src/modules/public-retail/content";
import { getPublicRetailRelatedProducts } from "@/src/modules/public-retail/server";
import { getPublicBlogForProduct } from "@/src/modules/public-blog/server";
import { PublicBlogInlineLinks } from "@/src/modules/public-blog/components";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const locale = publicRetailLocale(query.lang);
  const product = await getPublicRetailProduct(slug, locale).catch(() => null);
  if (!product) return {};
  const context = product.brand?.name ?? product.categoryPath.at(-1)?.name;
  const title = product.seoTitle ?? (context && !product.name.toLocaleLowerCase().includes(context.toLocaleLowerCase())
    ? `${product.name} — ${context} | Novotech`
    : `${product.name} | Novotech`);
  return buildPublicMetadata({
    locale,
    path: `/products/${product.slug}`,
    title,
    description: publicProductMetaDescription(product, locale),
    images: publicMerchantProductImageUrls(product),
  });
}
export default async function PublicProductPage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const locale = publicRetailLocale(query.lang);
  if (slug.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) notFound();
  const product = await getPublicRetailProduct(slug, locale).catch(() => undefined);
  if (product === undefined) {
    publicReads.response("criticalUnavailable");
    return <PublicCatalogUnavailable locale={locale} />;
  }
  if (!product) notFound();
  const copy = retailCopy[locale];
  const images = publicProductMedia(product);
  const resolvedDescription = resolvePublicProductDescription(product, locale);
  const summary = isUsefulPublicDescription(product.shortDescription)
    ? sanitizePublicContentText(product.shortDescription ?? "")
    : resolvedDescription.source === "fallback" ? resolvedDescription.text : null;
  const productUrl = publicLocalizedUrl(`/products/${product.slug}`, locale);
  const breadcrumbItems = [
    { name: locale === "ro" ? "Principală" : "Главная", url: publicLocalizedUrl("/", locale) },
    { name: copy.catalog, url: publicLocalizedUrl("/catalog", locale) },
    ...product.categoryPath.map((category) => ({ name: category.name, url: publicLocalizedUrl("/catalog", locale, { category: category.slug }) })),
    { name: product.name, url: productUrl },
  ];
  const productSchema = publicProductSchema(product, locale);
  const structuredData = [
    ...(productSchema ? [productSchema] : []),
    publicBreadcrumbSchema(breadcrumbItems),
  ];
  return <PublicRetailShell languagePath={`/products/${product.slug}`} locale={locale}><PublicStructuredData data={structuredData} /><main className="mx-auto max-w-[1280px] px-4 py-8 sm:px-6 lg:px-8">
    <PublicBreadcrumbs items={breadcrumbItems} label={locale === "ro" ? "Navigare ierarhică" : "Хлебные крошки"} />
    <div className="mt-6 grid gap-9 lg:grid-cols-[minmax(0,1fr)_minmax(360px,0.75fr)]">
      <section aria-label={locale === "ro" ? "Imagini produs" : "Изображения товара"}>{images.length ? <div className="grid gap-3 sm:grid-cols-2">{images.slice(0, 4).map((image, index) => <div className={`relative aspect-[4/3] overflow-hidden bg-zinc-50 ${index === 0 ? "sm:col-span-2" : ""}`} key={image.url}><Image alt={image.alt || product.name} className="object-contain p-6" fill priority={index === 0} sizes={index === 0 ? "(max-width: 1024px) 100vw, 60vw" : "30vw"} src={image.url} /></div>)}</div> : <div className="grid aspect-[4/3] place-items-center bg-zinc-50 text-zinc-300"><ImageIcon aria-hidden="true" className="size-16" /><span className="sr-only">Изображение отсутствует</span></div>}</section>
      <section className="lg:sticky lg:top-32 lg:self-start"><p className="text-xs font-semibold uppercase text-zinc-500">{product.brand?.name ?? product.categoryPath.at(-1)?.name ?? "Novotech"}</p><h1 className="mt-3 text-3xl font-semibold leading-tight sm:text-4xl">{product.name}</h1><p className="mt-3 text-sm text-zinc-500">{copy.sku}: {product.sku}</p><div className="mt-7 border-y border-zinc-200 py-6"><p className="text-3xl font-semibold tabular-nums">{formatRetailPrice(product.price.amount, product.price.currency, locale)}</p><p className="mt-1 text-xs text-zinc-500">{copy.price}</p><p className={`mt-4 text-sm font-semibold ${availabilityTone(product.availability)}`}>{availabilityCopy[locale][product.availability]}</p></div>{summary ? <p className="mt-6 text-sm leading-7 text-zinc-600" data-content-source={resolvedDescription.source}>{summary}</p> : null}<div className="mt-6"><PublicRetailAddToCartButton locale={locale} publicProductId={product.id} source="product_detail" /></div>{product.calculatorEligible ? <><Link className="mt-3 flex min-h-12 items-center justify-center border border-zinc-300 px-5 text-sm font-semibold hover:border-blue-700 hover:text-blue-800" href={`/calculator/cctv?lang=${locale}`}>{copy.chooseSystem}</Link><Link className="mt-3 flex min-h-12 items-center justify-center border border-zinc-300 px-5 text-sm font-semibold hover:border-blue-700 hover:text-blue-800" href={`/account/installations/new?productId=${product.id}&productSlug=${encodeURIComponent(product.slug)}`}>{locale === "ro" ? "Alege instalatorul" : "Выбрать установщика"}</Link></> : null}<ul className="mt-5 grid gap-2 text-xs leading-5 text-zinc-600"><li>{locale === "ro" ? "Livrare în Moldova" : "Доставка по Молдове"}</li><li>{locale === "ro" ? "Garanție pentru echipamente" : "Гарантия на оборудование"}</li><li>{locale === "ro" ? "Consultanță privind compatibilitatea" : "Консультация по совместимости"}</li></ul></section>
    </div>
    {product.specifications.length ? <section className="mt-14 border-t border-zinc-200 pt-8"><h2 className="text-2xl font-semibold">{copy.specifications}</h2><dl className="mt-5 grid gap-x-8 sm:grid-cols-2">{product.specifications.map((item) => <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-4 border-b border-zinc-100 py-3 text-sm" key={`${item.key}:${item.value}`}><dt className="text-zinc-500">{item.label}</dt><dd className="break-words font-medium">{item.filterable && /^property_[0-9a-f-]{36}$/.test(item.key) ? <Link className="text-blue-800 underline decoration-blue-300 underline-offset-4 hover:text-blue-950" href={publicRetailFilterHref(locale, { attributeFilters: {}, page: 1 }, { facet: { key: item.key, value: item.value }, facetMode: "include" })} prefetch={false}>{item.value}</Link> : item.value}</dd></div>)}</dl></section> : null}
    {product.datasheet ? <section className="mt-10 border-t border-zinc-200 pt-8"><h2 className="text-2xl font-semibold">{copy.documents}</h2><div className="mt-4 flex min-h-14 flex-wrap items-center justify-between gap-3 border border-zinc-200 p-3 sm:max-w-xl"><span className="flex items-center gap-3 text-sm font-semibold"><FileText aria-hidden="true" className="size-5 text-blue-700" />{copy.datasheet}</span><a aria-label={`${copy.openDocument}: ${copy.datasheet}`} className="inline-flex min-h-11 items-center gap-2 bg-zinc-950 px-4 text-sm font-semibold text-white hover:bg-blue-700" href={product.datasheet.url} rel="noopener noreferrer" target="_blank">{copy.openDocument}<ExternalLink aria-hidden="true" className="size-4" /></a></div></section> : null}
    {product.description && resolvedDescription.source !== "fallback" ? <section className="mt-12 max-w-4xl" data-content-source={resolvedDescription.source}><h2 className="text-2xl font-semibold">{copy.description}</h2><p className="mt-4 whitespace-pre-line text-sm leading-7 text-zinc-600">{resolvedDescription.text}</p></section> : null}
    <Suspense fallback={<div aria-hidden="true" className="h-80" />}>
      <ProductMaterials product={product} locale={locale} />
    </Suspense>
    <Link className="public-brand-link mt-10 inline-flex min-h-11 items-center gap-2 text-sm font-semibold" href={`/catalog?lang=${locale}`}><ArrowLeft aria-hidden="true" className="size-4" />{copy.backToCatalog}</Link>
  </main></PublicRetailShell>;
}

async function ProductMaterials({ product, locale }: { product: PublicRetailProductDetailDto; locale: PublicRetailLocale }) {
  const [related, materials] = await Promise.all([
    getPublicRetailRelatedProducts(product.slug, locale).catch(() => null),
    getPublicBlogForProduct(product.id, locale).catch(() => null),
  ]);
  publicReads.response(related && materials ? "full" : "partial");
  const relatedProducts = related ?? [];
  return <>
    <PublicBlogInlineLinks articles={materials ?? []} locale={locale} title={locale === "ro" ? "Materiale utile" : "Полезные материалы"} />
    {relatedProducts.length ? <section className="mt-12 border-t border-zinc-200 pt-8" aria-labelledby="related-products-heading"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-semibold text-blue-700">NOVOTECH SYSTEMS · DISTRIBUTION</p><h2 className="mt-1 text-2xl font-semibold" id="related-products-heading">{locale === "ro" ? "Produse similare" : "Похожие товары"}</h2></div><Link className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-800 hover:text-blue-950" href={`/catalog?lang=${locale}&category=${product.categoryPath.at(-1)?.slug ?? ""}`}>{locale === "ro" ? "Toată categoria" : "Вся категория"}</Link></div><div className="mt-5"><CatalogProductGridFrame>{relatedProducts.map((related) => <PublicRetailProductCard key={related.id} locale={locale} product={related} />)}</CatalogProductGridFrame></div></section> : null}
  </>;
}
