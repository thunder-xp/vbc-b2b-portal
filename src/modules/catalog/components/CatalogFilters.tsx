import { Check } from "lucide-react";
import { CatalogRangeFields } from "./CatalogRangeFields";
import { catalogRangeLabel } from "../services/catalog-sort-state";
import type { CatalogBrandDto, CatalogFacetDto } from "../services";
import type { MerchandisingLabelCode } from "../../merchandising/types";
import { CatalogFilterLink } from "./CatalogFilterLink";
import { CatalogFilterShell } from "./CatalogFilterShell";
import { catalogFilterOptionClassName, CatalogFilterGroup, CatalogFilterPanel } from "./CatalogFilterPanel";
import { catalogFacetQueryFields } from "../services/catalog-facet-state";
import { CatalogTechnicalFacetGroups } from "./CatalogTechnicalFacetGroups";
import type { CatalogCollection } from "../types";
import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";
import type { CatalogQuickLinkCode } from "../services";
import type { NewRollingPeriod } from "../../commerce-period";

export type CatalogAvailability = "all" | "in_stock" | "expected";
type Props = {
  brands?: Pick<CatalogBrandDto, "id" | "name">[];
  totalCount?: number;
  recognizedCount?: number;
  showPriceRange?: boolean;
  showAvailability?: boolean;
  availability?: CatalogAvailability; facets?: CatalogFacetDto[]; attributeFilters?: Record<string, string[]>; brandId?: string; categoryId?: string; categoryIds?: string[]; categorySet?: CatalogQuickLinkCode; collection?: CatalogCollection; explicitAll?: boolean; locale?: PartnerLocale; merchandisingLabel?: MerchandisingLabelCode; period?: NewRollingPeriod; search?: string; sort?: string };
