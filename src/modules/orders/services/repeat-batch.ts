import { projectProductCommercialSnapshot } from "../../pricing-inventory/services/pricing-inventory.service";
import type { RepeatSnapshot } from "../repositories/supabase/repeat-batch.supabase-repository";

export type RepeatLine = { id: string; quantity: number };
export type BatchIntent = { key: string; proof: string | null };
export type RepeatOperation = BatchIntent & { cart: string; lines: RepeatLine[] };
export type BatchProblem = RepeatSnapshot["problem"];
export type BatchReview = {
  id: string; sku: string; before: number; added: number; after: number;
  price: number | null; available: number | null; problem: BatchProblem;
};
export type BatchResponse =
  | { state: "review"; rows: BatchReview[]; intent: BatchIntent | null }
  | { state: "applied"; version: number }
  | { state: "denied" | "changed" | "unknown" };

// The SQL snapshot is signed over source inputs. Use the same MDL converter as
// the partner catalog, including the retail (checkout) rate for USD.
export function reviewBatch(lines: RepeatLine[], rows: RepeatSnapshot[], showExact: boolean,
  intent: BatchIntent): BatchResponse {
  const byId = new Map(rows.map(row => [row.id, row]));
  if (rows.length !== lines.length || byId.size !== lines.length) throw new Error("Incomplete batch");
  const display = lines.map(({ id, quantity }) => {
    const row = byId.get(id);
    if (!row || row.added !== quantity) throw new Error("Wrong batch");
    const { before, added, sku, unit, stock, amount, currency, updated, rate, published } = row;
    const after = before + added;
    const quote = row.problem !== "price" && amount && currency && updated
      ? projectProductCommercialSnapshot({
        productId: id, canViewStock: false, stock: null, supplierArrival: null,
        partnerPrice: { priceAmount: amount, currency, currencyStatus: "resolved", updatedAt: updated },
        retailPrice: null, msrpPrice: null, partnerRate: null,
        retailRate: rate && published ? { rate, publishedAt: published } : null,
      }).partnerCheckoutPriceMdl : null;
    const price = quote?.currencyCode === "MDL" && Number.isFinite(quote.amount) && quote.amount > 0
      ? quote.amount : null;
    const problem: BatchProblem = row.problem ?? (!unit ? "unit" : after > 9999 ? "limit"
      : stock === null || stock < after ? "stock" : !price ? "price" : null);
    return { id, sku, before, added, after, price, available: showExact ? stock : null, problem };
  });
  return { state: "review", rows: display, intent: intent.proof && display.every(row => !row.problem) ? intent : null };
}
