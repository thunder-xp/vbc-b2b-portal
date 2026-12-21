import "server-only";

import { readAnonymousRpc } from "@/src/lib/supabase/anonymous-catalog-rpc";
import { createPublicReadClient } from "@/src/lib/supabase/public";

import type {
  PublicRetailReadRepository,
  ListPublicRetailProductsInput,
} from "../public-retail.repository";
import {
  parsePublicRetailCategories,
  parsePublicRetailCalculatorProductResolutions,
  parsePublicRetailFacets,
  parsePublicRetailProduct,
  parsePublicRetailProductPage,
  parsePublicRetailProductSummaries,
  parsePublicRetailShowcase,
} from "../../validation";
import type { PublicRetailLocale } from "../../types";

export class PublicRetailRepositoryError extends Error {
  readonly operation: string | null;
  readonly rpcName: string | null;
  readonly sqlState: string | null;
  readonly constraint: string | null;
  readonly publicationId: string | null;
  readonly entityContext: Readonly<Record<string, string>> | null;
  readonly databaseMessage: string | null;
  readonly databaseDetails: string | null;
  readonly candidateFailureRecorded: boolean;

  constructor(context: {
    operation?: string;
    rpcName?: string;
    publicationId?: string | null;
    entityContext?: Readonly<Record<string, string>>;
    databaseError?: { code?: string | null; message?: string | null; details?: string | null } | null;
    sqlState?: string | null;
    candidateFailureRecorded?: boolean;
  } = {}) {
    super("Public Retail projection is temporarily unavailable.");
    this.name = "PublicRetailRepositoryError";
    this.operation = context.operation ?? null;
    this.rpcName = context.rpcName ?? null;
    this.sqlState = context.databaseError?.code ?? context.sqlState ?? null;
    this.constraint = extractConstraint(context.databaseError);
    this.publicationId = context.publicationId ?? null;
    this.entityContext = context.entityContext ?? null;
    this.databaseMessage = context.databaseError?.message ?? null;
    this.databaseDetails = context.databaseError?.details ?? null;
    this.candidateFailureRecorded = context.candidateFailureRecorded ?? false;
  }
}

function extractConstraint(error?: { message?: string | null; details?: string | null } | null): string | null {
  const match = `${error?.message ?? ""} ${error?.details ?? ""}`.match(/constraint ["']?([A-Za-z0-9_.-]+)["']?/i);
  return match?.[1] ?? null;
}

export class SupabasePublicRetailReadRepository implements PublicRetailReadRepository {
  constructor(private readonly revision?: string) {}

  listCategories(locale: PublicRetailLocale) {
    return readAnonymousRpc("categories", "list_public_retail_categories", { p_locale: locale }, parsePublicRetailCategories, this.revision);
  }

  listProducts(input: ListPublicRetailProductsInput) {
    const hot = input.mode === "hot";
    return readAnonymousRpc(
      input.search ? "search" : hot ? "hot" : "listing",
      hot ? "list_public_retail_hot_products_v3" : "list_public_retail_products_v6", {
        p_locale: input.locale,
        p_category_slug: input.categorySlug ?? null,
        p_search: input.search ?? null,
        p_availability: input.availability ?? null,
        p_facets: input.facets ?? {},
        ...(hot ? {} : { p_mode: input.mode ?? null }),
        p_limit: input.limit,
        p_offset: input.offset,
        p_period_days: input.period,
      }, parsePublicRetailProductPage, this.revision,
    );
  }

  async getShowcase(locale: PublicRetailLocale, rotationSeed: string, periods: { popular: import("@/src/modules/commerce-period").EffectiveRollingPeriod; new: import("@/src/modules/commerce-period").EffectiveRollingPeriod; hot: import("@/src/modules/commerce-period").EffectiveRollingPeriod }) {
    return readAnonymousRpc("showcase", "get_public_retail_showcase_v7", {
      p_locale: locale,
      p_popular_period_days: periods.popular,
      p_new_period_days: periods.new,
      p_hot_period_days: periods.hot,
      p_rotation_seed: rotationSeed,
    }, parsePublicRetailShowcase, this.revision);
  }

  async getProduct(slug: string, locale: PublicRetailLocale) {
    return readAnonymousRpc("product", "get_public_retail_product", {
      p_slug: slug,
      p_locale: locale,
    }, data => data === null ? null : parsePublicRetailProduct(data), this.revision);
  }

  async listRelatedProducts(slug: string, locale: PublicRetailLocale, limit: number) {
    return readAnonymousRpc("related", "list_public_retail_related_products", {
      p_slug: slug,
      p_locale: locale,
      p_limit: limit,
    }, parsePublicRetailProductSummaries, this.revision);
  }

  async listFacets(input: Pick<ListPublicRetailProductsInput, "availability" | "categorySlug" | "facets" | "locale" | "search">) {
    return readAnonymousRpc("facets", "list_public_retail_facets_v2", {
      p_category_slug: input.categorySlug ?? null,
      p_search: input.search ?? null,
      p_availability: input.availability ?? null,
      p_facets: input.facets ?? {},
      p_locale: input.locale,
      p_max_values: 30,
    }, parsePublicRetailFacets, this.revision);
  }

  async resolveCalculatorProducts(profileKeys: string[], locale: PublicRetailLocale) {
    const { data, error } = await createPublicReadClient().rpc("resolve_public_retail_calculator_products", {
      p_profile_keys: profileKeys,
      p_locale: locale,
    });
    if (error) throw new PublicRetailRepositoryError();
    return parsePublicRetailCalculatorProductResolutions(data);
  }
}
