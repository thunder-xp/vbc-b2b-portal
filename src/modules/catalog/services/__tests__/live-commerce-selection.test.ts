import { describe, expect, it } from "vitest";

import { mergeLiveCommerceSelection, mergeLiveCommerceSelectionBatch, normalizeStoredLiveCommerceSelection, selectionAddition, type LiveCommerceSelectionProduct } from "../live-commerce-selection";

const product: LiveCommerceSelectionProduct = {
  id: "11111111-1111-4111-8111-111111111111",
  sku: "400540",
  name: "DH-C4K-P",
  slug: "dh-c4k-p",
  imageUrl: null,
  partnerPrice: { amount: 52.9, currencyCode: "USD", formattedAmount: "$52.90", lastUpdatedAt: "2026-09-05T00:00:00Z" },
  stock: { status: "in_stock", label: "Available", exactAvailableQuantity: 487, lastUpdatedAt: "2026-09-05T00:00:00Z" },
};

describe("live commerce working selection", () => {
  it("merges duplicate products and caps the resulting quantity", () => {
    const once = mergeLiveCommerceSelection([], { product, quantity: 2 });
    expect(mergeLiveCommerceSelection(once, { product, quantity: 3 })).toEqual([{ ...product, quantity: 5 }]);
    expect(mergeLiveCommerceSelection([{ ...product, quantity: 9998 }], { product, quantity: 4 })[0]?.quantity).toBe(9999);
  });

  it("reports the actual increment at each limit, including a repeat SKU in a full selection", () => {
    const full = Array.from({ length: 50 }, (_, index) => ({ ...product, id: String(index), quantity: 9998 }));
    expect(selectionAddition(full, "new-id", 3).quantity).toBe(0);
    expect(selectionAddition(full, "5", 3).quantity).toBe(1);
    const next = mergeLiveCommerceSelection(full, { product: full[5], quantity: 3 });
    expect(next).toHaveLength(50);
    expect(next[5].quantity).toBe(9999);
    expect(selectionAddition(next, "5", 1).quantity).toBe(0);
  });

  it("restores only bounded valid session data without trusting unknown fields", () => {
    expect(normalizeStoredLiveCommerceSelection([{ ...product, quantity: 4 }, { id: "broken" }])).toEqual([{ ...product, quantity: 4 }]);
    expect(normalizeStoredLiveCommerceSelection("not-an-array")).toEqual([]);
  });

  it("merges an order composition additively in one deterministic batch", () => {
    const second = { ...product, id: "22222222-2222-4222-8222-222222222222", sku: "400541" };
    expect(mergeLiveCommerceSelectionBatch(
      [{ ...product, quantity: 4 }],
      [{ product, quantity: 3 }, { product: second, quantity: 2 }],
    )).toEqual([{ ...product, quantity: 7 }, { ...second, quantity: 2 }]);
  });
});
