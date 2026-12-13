import {
  createCompanyAccessService,
} from "../../access-control/actions/service-factory";
import {
  DefaultWorkspaceHomeService,
} from "../services";
import { SupabaseCommercialFreshnessReadModel } from "../repositories/supabase-commercial-freshness.repository";
import { SupabaseWorkspaceDashboardRepository } from "../repositories/supabase-workspace-dashboard.repository";
import { createPricingInventoryService } from "../../pricing-inventory/actions/service-factory";
import { SupabaseCommercialOpportunityRepository } from "../../commercial-opportunities";
import { DefaultCatalogService } from "../../catalog/services";
import { SupabasePartnerOrderHistoryRepository } from "../../orders/repositories/supabase/order-history.supabase-repository";
import { SupabaseCatalogRepository } from "../../catalog/repositories/supabase";
import { SupabasePartnerSupportRepository } from "../../partner-support";
import { createPartnerWorkspaceContextService } from "./workspace-context.factory";
import { PartnerSalesWorkspaceService, SupabaseEstimateSalesOpportunityRepository } from "../../partner-sales-workspace";
import { SupabaseFinanceRepository } from "../../finance/repositories";
import { SupabaseWarehouseArrivalRepository } from "../../warehouse-arrivals/repositories";
import { SupabaseCommercialCampaignRepository } from "../../commercial-campaigns";

export { createPartnerWorkspaceContextService } from "./workspace-context.factory";

export function createWorkspaceHomeService(): DefaultWorkspaceHomeService {
  const catalog = new SupabaseCatalogRepository();
  const catalogService = new DefaultCatalogService(
    catalog,
    createCompanyAccessService(),
  );
  return new DefaultWorkspaceHomeService(
    createPartnerWorkspaceContextService(),
    new SupabaseCommercialFreshnessReadModel(),
    new SupabaseWorkspaceDashboardRepository(),
    createPricingInventoryService(),
    undefined,
    new SupabaseCommercialOpportunityRepository(),
    new SupabaseCommercialCampaignRepository(),
    undefined,
    catalogService,
    undefined,
    new SupabasePartnerSupportRepository(),
    new PartnerSalesWorkspaceService(new SupabaseEstimateSalesOpportunityRepository()),
    new SupabaseFinanceRepository(),
    new SupabaseWarehouseArrivalRepository(),
    catalog,
    new SupabasePartnerOrderHistoryRepository(),
  );
}
