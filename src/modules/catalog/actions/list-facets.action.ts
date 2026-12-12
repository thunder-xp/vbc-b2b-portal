"use server";

import {
  type ActionResult,
  failureFromError,
  success,
} from "../../access-control/actions/action-result";
import {
  createCompanyAccessService,
  getAuthenticatedUserId,
} from "../../access-control/actions/service-factory";
import { SupabaseCatalogRepository } from "../repositories/supabase";
import type { CatalogFacetDto, CatalogFacetListInput } from "../services";
import { DefaultCatalogService } from "../services";
import {
  normalizeCatalogAvailability,
  normalizeCatalogCategoryIds,
  normalizeCatalogCollection,
  normalizeCatalogFilters,
  normalizeMerchandisingLabel,
  normalizeCatalogOptionalText,
} from "./catalog-action-input";
import { measurePerformanceStage } from "@/src/lib/performance/request-diagnostics";
import { resolveRollingPeriod } from "../../commerce-period";
import { createPricingInventoryService } from "../../pricing-inventory/actions/service-factory";

export async function listCatalogFacetsAction(
  input: CatalogFacetListInput,
): Promise<ActionResult<CatalogFacetDto[]>> {
  try {
    const userId = await getAuthenticatedUserId();
    const merchandisingLabel = normalizeMerchandisingLabel(input.merchandisingLabel);
    const facets = await measurePerformanceStage("catalog", "facets", () => new DefaultCatalogService(
      new SupabaseCatalogRepository(),
      createCompanyAccessService(),
      createPricingInventoryService(),
    ).listFacets(userId, {
      categoryId: normalizeCatalogOptionalText(input.categoryId),
      categoryIds: normalizeCatalogCategoryIds(input.categoryIds),
      brandId: normalizeCatalogOptionalText(input.brandId),
      search: normalizeCatalogOptionalText(input.search),
      availability: normalizeCatalogAvailability(input.availability),
      collection: normalizeCatalogCollection(input.collection),
      merchandisingLabel,
      period: resolveRollingPeriod(input.period),
      attributeFilters: normalizeCatalogFilters(input.attributeFilters),
    }));
    return success("Catalog facets loaded.", facets);
  } catch (error) {
    return failureFromError(error);
  }
}
