import "server-only";
import { z } from "zod";
import { buildCatalogComparisonMatrix } from "../catalog/services/catalog-comparison";
import { customerProducts, type CustomerAccess } from "./projection";
import Decimal from "decimal.js";
import { createCompanyAccessService } from "../access-control/actions/service-factory";
import { createPricingInventoryService } from "../pricing-inventory/actions/service-factory";
import { SupabaseCatalogRepository } from "../catalog/repositories/supabase";
import { DefaultCatalogService } from "../catalog/services/catalog.service";
import { createEstimateService } from "../estimates/actions/service-factory";
import type { PresentationSession } from "./session";
import { customerAmount, displayMoney } from "./price";

function productServices() {
  const pricing = createPricingInventoryService();
  const catalog = new DefaultCatalogService(
    new SupabaseCatalogRepository(),
    createCompanyAccessService(),
    pricing,
  );
  return { pricing, catalog };
}

// Imported catalog ids are PostgreSQL UUIDs and need not use RFC version bits.
// Use the same permission-scoped comparison service without campaign enrichment.
export async function compareSelection(userId: string, ids: string[], access: CustomerAccess) {
  const parsed = z
    .array(z.guid())
    .min(1)
    .max(4)
    .safeParse([...new Set(ids)]);
  if (!parsed.success) return null;
  const { pricing, catalog } = productServices();
  const products = await catalog.getComparisonProductsByIds(userId, parsed.data);
  if (!products.length) return null;
  const commercialViews = await pricing.getProductCommercialViews(
    userId,
    products.map((p) => p.id),
  );
  return {
    items: customerProducts({ products, commercialViews }, access),
    matrix: buildCatalogComparisonMatrix(products),
  };
}

export type Selection = { productId: string; quantity: number };
export async function prepareQuote(session: PresentationSession, selections: Selection[]) {
  const {
    mode,
    context: { userId },
    locale,
  } = session;
  if (!mode || !session.catalog || !session.prices || !session.proposals) return null;
  const ids = selections.map((s) => s.productId);
  const { pricing, catalog } = productServices();
  const [products, views] = await Promise.all([
    catalog.getProductsByIds(userId, ids),
    pricing.getProductCommercialViews(userId, ids),
  ]);
  const prices = new Map(views.map((v) => [v.productId, customerAmount(v.retailPrice, mode)]));
  const byId = new Map(products.map((p) => [p.id, p]));
  let total = new Decimal(0);
  const lines = selections.map(({ productId, quantity }) => {
    const product = byId.get(productId);
    const unit = prices.get(productId);
    if (!product || unit == null) return null;
    const subtotal = new Decimal(unit).mul(quantity);
    total = total.plus(subtotal);
    return {
      productId,
      name: product.name,
      sku: product.sku,
      quantity,
      unit,
      price: displayMoney(unit, locale),
      sum: displayMoney(subtotal.toNumber(), locale),
    };
  });
  return { lines, total: lines.every(Boolean) ? displayMoney(total.toNumber(), locale) : null };
}

export async function saveQuote(
  session: PresentationSession,
  selections: (Selection & { unit: number })[],
  name: string,
  requestKey: string,
) {
  if (!session.mode || !session.prices || !session.proposals || !session.catalog) throw new Error("Unavailable");
  return createEstimateService().createDraftWithProducts(
    session.context.userId,
    {
      selections,
      name,
      validityDays: 14,
      currencyCode: "MDL",
      requestKey,
      lineRequestKey: requestKey,
    },
    { mode: session.mode, expected: new Map(selections.map((s) => [s.productId, s.unit])) },
  );
}
