import { describe, expect, it, vi } from "vitest";
import type { CommercialOpportunity } from "../../types";
import type { ProductCommercialViewDto } from "../../../pricing-inventory/services/pricing-inventory.service";
import { projectOpportunityPrices } from "../opportunity-prices";

function view(productId: string, currencyCode: string | null, amount: number) {
  return {
    productId,
    partnerPrice: currencyCode ? { amount, currencyCode } : null,
    msrpPriceUsd: { amount: 400, currencyCode: "USD" },
    retailPrice: { amount: 2000, currencyCode: "MDL" },
  } as ProductCommercialViewDto;
}
const items = ["a", "b", "c", "d"].map((id) => ({
  product: { id, partnerPrice: null, retailPrice: { amount: 1200, currency: "MDL" } },
})) as CommercialOpportunity[];

describe("opportunity display prices", () => {
  it("uses the approved partner rate once per batch and leaves action eligibility intact", async () => {
    const pricing = { getApprovedUsdMdlRate: vi.fn().mockResolvedValue(20) };
    const projected = await projectOpportunityPrices(
      items,
      [view("a", "MDL", 1600), view("b", "USD", 97.44), view("c", "MDL", 100), view("d", null, 0)],
      pricing,
      "user",
    );
    expect(pricing.getApprovedUsdMdlRate).toHaveBeenCalledExactlyOnceWith("user");
    expect(projected.map((item) => item.product?.displayPartnerPrice?.amount)).toEqual([80, 97.44, 5, undefined]);
    expect(projected.every((item) => item.product?.partnerPrice === null)).toBe(true);
    expect(items[0].product).not.toHaveProperty("displayPartnerPrice");
  });
  it("does not use MSRP, retail or unknown currencies as a partner price", async () => {
    const pricing = { getApprovedUsdMdlRate: vi.fn().mockResolvedValue(null) };
    const projected = await projectOpportunityPrices(
      items,
      [view("a", "MDL", 1600), view("b", "EUR", 80), view("c", "USD", 0)],
      pricing,
      "user",
    );
    expect(projected.every((item) => item.product?.displayPartnerPrice === null)).toBe(true);
    await projectOpportunityPrices(items, [view("d", "USD", 87)], pricing, "user");
    expect(pricing.getApprovedUsdMdlRate).toHaveBeenCalledTimes(1);
  });
});
