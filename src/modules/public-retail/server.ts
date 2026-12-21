import "server-only";

import { unstable_cache } from "next/cache";
import { cache } from "react";
import { getPublicRevision } from "@/src/lib/supabase/anonymous-catalog-rpc";
import { publicReads } from "@/src/lib/performance/public-read-pool";
import { publicCatalogKey } from "./public-catalog-cache";

import { SupabasePublicRetailReadRepository } from "./repositories/supabase/public-retail.supabase-repository";
import { PublicCctvCalculatorService } from "./services/public-cctv-calculator.service";
import { getCctvObjectServicePricingService } from "@/src/modules/retail-marketplace/server";
import { PublicRetailService } from "./services/public-retail.service";
import { PublicPartnerDirectoryService } from "./services/public-partner-directory.service";
import type { PublicPartnerDirectoryQuery, PublicRetailLocale } from "./types";
import { SupabaseCctvCameraCandidateRepository } from "../cctv-calculation/cctv-camera-candidate.repository";
import { SupabaseCctvObjectConfigurationRepository } from "../cctv-calculation/cctv-object-configuration.repository";
import { SupabasePublicPartnerDirectoryRepository } from "./repositories/supabase/public-partner-directory.supabase-repository";
import type { PublicRetailListInput } from "./services/public-retail.service";
import type { EffectiveRollingPeriod } from "../commerce-period";

const PUBLIC_RETAIL_CACHE_SECONDS = 300;
const PUBLIC_RETAIL_CACHE_TAG = "public-retail-publication";
export const PUBLIC_PARTNER_DIRECTORY_CACHE_TAG = "public-partner-community";

const service = new PublicRetailService(new SupabasePublicRetailReadRepository());
const partnerDirectory = new PublicPartnerDirectoryService(new SupabasePublicPartnerDirectoryRepository());
const calculator = new PublicCctvCalculatorService(
  new SupabasePublicRetailReadRepository(),
  getCctvObjectServicePricingService(),
  new SupabaseCctvCameraCandidateRepository(),
);

export function getPublicRetailService(): PublicRetailService {
  return service;
}
export function getPublicPartnerDirectoryService(): PublicPartnerDirectoryService {
  return partnerDirectory;
}
export function getPublicCctvCalculatorService(): PublicCctvCalculatorService {
  return calculator;
}
export const getPublicCctvServiceOptions = cache(() => new SupabaseCctvObjectConfigurationRepository().listPublicOptions());

// Data Cache may return stale entries on failed background revalidation.
// Absolute ages here bound that behavior even during a prolonged outage.
function projection<Args extends unknown[], T>(
  name: string, load: (reader: PublicRetailService, ...args: Args) => Promise<T>, auxiliary = false,
) {
  // Keep the exact same revision in the persistent key and in-flight key,
  // even when Next runs a background refresh outside React's request cache.
  const fetchRevision = (revision: string, args: Args) =>
    load(new PublicRetailService(new SupabasePublicRetailReadRepository(revision)), ...args);
  const read = unstable_cache(async (revision: string, ...args: Args) => {
    publicReads.record("regenerations");
    const at = Date.now();
    const value = await fetchRevision(revision, args);
    if (value === null) throw new MissingProduct();
    return { at, value };
  }, ["public-retail-v4", name], {
    revalidate: auxiliary ? 240 : 270, tags: [PUBLIC_RETAIL_CACHE_TAG],
  });
  return async (...args: Args) => {
    publicReads.record("lookups");
    const revision = await getPublicRevision();
    const entry = await read(revision, ...args);
    const age = Date.now() - entry.at;
    if (age >= 0 && age < PUBLIC_RETAIL_CACHE_SECONDS * 1000) return entry.value;
    // A concurrent background refresh shares the same bounded repository read.
    publicReads.record("expired");
    return fetchRevision(revision, args);
  };
}

