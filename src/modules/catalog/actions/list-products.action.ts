"use server";

import {
  type ActionResult,
  failureFromError,
  success,
} from "../../access-control/actions/action-result";
import {
  createCompanyAccessService,
  createUserProfileService,
  getAuthenticatedUserId,
} from "../../access-control/actions/service-factory";
import { hasAccessReadScope } from "../../access-control/services/access-read-scope";
import { SupabaseCatalogRepository } from "../repositories/supabase";
import { createPricingInventoryService } from "../../pricing-inventory/actions/service-factory";
import type {
  CatalogProductListInput,
  CatalogProductListResult,
} from "../services";
import { DefaultCatalogService } from "../services";
import {
  normalizeCatalogAvailability,
  normalizeCatalogCategoryIds,
  normalizeCatalogCollection,
  normalizeCatalogFilters,
  normalizeMerchandisingLabel,
  normalizeCatalogOptionalText,
} from "./catalog-action-input";
import { resolveRollingPeriod } from "../../commerce-period";
import { measurePerformanceStage } from "@/src/lib/performance/request-diagnostics";

export async function listCatalogProductsAction(
  input: CatalogProductListInput,
): Promise<ActionResult<CatalogProductListResult>> {
  try {
    const userId = await getAuthenticatedUserId();
    const availability = normalizeCatalogAvailability(input.availability);
    const pricingInventoryService = createPricingInventoryService();
    const merchandisingLabel = normalizeMerchandisingLabel(input.merchandisingLabel);
    const page = measurePerformanceStage("catalog", "page_aggregate", () => createCatalogService(pricingInventoryService).listProducts(userId, {
      categoryId: normalizeCatalogOptionalText(input.categoryId),
      categoryIds: normalizeCatalogCategoryIds(input.categoryIds),
      brandId: normalizeCatalogOptionalText(input.brandId),
      search: normalizeCatalogOptionalText(input.search),
      page: input.page,
      pageSize: input.pageSize,
      sort: input.sort,
      attributeFilters: normalizeCatalogFilters(input.attributeFilters),
      availability,
      collection: normalizeCatalogCollection(input.collection),
      merchandisingLabel,
      period: resolveRollingPeriod(input.period),
    }));

    // In a scoped handler, overlap the caller's profile with their membership
    // read. ensureActiveUser still validates that same promise before any RPC
    // for products. Outside the scope this would issue a second profile read.
    const [products] = await Promise.all([
      page,
      hasAccessReadScope() ? createUserProfileService().getCurrentProfile(userId) : undefined,
    ]);
    return success("Catalog products loaded.", products);
  } catch (error) {
    return failureFromError(error);
  }
}

function createCatalogService(
  pricingInventoryService: ReturnType<typeof createPricingInventoryService>,
): DefaultCatalogService {
  return new DefaultCatalogService(
    new SupabaseCatalogRepository(),
    createCompanyAccessService(),
    pricingInventoryService,
  );
}
