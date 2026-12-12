import Link from "next/link";
import type { CatalogCategoryDto } from "../services";
import { buildCatalogHref } from "../services/catalog-sort-state";
import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";

type Props = {
  categories: CatalogCategoryDto[];
  locale?: PartnerLocale;
  selectedId?: string;
  context?: Parameters<typeof buildCatalogHref>[0];
};

export function CatalogBreadcrumb({ categories, context, locale = "ru", selectedId }: Props) {
  const copy = getCatalogCopy(locale);
  const byId = new Map(categories.map((category) => [category.id, category]));
  const path: CatalogCategoryDto[] = [];
  const visited = new Set<string>();
  let current = selectedId ? byId.get(selectedId) : undefined;
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    path.unshift(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  if (!path.length) return null;
  const href = (categoryId?: string) => buildCatalogHref({
    ...context, categoryId, categoryIds: undefined, categorySet: undefined,
    explicitAll: !categoryId || context?.explicitAll, page: 1,
  });

  return <nav aria-label={copy.breadcrumbs} className="flex flex-wrap items-center gap-2 text-sm text-zinc-500">
    <Link href={href()} prefetch={false}>{copy.allCatalog}</Link>
    {path.map((item) => <span className="flex min-w-0 items-center gap-2" key={item.id}>
      <span aria-hidden="true">/</span>
      {item.id === selectedId
        ? <span aria-current="page" className="min-w-0 break-words font-medium text-zinc-950">{item.name}</span>
        : <Link className="min-w-0 break-words text-zinc-700 hover:text-emerald-700" href={href(item.id)} prefetch={false}>{item.name}</Link>}
    </span>)}
  </nav>;
}
