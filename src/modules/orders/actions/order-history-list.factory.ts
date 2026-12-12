import {
  createCompanyAccessService,
  createPermissionService,
} from "../../access-control/actions/service-factory";
import { SupabasePartnerOrderHistoryRepository } from "../repositories/supabase/order-history.supabase-repository";
import { SupabasePartnerOrderRepository } from "../repositories/supabase/order.supabase-repository";
import { DefaultPartnerOrderHistoryService } from "../services/order-history.service";
import { createPricingInventoryService } from "../../pricing-inventory/actions/service-factory";
import { SupabasePurchaseCatalogRepository } from "../repositories/supabase/purchase-catalog.supabase-repository";
import { PurchaseCurrentService } from "../services/purchase-current";

export function createPartnerOrderHistoryListService(): DefaultPartnerOrderHistoryService {
  return new DefaultPartnerOrderHistoryService(
    new SupabasePartnerOrderHistoryRepository(),
    new SupabasePartnerOrderRepository(),
    createCompanyAccessService(),
    createPermissionService(),
    undefined,
    undefined,
    undefined,
    new PurchaseCurrentService(new SupabasePurchaseCatalogRepository(), createPricingInventoryService()),
  );
}