export function CatalogFilters(props: Props) {
  const locale = props.locale ?? "ru";
  const copy = getCatalogCopy(locale);
  const attributeFilters = props.attributeFilters ?? {};
  const availability = props.availability ?? "all";
  const selectedCount = Object.values(attributeFilters).reduce((sum, values) => sum + values.length, (availability === "all" ? 0 : 1) + (props.collection || props.merchandisingLabel ? 1 : 0) + (props.brandId ? 1 : 0) + (props.categoryId || props.categoryIds?.length || props.categorySet ? 1 : 0));
  const totalSelected = selectedCount + (props.recognizedCount ?? 0);
  const content = <CatalogFilterPanel clearAction={<CatalogFilterLink className="text-[11px] font-medium leading-[1.35] text-emerald-700" href={selectedCount ? catalogHref(clearParams(props)) : "/cabinet/catalog?view=all"}>{copy.clearAll}</CatalogFilterLink>} compact selectedCount={totalSelected} selectedLabel={copy.selected} title={copy.filters}>
    {props.showAvailability !== false && <CatalogFilterGroup compact title={copy.availability}>
      {([
        ["in_stock", copy.inStock],
        ["expected", copy.expected],
        ["all", copy.all],
      ] as const).map(([value, label]) => <CatalogFilterLink className={`${catalogFilterOptionClassName(availability === value, true)} justify-between`} href={catalogHref({ ...persistentParams(props), availability: value === "all" ? undefined : value, ...attributeParams(attributeFilters) })} key={value}><span>{label}</span>{availability === value && <Check aria-label={copy.selected} className="size-4 shrink-0 self-center text-emerald-700" />}</CatalogFilterLink>)}
    </CatalogFilterGroup>}
    {props.brands?.length ? <CatalogFilterGroup compact title={locale === "ro" ? "Marcă" : "Бренд"}>
      {props.brands.map((brand) => <CatalogFilterLink
        className={`${catalogFilterOptionClassName(brand.id === props.brandId, true)} justify-between`}
        href={catalogHref({ ...baseParams(props), brand: brand.id === props.brandId ? undefined : brand.id, ...attributeParams(attributeFilters) })}
        key={brand.id}
      >
        <span>{brand.name}</span>
        {brand.id === props.brandId && <Check aria-label={copy.selected} className="size-4 shrink-0 text-emerald-700" />}
      </CatalogFilterLink>)}
    </CatalogFilterGroup> : null}
    {props.showPriceRange && <CatalogFilterGroup compact title={catalogRangeLabel("price_min", locale)!}>
      <CatalogRangeFields href={catalogHref({ ...baseParams(props), ...attributeParams(attributeFilters) })} locale={locale} />
    </CatalogFilterGroup>}
    <CatalogFilterGroup compact title={copy.selections}>
      {([
        ["TOP", copy.popular],
        ["NEW", copy.newItems],
        ["HOT", copy.hotPrice],
      ] as const).map(([value, label]) => <CatalogFilterLink className={`${catalogFilterOptionClassName(props.merchandisingLabel === value, true)} justify-between`} href={catalogHref({ ...selectionBaseParams(props), label: props.merchandisingLabel === value ? undefined : value, ...attributeParams(attributeFilters) })} key={value}><span>{label}</span>{props.merchandisingLabel === value && <Check aria-label={copy.selected} className="size-4 shrink-0 self-center text-emerald-700" />}</CatalogFilterLink>)}
      <CatalogFilterLink className={`${catalogFilterOptionClassName(props.collection === "replenishment", true)} justify-between`} href={catalogHref({ ...selectionBaseParams(props), collection: props.collection ? undefined : "replenishment", ...attributeParams(attributeFilters) })}><span>{copy.replenishment}</span>{props.collection === "replenishment" && <Check aria-label={copy.selected} className="size-4 shrink-0 self-center text-emerald-700" />}</CatalogFilterLink>
    </CatalogFilterGroup>
    <CatalogTechnicalFacetGroups rangeLocale={locale} facets={props.facets ?? []} hrefForSelection={(selection) => catalogHref({ ...baseParams(props), ...catalogFacetQueryFields(selection) })} selection={attributeFilters} />
  </CatalogFilterPanel>;
  return <CatalogFilterShell
    closeLabel={props.locale === "ro" ? "Închide filtrele" : "Закрыть фильтры"}
    panelLabel={props.locale === "ro" ? "Filtre catalog" : "Фильтры каталога"}
    resultsLabel={`${locale === "ro" ? "Vezi rezultatele" : "Показать результаты"}${props.totalCount == null ? "" : ` (${props.totalCount})`}`}
    selectedCount={totalSelected}
    triggerLabel={copy.filters}
  >{content}</CatalogFilterShell>;
}
function persistentParams(props: Props) { return { brand: props.brandId, category: props.categoryId, categories: categoryParam(props.categoryIds), categorySet: props.categorySet, collection: props.collection, label: props.merchandisingLabel, period: (props.merchandisingLabel === "TOP" || props.merchandisingLabel === "NEW" || props.merchandisingLabel === "HOT") && props.period && props.period !== 365 ? String(props.period) : undefined, search: props.search, sort: props.sort && props.sort !== "default" ? props.sort : undefined, view: props.explicitAll ? "all" : undefined }; }
function baseParams(props: Props) { return { ...persistentParams(props), availability: props.availability && props.availability !== "all" ? props.availability : undefined }; }
function selectionBaseParams(props: Props) { return { brand: props.brandId, category: props.categoryId, categories: categoryParam(props.categoryIds), categorySet: props.categorySet, search: props.search, sort: props.sort && props.sort !== "default" ? props.sort : undefined, view: props.explicitAll ? "all" : undefined, availability: props.availability && props.availability !== "all" ? props.availability : undefined }; }
function clearParams(props: Props) { return { search: props.search, sort: props.sort && props.sort !== "default" ? props.sort : undefined, view: props.explicitAll ? "all" : undefined }; }
function categoryParam(values: string[] | undefined): string | undefined { return values?.length ? values.join(",") : undefined; }
const attributeParams = catalogFacetQueryFields;
export function catalogHref(values: Record<string, string | undefined>) { const params = new URLSearchParams(); Object.entries(values).forEach(([key, value]) => { if (value) params.set(key, value); }); const query = params.toString(); return query ? `/cabinet/catalog?${query}` : "/cabinet/catalog"; }
