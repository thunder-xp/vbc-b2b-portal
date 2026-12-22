import { describe, expect, it } from "vitest";
import { setSelectionQuantity, validSelectionLines, type LiveCommerceSelectionItem } from "../../../catalog/services/live-commerce-selection";
import { selectionScope } from "../../../partner-cabinet/services/selection-scope";
import { exactRepeatQuantity, matchCounts, previewTotal, projectRepeatCheck } from "../repeat-preview";
import { emptyPurchaseCurrent } from "../purchase-current";

const product = (i: number) => ({
  id: "00000000-0000-4000-8000-" + String(i).padStart(12, "0"), name: "test", sku: String(i),
  slug: "test", partnerPrice: null, stock: null, imageUrl: null, quantity: 1,
});

describe("Smart Repeat", () => {
  it("only sets a proven historical quantity, never rounds", () => {
    const unit = { unit: "m", pack: "roll-20" };
    expect(exactRepeatQuantity(4)).toBeNull();
    expect(exactRepeatQuantity(4.5, unit, unit)).toBeNull();
    expect(exactRepeatQuantity(4, unit, { ...unit, pack: "roll-10" })).toBeNull();
    expect(exactRepeatQuantity(4, unit, { ...unit, unit: "pcs" })).toBeNull();
    expect(exactRepeatQuantity(4, unit, unit)).toBe(4);
  });

  it("sets instead of appending and removes at zero", () => {
    const p = product(1);
    const first = setSelectionQuantity([p], p, 4);
    expect(setSelectionQuantity(first, p, 4)).toEqual([{ ...p, quantity: 4 }]);
    expect(setSelectionQuantity(first, p, 0)).toEqual([]);
    expect(setSelectionQuantity(first, p, 9999)[0].quantity).toBe(9999);
    for (const n of [10000, 1.5, -1, Infinity]) expect(setSelectionQuantity(first, p, n)).toBe(first);
  });

  it("rejects malformed, duplicate or unbounded lines before reading", () => {
    const full = Array.from({ length: 50 }, (_, i) => product(i));
    expect(validSelectionLines(full)).toBe(true);
    expect(setSelectionQuantity(full, product(51), 1)).toBe(full);
    for (const value of [[], null, [null], [product(1), product(1)], [...full, product(51)],
      ...[0, 10000, NaN, 1.5].map(quantity => [{ ...product(1), quantity }])]) {
      expect(validSelectionLines(value)).toBe(false);
    }
  });

  it("excludes the original cart from the requested value, fails closed for incomplete quotes", () => {
    const pick: LiveCommerceSelectionItem[] = [{ ...product(1), quantity: 4 }, product(2), product(3)];
    const quotes = new Map(pick.map((item, i) => [item.id, [39.5, 99.33, 32][i]]));
    expect(previewTotal(pick, quotes)).toBe(289.33);
    quotes.delete(product(2).id);
    expect(previewTotal(pick, quotes)).toBeNull();
  });

  it("separates unknown counts and checked quantities, including restricted prices", () => {
    const { id } = product(1);
    const lines = [{ id, quantity: 4 }];
    const state = { ...emptyPurchaseCurrent(), productId: id, price: "100 MDL", stock: 8,
      commercialView: { productId: id, isDemoData: false, partnerPrice: null, retailPrice: null,
        stock: null, partnerCheckoutPriceMdl: { amount: 100, currencyCode: "MDL", formattedAmount: "100 MDL" } } };
    const products = new Map([[id, state]]);
    const hidden = { showPartnerPrice: false, showStock: false };
    const cart = [{ product_id: id, quantity: 1 }];
    expect(matchCounts([id], []).get(product(2).id)).toBeUndefined();
    expect(projectRepeatCheck(lines, cart, products, hidden)[0]).toMatchObject({ before: 1, added: 4, after: 5, price: null, available: null });
    expect(projectRepeatCheck(lines, [], products, { ...hidden, showPartnerPrice: true })[0]).toMatchObject({ before: 0, after: 4, price: 100 });
    expect(() => projectRepeatCheck(lines, cart, new Map(), hidden)).toThrow();
    expect(() => projectRepeatCheck(lines, [...cart, ...cart], products, hidden)).toThrow();
  });

  it("partitions per membership, principal, permissions and pricing context", () => {
    const initial = { userId: "a", companyId: "x", membershipId: "m", accessState: "active", capabilities: {} } as Parameters<typeof selectionScope>[0];
    const other = [{ userId: "b" }, { companyId: "y" }, { membershipId: "n" }, { external1cPriceTypeId: "z" }, { membershipRoleCode: "user" }];
    for (const values of other) expect(selectionScope({ ...initial, ...values })).not.toBe(selectionScope(initial));
    expect(selectionScope({ ...initial, companyId: null })).toBeUndefined();
  });
});
