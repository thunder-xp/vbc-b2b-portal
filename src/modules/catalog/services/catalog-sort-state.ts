import type { CatalogSort } from "./catalog-sorting";
import type { MerchandisingLabelCode } from "../../merchandising/types";
import type { CatalogCollection } from "../types";
import type { CatalogQuickLinkCode } from "./catalog-quick-links";
import type { NewRollingPeriod } from "../../commerce-period";
import { isCustomerFacingCatalogAttributeKey } from "../attribute-semantics";

export type CatalogSortHiddenField = { name: string; value: string };

// 1C property references with single, normalized numeric values in the catalog.
const NUMERIC_FACETS: Record<string, { ru: string; ro: string }> = {
  "property_42aecb86-8fc1-11ec-ba8b-7239d3b7bd5c": { ru: "Разрешение, Мп", ro: "Rezoluție, MP" },
  "property_4da82782-90a0-11ec-ba8b-7239d3b7bd5c": { ru: "Фокусное расстояние, мм", ro: "Distanță focală, mm" },
  "property_199a9db8-90b3-11ec-ba8b-7239d3b7bd5c": { ru: "Дальность ИК, м", ro: "Distanță IR, m" },
  "property_3dfa658a-93ab-11ec-ba8b-7239d3b7bd5c": { ru: "Цифровые каналы", ro: "Canale digitale" },
  "property_dc4c1766-948b-11ec-ba8b-7239d3b7bd5c": { ru: "Порты", ro: "Porturi" },
};

export function catalogRangeLabel(key: string, locale: "ru" | "ro"): string | undefined {
  if (key === "price_min" || key === "price_max") return locale === "ro" ? "Prețul dvs., USD" : "Ваша цена, USD";
  return NUMERIC_FACETS[key.replace(/^(?:min|max)_/, "")]?.[locale];
}

const TECHNICAL_LABELS: Record<string, { ru: string; ro: string }> = {
  "property_c2344c2e-8fed-11ec-ba8b-7239d3b7bd5c": { ru: "Передача данных", ro: "Transmisie de date" },
  "property_8b99e620-93ac-11ec-ba8b-7239d3b7bd5c": { ru: "Передача питания", ro: "Alimentare" },
  "property_f3996324-948b-11ec-ba8b-7239d3b7bd5c": { ru: "Питание PoE", ro: "Alimentare PoE" },
};

export function catalogFacetLabel(key: string | undefined, fallback: string, locale: "ru" | "ro"): string {
  if (!key) return fallback;
  return catalogRangeLabel(key, locale) ?? TECHNICAL_LABELS[key]?.[locale] ?? fallback;
}

export function normalizeCatalogRangeFilter(key: string, value: string | undefined): string | undefined {
  if (!/^(?:price_(?:min|max)|(?:min|max)_property_[0-9a-f-]{36})$/.test(key) || !catalogRangeLabel(key, "ru")) return;
  const normalized = value?.trim().replace(",", ".");
  return normalized && /^\d{1,10}(?:\.\d{1,4})?$/.test(normalized) ? normalized : undefined;
}

export function parseCatalogAttributeFilters(params: Record<string, string | string[] | undefined> | undefined): Record<string, string[]> {
  const filters: Record<string, string[]> = {};
  for (const [name, input] of Object.entries(params ?? {})) {
    if (!name.startsWith("attr.")) continue;
    const key = name.slice(5);
    const range = normalizeCatalogRangeFilter(key, Array.isArray(input) ? input[0] : input);
    if (range) filters[key] = [range];
    if (!/^property_[0-9a-f-]{36}$/.test(key) || !isCustomerFacingCatalogAttributeKey(key)) continue;
    const raw = Array.isArray(input) ? input.join(",") : input ?? "";
    const values = [...new Set(raw.split(",").map((value) => value.trim()).filter((value) => value.length > 0 && value.length <= 160 && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value)))].slice(0, 20);
    if (values.length) filters[key] = values;
  }
  return filters;
}

export function buildCatalogSortHiddenFields(input: {
  categoryId?: string;
  categoryIds?: string[];
  categorySet?: CatalogQuickLinkCode;
  brandId?: string;
  collection?: CatalogCollection;
  explicitAll?: boolean;
  availability?: "all" | "in_stock" | "expected";
  merchandisingLabel?: MerchandisingLabelCode;
  period?: NewRollingPeriod;
  search?: string;
  attributeFilters: Record<string, string[]>;
}): CatalogSortHiddenField[] {
  const fields: CatalogSortHiddenField[] = [];
  addTextField(fields, "brand", input.brandId);
  addTextField(fields, "category", input.categoryId);
  addTextField(fields, "categories", normalizedCategoryIds(input.categoryIds));
  addTextField(fields, "categorySet", input.categorySet);
  addTextField(fields, "collection", input.collection);
  addTextField(fields, "search", input.search);
  addTextField(fields, "label", input.merchandisingLabel);
  if (input.merchandisingLabel === "TOP" || input.merchandisingLabel === "NEW" || input.merchandisingLabel === "HOT") {
    if (input.period && input.period !== 365) addTextField(fields, "period", String(input.period));
  }
  if (input.explicitAll) fields.push({ name: "view", value: "all" });
  if (input.availability === "in_stock" || input.availability === "expected") {
    fields.push({ name: "availability", value: input.availability });
  }
  for (const [key, values] of Object.entries(input.attributeFilters).sort(([a], [b]) => a.localeCompare(b))) {
    const range = normalizeCatalogRangeFilter(key, values[0]);
    if (range) fields.push({ name: `attr.${key}`, value: range });
    if (!/^property_[0-9a-f-]{36}$/.test(key) || !isCustomerFacingCatalogAttributeKey(key)) continue;
    const normalizedValues = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
    if (normalizedValues.length) fields.push({ name: `attr.${key}`, value: normalizedValues.join(",") });
  }
  return fields;
}

export function buildCatalogHref(input: {
  categoryId?: string;
  categoryIds?: string[];
  categorySet?: CatalogQuickLinkCode;
  brandId?: string;
  collection?: CatalogCollection;
  explicitAll?: boolean;
  search?: string;
  availability?: "all" | "in_stock" | "expected";
  merchandisingLabel?: MerchandisingLabelCode;
  period?: NewRollingPeriod;
  sort?: CatalogSort;
  attributeFilters?: Record<string, string[]>;
  page?: number;
}): string {
  const searchParams = new URLSearchParams();
  for (const field of buildCatalogSortHiddenFields({
    categoryId: input.categoryId,
    categoryIds: input.categoryIds,
    categorySet: input.categorySet,
    brandId: input.brandId,
    collection: input.collection,
    explicitAll: input.explicitAll,
    search: input.search,
    availability: input.availability,
    merchandisingLabel: input.merchandisingLabel,
    period: input.period,
    attributeFilters: input.attributeFilters ?? {},
  })) {
    searchParams.set(field.name, field.value);
  }
  if (input.sort && input.sort !== "default") searchParams.set("sort", input.sort);
  if (input.page && input.page > 1) searchParams.set("page", String(Math.floor(input.page)));

  const query = searchParams.toString();
  return query ? `/cabinet/catalog?${query}` : "/cabinet/catalog";
}

function normalizedCategoryIds(values: string[] | undefined): string | undefined {
  const normalized = [...new Set(values?.filter((value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) ?? [])].sort().slice(0, 24);
  return normalized.length ? normalized.join(",") : undefined;
}

function addTextField(fields: CatalogSortHiddenField[], name: string, value: string | undefined): void {
  const normalized = value?.trim();
  if (normalized) fields.push({ name, value: normalized });
}
