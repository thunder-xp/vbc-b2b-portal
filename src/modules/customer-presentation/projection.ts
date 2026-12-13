import type { ProductCommercialViewDto } from "../pricing-inventory/services/pricing-inventory.service";
import type { CatalogProductCardDto, CatalogProductListResult } from "../catalog/services/catalog.service";
import type { PresentationSession } from "./session";
import type { CustomerMode } from "./modes";
import { customerPrice } from "./price";

export type CustomerAccess = Pick<PresentationSession, "locale" | "prices" | "stock"> & { mode: CustomerMode; retailMdlPerUsd?: number | null };
type Card = Pick<CatalogProductCardDto, "id" | "name" | "sku" | "imageUrl" | "slug"> &
  Partial<Pick<CatalogProductCardDto, "brand" | "category" | "shortDescription" | "keyCharacteristics">>;

// Do not serialize the source card or commercial DTO, including conversion evidence.
export function customerProduct(
  product: Card,
  commercial: ProductCommercialViewDto | null | undefined,
  access: CustomerAccess,
) {
  const { id, name, sku, imageUrl, slug, category } = product;
  return {
    id,
    name,
    sku,
    imageUrl,
    slug,
    brand: product.brand?.name ?? null,
    category: category ? { id: category.id, name: category.name } : null,
    description: product.shortDescription ?? null,
    specs: (product.keyCharacteristics ?? []).map(({ label, value }) => ({ label, value })),
    price: access.prices ? customerPrice(commercial, access.mode, access.locale, access.retailMdlPerUsd) : null,
    status: access.stock ? (commercial?.stock?.status ?? null) : null,
  };
}
export type CustomerProduct = ReturnType<typeof customerProduct>;
export function customerProducts(
  page: Pick<CatalogProductListResult, "products" | "commercialViews">,
  access: CustomerAccess,
) {
  const byId = new Map(page.commercialViews?.map((view) => [view.productId, view]));
  return page.products.map((product) => customerProduct(product, byId.get(product.id), access));
}
