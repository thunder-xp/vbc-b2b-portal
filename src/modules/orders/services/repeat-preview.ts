import type { PurchaseCurrentDto } from "./purchase-current";
import type { LiveCommerceSelectionItem } from "../../catalog/services/live-commerce-selection";

// The review action exposes checkout amounts in this currency only.
export const REPEAT_QUOTE_CURRENCY = "MDL";

type UnitProof = { unit: string; pack: string };
export function exactRepeatQuantity(value: number, previous?: UnitProof, current?: UnitProof) {
  return previous?.unit && previous.pack && current?.unit === previous.unit && current.pack === previous.pack
    && Number.isSafeInteger(value) && value > 0 && value <= 9999 ? value : null;
}

export type RepeatCheck = {
  id: string;
  before: number;
  added: number;
  after: number;
  price: number | null;
  available: number | null;
  status: PurchaseCurrentDto["status"];
};

export function projectRepeatCheck(lines: { id: string; quantity: number }[],
  existing: { product_id: string; quantity: number }[], current: Map<string, PurchaseCurrentDto>,
  rights: { showPartnerPrice?: boolean; showStock: boolean; showExactQuantity?: boolean }): RepeatCheck[] {
  const counts = new Map(existing.map(row => [row.product_id, row.quantity]));
  if (counts.size !== existing.length) throw new Error("Ambiguous standard cart line");
  return lines.map(({ id, quantity }) => {
    const product = current.get(id);
    if (!product || product.productId !== id) throw new Error("Incomplete product read");
    const quote = product.commercialView?.partnerCheckoutPriceMdl;
    const before = counts.get(id) ?? 0;
    return {
      id, before, added: quantity, after: before + quantity,
      price: rights.showPartnerPrice && product.price && quote?.currencyCode === REPEAT_QUOTE_CURRENCY && quote.amount > 0
        ? quote.amount : null,
      available: rights.showStock && rights.showExactQuantity ? product.stock : null,
      status: product.status,
    };
  });
}

// Preview uses the same settlement quote as My Products. Never add native
// catalog amounts to a checkout amount, or present a partial total.
export function previewTotal(items: LiveCommerceSelectionItem[], prices: Map<string, number | null>) {
  if (!items.length) return null;
  let minor = 0;
  for (const item of items) {
    const price = prices.get(item.id);
    if (!price || !Number.isFinite(price) || price < 0) return null;
    minor += Math.round(price * item.quantity * 100);
  }
  return minor / 100;
}

export function matchCounts(ids: string[], rows: { product_id: string; quantity: number }[]) {
  const values = new Map(rows.map(row => [row.product_id, row.quantity]));
  return new Map(ids.map(id => [id, values.get(id) ?? 0]));
}
