import { isStale } from "../../integration/freshness";
import { classifyCommercialProductState, type PricingInventoryService, type ProductCommercialViewDto } from "../../pricing-inventory/services";
import type { PurchaseAnalog, PurchaseCatalogRepository, PurchaseCatalogRow } from "../repositories/purchase-catalog.repository";

export type PurchaseCurrentDto = {
  productId: string | null;
  model: string | null;
  name: string | null;
  sku: string | null;
  slug: string | null;
  imageUrl: string | null;
  price: string | null;
  stock: number | null;
  status: "available" | "missing_price" | "temporarily_unavailable" | "inactive" | "requires_review";
  canRepeat: boolean;
  canWatch: boolean;
  watching?: boolean;
  analogs: PurchaseAnalog[];
  commercialView?: ProductCommercialViewDto | null;
};

export function emptyPurchaseCurrent(): PurchaseCurrentDto {
  return {
    productId: null, model: null, name: null, sku: null, slug: null, imageUrl: null,
    price: null, stock: null, status: "inactive", canRepeat: false, canWatch: false, analogs: [],
  };
}

export function classifyPurchaseCurrent(input: {
  productExists: boolean;
  productActive: boolean;
  productVisible: boolean;
  validIdentity: boolean;
  canViewPartnerPrice: boolean;
  commercial?: ProductCommercialViewDto;
}): Pick<PurchaseCurrentDto, "price" | "stock" | "status" | "canRepeat"> {
  const { commercial } = input;
  const visible = input.productExists && input.productActive && input.productVisible;
  if (!visible || !input.validIdentity || commercial?.isDemoData) {
    return { price: null, stock: null, status: visible ? "requires_review" : "inactive", canRepeat: false };
  }
  const state = classifyCommercialProductState(input);
  const stock = commercial?.stock?.exactAvailableQuantity ?? null;
  const checkout = commercial?.partnerCheckoutPriceMdl;
  const stale = commercial?.partnerPrice && isStale(commercial.partnerPrice.lastUpdatedAt, "price");
  const price = input.canViewPartnerPrice && commercial?.partnerPrice && !stale
    && checkout?.currencyCode === "MDL" && Number.isFinite(checkout.amount) && checkout.amount > 0
    ? checkout.formattedAmount : null;
  // Cart accepts demand for visible products. A shortage or a missing quote
  // still requires explicit review and does not establish checkout eligibility.
  const status = stock !== null && stock <= 0 ? "temporarily_unavailable"
    : !commercial || stale ? "requires_review"
    : input.canViewPartnerPrice && !price ? "missing_price"
    : stock === null ? "requires_review"
    : state === "missing_price" && !input.canViewPartnerPrice ? "available"
    : state === "price_changed" ? "requires_review" : state;
  return { price, stock, status, canRepeat: true };
}

const BATCH_SIZE = 100;

export class PurchaseCurrentService {
  constructor(
    private readonly catalog: PurchaseCatalogRepository,
    private readonly pricing: Pick<PricingInventoryService, "getProductCommercialViews">,
  ) {}

  async getForProducts(userId: string, companyId: string, productIds: string[], lineIds: string[] = [], includeCommercialView = true) {
    const ids = [...new Set(productIds.filter(Boolean))];
    const lines = [...new Set(lineIds.filter(Boolean))];
    const result = new Map<string, PurchaseCurrentDto>();
    const catalog: PurchaseCatalogRow[] = [];
    const views = new Map<string, ProductCommercialViewDto>();
    for (let offset = 0; offset < Math.max(ids.length, lines.length); offset += BATCH_SIZE) {
      const products = ids.slice(offset, offset + BATCH_SIZE);
      const history = lines.slice(offset, offset + BATCH_SIZE);
      const [rows, commercial] = await Promise.all([
        this.catalog.list(companyId, products, history),
        products.length ? this.pricing.getProductCommercialViews(userId, products) : [],
      ]);
      catalog.push(...rows);
      for (const view of commercial) views.set(view.productId, view);
    }
    for (const row of catalog) {
      const key = row.line_id ?? row.product_id;
      if (!key) continue;
      const view = row.product_id ? views.get(row.product_id) : undefined;
      // The current company and the pricing service must both grant visibility.
      const commercial: ProductCommercialViewDto | undefined = view ? {
        productId: view.productId,
        partnerPrice: row.can_view_partner_price ? view.partnerPrice : null,
        partnerPriceMdl: row.can_view_partner_price ? view.partnerPriceMdl : null,
        partnerCheckoutPriceMdl: row.can_view_partner_price ? view.partnerCheckoutPriceMdl : null,
        retailPrice: row.can_view_retail_price ? view.retailPrice : null,
        msrpPriceUsd: row.can_view_retail_price ? view.msrpPriceUsd : null,
        stock: row.can_view_stock ? view.stock : null,
        isDemoData: view.isDemoData,
      } : undefined;
      const state = classifyPurchaseCurrent({
        productExists: Boolean(row.product_id),
        productActive: Boolean(row.product_id),
        productVisible: Boolean(row.product_id),
        validIdentity: row.valid_identity,
        canViewPartnerPrice: row.can_view_partner_price,
        commercial,
      });
      const limited = state.status !== "available";
      const current: PurchaseCurrentDto = {
        ...state,
        productId: row.product_id,
        name: row.name,
        // Search 2.0 uses the 1C product name as the model identifier.
        model: row.name,
        sku: row.sku,
        slug: row.slug,
        imageUrl: row.image_url,
        canRepeat: state.canRepeat && row.can_repeat && Boolean(row.line_id),
        canWatch: row.can_watch && Boolean(row.product_id) && state.stock !== null && state.stock <= 0,
        watching: row.watching,
        analogs: limited ? row.analogs : [],
      };
      if (includeCommercialView && commercial && !commercial.isDemoData && row.valid_identity) {
        current.commercialView = state.price ? commercial : {
          ...commercial, partnerPrice: null, partnerPriceMdl: null, partnerCheckoutPriceMdl: null,
        };
      }
      result.set(key, current);
    }
    return result;
  }
}
