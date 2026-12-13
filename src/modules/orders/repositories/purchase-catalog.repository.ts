import type { ProductRelationCard } from "../../product-relations/types";

export type PurchaseAnalog = Pick<ProductRelationCard, "id" | "name" | "sku" | "slug">;

export type PurchaseCatalogRow = {
  line_id: string | null;
  product_id: string | null;
  name: string | null;
  sku: string | null;
  slug: string | null;
  image_url: string | null;
  valid_identity: boolean;
  can_repeat: boolean;
  can_view_partner_price: boolean;
  can_view_retail_price: boolean;
  can_view_stock: boolean;
  can_watch: boolean;
  watching: boolean;
  analogs: PurchaseAnalog[];
};

export interface PurchaseCatalogRepository {
  list(companyId: string, productIds: string[], lineIds: string[]): Promise<PurchaseCatalogRow[]>;
}
