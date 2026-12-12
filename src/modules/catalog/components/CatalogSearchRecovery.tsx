import Link from "next/link";
import { Suspense } from "react";

import { listCatalogProductsAction } from "../actions/list-products.action";
import type { CatalogCategoryDto } from "../services/catalog.service";
import { buildCatalogHref } from "../services/catalog-sort-state";
import { buildCatalogProductHref } from "../services/catalog-return-target";
import type { interpretSearch } from "../services/professional-search";
import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";
import { EmptyCatalog } from "./EmptyCatalog";

type RecoveryProps = {
  categories: CatalogCategoryDto[];
  locale: PartnerLocale;
  parsed: ReturnType<typeof interpretSearch> | null;
  state: Parameters<typeof buildCatalogHref>[0];
};

const linkClass = "inline-flex min-h-11 items-center justify-center rounded-md border border-emerald-700 px-3 text-sm font-semibold text-emerald-800 hover:bg-emerald-50";

export function CatalogSearchRecovery({ categories, locale, parsed, state }: RecoveryProps) {
  const copy = getCatalogCopy(locale);
  const { search } = state;
  const ro = locale === "ro";
  const hints = parsed?.categoryHints.map((hint) => hint.trim().toLowerCase()).filter(Boolean) ?? [];
  const relevant = categories.filter(({ name }) => hints.some((hint) => name.toLowerCase().includes(hint))).slice(0, 3);
  const hasConstraints = state.categoryId || state.categorySet || state.categoryIds?.length || state.brandId
    || state.collection || state.merchandisingLabel || state.availability !== "all" || Object.keys(state.attributeFilters ?? {}).length;

  return <EmptyCatalog message={search ? copy.noSearchResults : copy.noCategoryProducts} title={copy.notFoundTitle}>
    {search && <p className="mt-1 break-words font-semibold text-zinc-900">«{search}»</p>}
    <div className="mt-4 flex flex-wrap justify-center gap-2">
      {parsed?.correction && parsed.correction !== search && (
        <Link className={linkClass} href={buildCatalogHref({ ...state, search: parsed.correction, page: 1 })} prefetch={false}>
          {ro ? "Ați vrut să scrieți" : "Возможно, вы имели в виду"} «{parsed.correction}»?
        </Link>
      )}
      {search && hasConstraints ? <Link className={linkClass} href={buildCatalogHref({ search, sort: state.sort })} prefetch={false}>
        {ro ? "Caută fără filtre" : "Искать без фильтров"}
      </Link> : null}
      {relevant.map((category) => <Link className={linkClass} href={buildCatalogHref({ categoryId: category.id })} key={category.id} prefetch={false}>
        {ro ? "Categorie" : "Категория"} · {category.name}
      </Link>)}
      <Link className="inline-flex min-h-11 items-center px-2 text-sm text-emerald-800 underline" href={`/contacts?lang=${locale}`} prefetch={false}>
        {ro ? "Cere ajutor la alegerea produsului" : "Помощь в подборе товара"}
      </Link>
    </div>
    {parsed?.nearModel && parsed.nearModel !== search && (
      <Suspense fallback={null}>
        <NearModels locale={locale} prefix={parsed.nearModel} state={state} />
      </Suspense>
    )}
  </EmptyCatalog>;
}

async function NearModels({ locale, prefix, state }: { locale: PartnerLocale; prefix: string; state: RecoveryProps["state"] }) {
  const result = await listCatalogProductsAction({ ...state, search: prefix, page: 1, pageSize: 4, sort: "default" });
  if (!result.success) return null;
  const normalized = (value: string) => value.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const model = normalized(prefix);
  if (model.length < 3) return null;
  const products = result.data.products.filter((item) => normalized(item.name).includes(model));
  if (!products.length) return null;
  const returnTarget = buildCatalogHref(state);
  return <section className="mt-4 border-t border-zinc-200 pt-4">
    <h3 className="text-sm font-medium text-zinc-600">{locale === "ro" ? "Modele apropiate" : "Близкие модели"}</h3>
    <div className="mt-2 flex flex-wrap justify-center gap-2">
      {products.map((product) => <Link className={linkClass} data-search-product={product.id} href={buildCatalogProductHref(product.slug, returnTarget)} key={product.id} prefetch={false}>
        {product.name}
      </Link>)}
    </div>
  </section>;
}
