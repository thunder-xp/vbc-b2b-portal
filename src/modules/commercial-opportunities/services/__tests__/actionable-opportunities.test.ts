import { describe, expect, it, vi } from "vitest";
import type { PartnerCampaign } from "../../../commercial-campaigns/types";
import type { CommercialOpportunity } from "../../types";
import { CommercialOpportunityService, withRelevantOffers } from "../commercial-opportunity.service";

const now = new Date("2026-12-13T10:00:00Z");
const row: CommercialOpportunity = {
  id: "opportunity", type: "repeat_purchase_available", priority: 60, reasonCode: "repeat_purchase",
  reasonMetadata: { lastPurchasedAt: "2026-12-11T09:00:00Z", daysSinceLastPurchase: 0 },
  secondaryReasons: ["relevant_merchandising"], fingerprint: "key", firstDetectedAt: "", lastConfirmedAt: "",
  sourceType: "product", sourceId: "camera", template: null, allowOffers: true,
  product: { id: "camera", name: "Camera", slug: "camera", sku: "001", categoryName: null,
    imageUrl: null, availableQuantity: 3, expectedArrivalDate: null, expectedArrivalQuantity: null,
    partnerPrice: { amount: 25, currency: "USD" }, retailPrice: null },
};
const campaign = {
  id: "authorized", title: "Pack", products: [{ productId: "camera" }],
  startsAt: "2026-12-13T09:00:00Z", endsAt: "2026-12-13T11:00:00Z",
} as PartnerCampaign;

describe("actionable opportunities", () => {
  it("keeps the existing reason and price when matching an active, eligible campaign", () => {
    const items = withRelevantOffers([row, row], [campaign], now);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      offer: { id: "authorized", endsAt: campaign.endsAt }, secondaryReasons: [],
      reasonMetadata: { daysSinceLastPurchase: 2 }, product: { partnerPrice: { amount: 25, currency: "USD" } },
    });
  });
  it("rejects expired, future, mismatched and user-disabled offers even when a label exists", () => {
    const signal = { ...row, type: "relevant_merchandising_offer" as const };
    expect(withRelevantOffers([signal], [], now)).toEqual([]);
    expect(withRelevantOffers([signal], [{ ...campaign, endsAt: now.toISOString() }], now)).toEqual([]);
    expect(withRelevantOffers([signal], [{ ...campaign, startsAt: "2026-12-13T10:30:00Z" }], now)).toEqual([]);
    expect(withRelevantOffers([signal], [{ ...campaign, products: [] }], now)).toEqual([]);
    expect(withRelevantOffers([{ ...signal, allowOffers: false }], [campaign], now)).toEqual([]);
    expect(withRelevantOffers([{ ...row, allowOffers: false }], [campaign], now)[0].offer).toBeUndefined();
  });
  it("drops unavailable products, expired projections and withdrawn arrivals", () => {
    expect(withRelevantOffers([{ ...row, expiresAt: now.toISOString() }], [], now)).toEqual([]);
    expect(withRelevantOffers([{ ...row, product: null }], [], now)).toEqual([]);
    const product = { ...row.product!, availableQuantity: 0 };
    expect(withRelevantOffers([{ ...row, product }], [], now)).toEqual([]);
    const arrival = { ...row, product, type: "relevant_product_arrival_confirmed" as const };
    expect(withRelevantOffers([arrival], [], now)).toEqual([]);
    expect(withRelevantOffers([{ ...arrival, product: { ...product, expectedArrivalDate: "2026-12-15", expectedArrivalQuantity: 3 } }], [], now))
      .toMatchObject([{ reasonMetadata: { expectedDate: "2026-12-15", expectedQuantity: 3 } }]);
  });
  it("does one bounded eligible feed read for the whole page and preserves repeat opportunities on a feed error", async () => {
    const listPartner = vi.fn().mockRejectedValue(new Error("unavailable"));
    const repository = { list: vi.fn().mockResolvedValue({ items: [row, { ...row, id: "another" }], totalCount: 2 }), dismiss: vi.fn() };
    const workspace = { getWorkspaceContext: vi.fn().mockResolvedValue({ accessState: "active", companyId: "server-scope" }) };
    const service = new CommercialOpportunityService(repository, workspace as never, undefined, { listPartner });
    expect((await service.list("actor")).items).toHaveLength(2);
    expect(listPartner).toHaveBeenCalledExactlyOnceWith({ companyId: "server-scope", filter: "active", limit: 12, offset: 0 });
    expect((await service.list("actor", { filter: "offers" })).items).toHaveLength(0);
  });
});