class MissingProduct extends Error {}
const cachedCategories = projection("categories", (reader, locale: PublicRetailLocale) => reader.listRetailCategories(locale), true);
const cachedProduct = projection("product", (reader, slug: string, locale: PublicRetailLocale) => reader.getRetailProduct(slug, locale));
const cachedRelatedProducts = projection("related", (reader, slug: string, locale: PublicRetailLocale) => reader.listRelatedProducts(slug, locale, 6));
const cachedProducts = projection("list", (reader, key: string) => reader.listRetailProducts(JSON.parse(key) as PublicRetailListInput));
const cachedFacets = projection("facets", (reader, key: string) => reader.listRetailFacets(JSON.parse(key) as PublicRetailListInput), true);
const cachedShowcase = projection("showcase",
  (reader, locale: PublicRetailLocale, rotationSeed: string, periods: { popular: EffectiveRollingPeriod; new: EffectiveRollingPeriod; hot: EffectiveRollingPeriod }) =>
    reader.getRetailShowcase(locale, rotationSeed, periods),
);
const cachedPartnerDirectory = unstable_cache(
  (input: string) => partnerDirectory.listPartners(JSON.parse(input) as PublicPartnerDirectoryQuery),
  ["public-partner-community-directory-v2"],
  { revalidate: PUBLIC_RETAIL_CACHE_SECONDS, tags: [PUBLIC_PARTNER_DIRECTORY_CACHE_TAG] },
);
const cachedPartnerProfile = unstable_cache(
  (slug: string) => partnerDirectory.getPartnerBySlug(slug),
  ["public-partner-community-profile-v2"],
  { revalidate: PUBLIC_RETAIL_CACHE_SECONDS, tags: [PUBLIC_PARTNER_DIRECTORY_CACHE_TAG] },
);

export const getPublicRetailCategories = cache((locale: PublicRetailLocale) => cachedCategories(locale));
export const getPublicRetailProduct = cache((slug: string, locale: PublicRetailLocale) => cachedProduct(slug, locale).catch(error => {
  if (error instanceof MissingProduct) return null;
  throw error;
}));
export const getPublicRetailRelatedProducts = cache((slug: string, locale: PublicRetailLocale) => cachedRelatedProducts(slug, locale));
// Do not persist unbounded search strings, custom attribute values or deep pages.
// These still have React request memoization and process-local singleflight.
// Filtered listings bypass the persistent cache but still belong to the
// same render as categories, metadata and facets. Suggestions stay live.
const renderReader = cache(async () =>
  new PublicRetailService(new SupabasePublicRetailReadRepository(await getPublicRevision())));
const readProducts = cache(async (key: string) => {
  const input = JSON.parse(key) as PublicRetailListInput;
  return input.search || input.facets || (input.page ?? 1) > 5 ? (await renderReader()).listRetailProducts(input) : cachedProducts(key);
});
const readFacets = cache(async (key: string) => {
  const input = JSON.parse(key) as PublicRetailListInput;
  return input.search || input.facets ? (await renderReader()).listRetailFacets(input) : cachedFacets(key);
});
export const getPublicRetailProducts = (input: PublicRetailListInput) => readProducts(publicCatalogKey(input, "products"));
export const getPublicRetailFacets = (input: PublicRetailListInput) => readFacets(publicCatalogKey(input, "facets"));
export const getPublicRetailCategoryFacets = (categorySlug: string, locale: PublicRetailLocale) =>
  getPublicRetailFacets({ categorySlug, locale });
export const getPublicRetailShowcase = cache((
  locale: PublicRetailLocale,
  rotationSeed: string,
  periods: { popular: EffectiveRollingPeriod; new: EffectiveRollingPeriod; hot: EffectiveRollingPeriod },
) => cachedShowcase(locale, rotationSeed, periods));
export const getPublicPartnerDirectory = cache((input: PublicPartnerDirectoryQuery = {}) => cachedPartnerDirectory(JSON.stringify({
  search: input.search?.trim().slice(0, 100) || undefined,
  locality: input.locality?.trim().slice(0, 120) || undefined,
  capability: input.capability,
})));
export const getPublicPartnerProfile = cache((slug: string) => cachedPartnerProfile(slug.trim().toLowerCase()));
