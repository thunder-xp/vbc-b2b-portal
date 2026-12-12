import "server-only";

import { z } from "zod";

import { createClient } from "@/src/lib/supabase/server";
import { OrderHistoryRepositoryError } from "../order-history.repository";
import type { PurchaseCatalogRepository } from "../purchase-catalog.repository";

const catalogRows = z.array(z.object({
  line_id: z.string().nullable(),
  product_id: z.string().nullable(),
  name: z.string().nullable(),
  sku: z.string().nullable(),
  slug: z.string().nullable(),
  image_url: z.string().nullable(),
  valid_identity: z.boolean(),
  can_repeat: z.boolean(),
  can_view_partner_price: z.boolean(),
  can_view_retail_price: z.boolean(),
  can_view_stock: z.boolean(),
  can_watch: z.boolean(),
  watching: z.boolean(),
  analogs: z.array(z.object({
    id: z.string(),
    name: z.string(),
    sku: z.string(),
    slug: z.string(),
  })).max(5),
})).max(100);

export class SupabasePurchaseCatalogRepository implements PurchaseCatalogRepository {
  async list(companyId: string, productIds: string[], lineIds: string[]) {
    const { data, error } = await (await createClient()).rpc("get_partner_purchase_catalog_v1", {
      p_company_id: companyId,
      p_product_ids: productIds,
      p_line_ids: lineIds,
    });
    const result = catalogRows.safeParse(data);
    if (error || !result.success) throw new OrderHistoryRepositoryError();
    return result.data;
  }
}
