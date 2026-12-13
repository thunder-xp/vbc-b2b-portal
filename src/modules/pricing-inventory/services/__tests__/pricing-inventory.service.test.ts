import { describe, expect, it, vi } from "vitest";

import type {
  CompanyAccessService,
  PermissionService,
} from "../../../access-control/services";
import {
  CompanyStatus,
  MembershipStatus,
  UserStatus,
  UserType,
  type CompanyMembership,
} from "../../../access-control/types";
import { calculateReverseMarkupPercent, DefaultPricingInventoryService, MSRP_PRICE_TYPE_EXTERNAL_REF, RETAIL_PRICE_TYPE_EXTERNAL_REF } from "../pricing-inventory.service";
import type {
  ListProductPricesInput,
  PricingInventoryRepository,
  PricingUpsertResult,
  RetailPriceHistoryRow,
  FindProductStockBalanceInput,
  UpsertProductStockBalanceInput,
  UpsertProductPriceInput,
} from "../../repositories";
import type { CommercialRate, ProductPrice, ProductStockBalance } from "../../types";
import type { ProductSupplierArrival } from "../../repositories";

describe("DefaultPricingInventoryService", () => {
  it("batches opportunity prices once without loading stock, retail or arrivals for price-only IDs", async () => {
    const repo = new FakePricingInventoryRepository([makePrice(null, 100, goldPriceType, "MDL")], [], [], 20, 25);
    const stock = vi.spyOn(repo, "listStockTotalsForProducts");
    const arrivals = vi.spyOn(repo, "listSupplierArrivalsForProducts");
    const service = new DefaultPricingInventoryService(repo, new FakeCompanyAccessService(), new FakePermissionService());
    const batch = await service.getDisplayProductBatch("user-1", ["card"], ["product-1", "card", "product-1"]);
    expect(batch.views.map(v => v.productId)).toEqual(["card"]);
    expect(batch.pricing.prices.get("product-1")).toMatchObject({ amount: 100, currencyCode: "MDL" });
    expect(batch.pricing.partnerRate).toBe(20);
    expect(repo.exchangeRateReads).toBe(1);
    expect(repo.lastPriceInputs.map(i => i.productIds)).toEqual([["card", "product-1"], ["card"]]);
    expect(stock).toHaveBeenCalledExactlyOnceWith(["card"]);
    expect(arrivals).toHaveBeenCalledExactlyOnceWith(["card"]);
    expect(JSON.stringify(batch.views)).not.toContain("partnerRate");
  });

  it("omits card-only reads on the opportunity feed and respects retail-only rights", async () => {
    const repo = new FakePricingInventoryRepository([makePrice(null, 90, goldPriceType, "USD")], [], [], 18);
    const stock = vi.spyOn(repo, "listStockTotalsForProducts");
    const arrivals = vi.spyOn(repo, "listSupplierArrivalsForProducts");
    const service = new DefaultPricingInventoryService(repo, new FakeCompanyAccessService(), new FakePermissionService());
    const batch = await service.getDisplayProductBatch("user-1", [], ["product-1"]);
    expect(batch.pricing.prices.get("product-1")?.amount).toBe(90);
    expect(repo.lastPriceInputs).toHaveLength(1);
    expect(stock).not.toHaveBeenCalled();
    expect(arrivals).not.toHaveBeenCalled();
    const limited = new DefaultPricingInventoryService(repo, new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view"]));
    const hidden = await limited.getDisplayProductBatch("user-1", [], ["product-1"]);
    expect(hidden.pricing.prices.size).toBe(0);
    expect(hidden.pricing.partnerRate).toBeNull();
    expect(repo.lastPriceInputs).toHaveLength(1);
    expect(repo.exchangeRateReads).toBe(1);
  });

  it("keeps empty cart review on the normal commercial path", async () => {
    const repo = new FakePricingInventoryRepository([], [], [], 18);
    const fresh = vi.spyOn(repo, "areDerivedPriceDomainsFresh");
    const resolveCartPrices = vi.fn().mockResolvedValue([]);
    const service = new DefaultPricingInventoryService(
      Object.assign(repo, { resolveCartPrices }), new FakeCompanyAccessService(), new FakePermissionService(),
    );
    expect(await service.getCartCommercialViews("user-1", "cart-1", [])).toEqual([]);
    expect(resolveCartPrices).toHaveBeenCalledOnce();
    expect(fresh).toHaveBeenCalledOnce();
  });

  it("keeps same-SKU STANDARD and CAMPAIGN prices separate with one resolver call", async () => {
    const repository = new FakePricingInventoryRepository([], [], [], 17.6191, 18.041);
    const resolveCartPrices = vi.fn().mockResolvedValue([
      { cartItemId: "standard-line", productId: "product-1", quantity: 2, commercialSource: "STANDARD", campaignContext: null,
        price: makePrice(null, 9.21, "BASE", "USD"), evidence: { priceSource: "PARTNER", commercialSource: "STANDARD" } },
      { cartItemId: "campaign-line", productId: "product-1", quantity: 1, commercialSource: "CAMPAIGN",
        campaignContext: { campaignId: "offer", publicationVersion: 1, eligible: true },
        price: makePrice(null, 8.25, "PROMO", "USD"), evidence: { priceSource: "CAMPAIGN_PROMO", commercialSource: "CAMPAIGN" } },
    ]);
    const service = new DefaultPricingInventoryService(Object.assign(repository, { resolveCartPrices }), new FakeCompanyAccessService(), new FakePermissionService(["pricing.partner_price.view"]));
    const views = await service.getCartCommercialViews("user-1", "cart-1", ["product-1"]);
    expect(views).toHaveLength(2);
    expect(views[0]).toMatchObject({ cartItemId: "standard-line", partnerPrice: { amount: 9.21 }, partnerCheckoutPriceMdl: { amount: 166 }, campaignContext: null });
    expect(views[1]).toMatchObject({ cartItemId: "campaign-line", partnerPrice: { amount: 8.25 }, partnerCheckoutPriceMdl: { amount: 149 }, effectivePriceEvidence: { priceSource: "CAMPAIGN_PROMO" } });
    expect(resolveCartPrices).toHaveBeenCalledOnce();
    expect(repository.lastPriceInputs).toEqual([]);
  });
  it("uses one effective cart resolver and the existing dual FX projections for cart and checkout", async () => {
    const repository = new FakePricingInventoryRepository([makePrice("company-1", 92, "BASE", "USD")], [], [], 17.5, 18);
    const evidence = { priceSource: "CAMPAIGN_PROMO" as const, priceTypeRef: "b9f5d585-dab1-11e9-8a58-000c29cf9dd4", priceId: "promo-price", sourceAmount: 84, sourceCurrency: "USD" as const, campaignId: "campaign", campaignItemId: "item", publicationVersion: 2, mechanicType: "quantity_threshold_promo" as const, thresholdQuantity: 5 };
    const resolveCartPrices = vi.fn().mockResolvedValue([{ productId: "product-1", quantity: 5, price: makePrice(null, 84, evidence.priceTypeRef, "USD"), evidence }]);
    const service = new DefaultPricingInventoryService(Object.assign(repository, { resolveCartPrices }), new FakeCompanyAccessService(), new FakePermissionService(["pricing.partner_price.view"]));
    const cart = await service.getCartCommercialViews("user-1", "cart-1", ["product-1"]);
    expect(cart[0]).toMatchObject({ partnerPrice: { amount: 84 }, partnerPriceMdl: { amount: 1470 }, partnerCheckoutPriceMdl: { amount: 1512 }, effectivePriceEvidence: evidence });
    const checkout = await service.getAuthoritativeOrderPricing("user-1", ["product-1"], "BASE", "cart-1");
    expect(checkout.views[0]?.partnerPrice?.amount).toBe(84);
    expect(resolveCartPrices).toHaveBeenNthCalledWith(1, { userId: "user-1", cartId: "cart-1", review: true, priceTypeRef: goldPriceType });
    expect(resolveCartPrices).toHaveBeenNthCalledWith(2, { userId: "user-1", cartId: "cart-1", review: false, priceTypeRef: "BASE" });
    expect(repository.authoritativePriceReads).toBe(0);
    expect(repository.lastPriceInputs).toEqual([]);
  });

  it("does not silently fall back when contextual pricing authority is unavailable", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([]), new FakeCompanyAccessService(), new FakePermissionService(["pricing.partner_price.view"]));
    await expect(service.getCartCommercialViews("user-1", "cart-1", ["product-1"])).rejects.toThrow("Authoritative cart pricing is unavailable");
  });
  it("loads stock-only editor data in two bounded reads without prices or rates", async () => {
    const repository = new FakePricingInventoryRepository([]);
    const totals = vi.spyOn(repository, "listStockTotalsForProducts");
    const arrivals = vi.spyOn(repository, "listSupplierArrivalsForProducts");
    const prices = vi.spyOn(repository, "listPricesForProducts");
    const service = new DefaultPricingInventoryService(repository, new FakeCompanyAccessService(), new FakePermissionService(["stock.view"]));
    expect(await service.getProductStockViews("user-1", ["product-1", "product-2", "product-1"])).toHaveLength(2);
    expect(totals).toHaveBeenCalledTimes(1);
    expect(arrivals).toHaveBeenCalledTimes(1);
    expect(prices).not.toHaveBeenCalled();
  });
  it("makes no stock reads for an empty editor or without stock permission", async () => {
    const repository = new FakePricingInventoryRepository([]);
    const totals = vi.spyOn(repository, "listStockTotalsForProducts");
    const arrivals = vi.spyOn(repository, "listSupplierArrivalsForProducts");
    const service = new DefaultPricingInventoryService(repository, new FakeCompanyAccessService(), new FakePermissionService([]));
    expect(await service.getProductStockViews("user-1", [])).toEqual([]);
    expect(await service.getProductStockViews("user-1", ["product-1"])).toEqual([]);
    expect(totals).not.toHaveBeenCalled();
    expect(arrivals).not.toHaveBeenCalled();
  });
  it("projects canonical retail history summaries through one bounded read", async () => {
    const repository = new FakePricingInventoryRepository([]);
    repository.retailHistory = makeRetailHistory();
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view"]),
    );

    const result = await service.getRetailPriceHistory(
      "user-1",
      "product-1",
      "6m",
    );

    expect(repository.lastRetailHistoryInput).toEqual({
      productId: "product-1",
      range: "6m",
    });
    expect(result).toMatchObject({
      formattedCurrent: "2 499,00 MDL",
      formattedPrevious: "2 399,00 MDL",
      formattedAbsoluteChange: "+100,00 MDL",
      formattedPercentageChange: "+4,17%",
    });
  });

  it("handles a zero previous retail price without an invalid percentage", async () => {
    const repository = new FakePricingInventoryRepository([]);
    repository.retailHistory = {
      ...makeRetailHistory(),
      previousAmount: 0,
      minimumAmount: 0,
    };
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view"]),
    );

    const result = await service.getRetailPriceHistory(
      "user-1",
      "product-1",
      "all",
    );

    expect(result.formattedAbsoluteChange).toBe("+2 499,00 MDL");
    expect(result.formattedPercentageChange).toBeNull();
  });

  it("denies retail history without retail visibility", async () => {
    const repository = new FakePricingInventoryRepository([]);
    repository.retailHistory = makeRetailHistory();
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.partner_price.view"]),
    );

    await expect(
      service.getRetailPriceHistory("user-1", "product-1", "12m"),
    ).rejects.toThrow("Retail price history is unavailable.");
    expect(repository.lastRetailHistoryInput).toBeNull();
  });

  it("loads prices through active company scope and prefers own company price", async () => {
    const repository = new FakePricingInventoryRepository([
      makePrice("other-company", 500, goldPriceType),
      makePrice("company-1", 100, goldPriceType),
      makePrice(null, 200, goldPriceType),
      makePrice(null, 2_100, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"),
      makePrice(null, 120, MSRP_PRICE_TYPE_EXTERNAL_REF, ""),
      makePrice(null, 999, "UNRELATED"),
    ]);
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(),
    );

    const result = await service.getProductCommercialViews("user-1", [
      "product-1",
    ]);

    expect(repository.lastPriceInputs).toContainEqual({
      productIds: ["product-1"],
      companyId: "company-1",
      external1cPriceTypeId: goldPriceType,
    });
    expect(repository.lastPriceInputs).toContainEqual({ productIds: ["product-1"], companyId: "company-1", external1cPriceTypeIds: [RETAIL_PRICE_TYPE_EXTERNAL_REF, MSRP_PRICE_TYPE_EXTERNAL_REF] });
    expect(result[0]?.partnerPrice?.amount).toBe(100);
    expect(result[0]?.retailPrice?.amount).toBe(2_100);
    expect(result[0]?.msrpPriceUsd?.amount).toBe(120);
    expect(result[0]?.retailBelowPartnerPrice).toBe(false);
  });

  it("keeps assigned partner, RETAIL MDL, and intentionally non-equivalent MSRP USD separate", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([makePrice(null, 45.81, goldPriceType, "999"), makePrice(null, 733, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"), makePrice(null, 39.2, MSRP_PRICE_TYPE_EXTERNAL_REF, "")], [], [], 17.3504, 17.7712), new FakeCompanyAccessService(), new FakePermissionService());
    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);
    expect(result.partnerPrice).toMatchObject({ currencyCode: "USD", formattedAmount: "$45.81" });
    expect(result.msrpPriceUsd).toMatchObject({ currencyCode: "USD", formattedAmount: "$39.20" });
    expect(result.retailPrice).toMatchObject({ currencyCode: "MDL", amount: 733, formattedAmount: "733 MDL" });
    expect(result.retailBelowPartnerPrice).toBe(true);
  });

  it("treats the confirmed MSRP price type as USD even when the legacy currency projection is blank", async () => {
    const service = new DefaultPricingInventoryService(
      new FakePricingInventoryRepository([
        makePrice(null, 97.44, goldPriceType, "999"),
        makePrice(null, 177, MSRP_PRICE_TYPE_EXTERNAL_REF, ""),
      ]),
      new FakeCompanyAccessService(),
      new FakePermissionService(),
    );

    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);

    expect(result.partnerPrice?.formattedAmount).toBe("$97.44");
    expect(result.msrpPriceUsd).toMatchObject({ amount: 177, currencyCode: "USD", formattedAmount: "$177.00" });
  });

  it("uses BCRU for partner MDL and direct governed RETAIL MDL without manufacturing it from MSRP", async () => {
    const repository = new FakePricingInventoryRepository([
      makePrice(null, 103.94, goldPriceType, "USD"),
      makePrice(null, 3200, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"),
      makePrice(null, 177, MSRP_PRICE_TYPE_EXTERNAL_REF, ""),
    ], [], [], 17.3504, 17.7712);
    const service = new DefaultPricingInventoryService(repository, new FakeCompanyAccessService(), new FakePermissionService());

    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);

    expect(result.partnerPrice).toMatchObject({ amount: 103.94, currencyCode: "USD", formattedAmount: "$103.94" });
    expect(result.msrpPriceUsd).toMatchObject({ amount: 177, currencyCode: "USD", formattedAmount: "$177.00" });
    expect(result.partnerPriceMdl).toMatchObject({ amount: 1803, formattedAmount: "1\u00a0803 MDL" });
    expect(result.partnerCheckoutPriceMdl).toMatchObject({
      amount: 1847,
      currencyCode: "MDL",
      conversionEvidence: {
        sourceAmount: 103.94,
        sourceCurrencyCode: "USD",
        appliedRate: 17.7712,
        rateId: "rate-retail_price_usd_to_mdl",
        ratePurpose: "retail_price_usd_to_mdl",
        resultingAmount: 1847,
        resultingCurrencyCode: "MDL",
      },
    });
    expect(result.retailPrice).toMatchObject({ amount: 3200, formattedAmount: "3\u00a0200 MDL" });
    expect(result.commercialOpportunity).toMatchObject({ grossProfitMdl: 1397, formattedGrossProfitMdl: "1\u00a0397 MDL", formattedMarkup: "81.79%" });
    expect(result.commercialOpportunity?.reversePartnerUsd).toBeCloseTo(101.45628882686594, 12);
    expect(result.commercialOpportunity?.reverseRetailUsd).toBeCloseTo(184.43378827001106, 12);
    expect(result.commercialOpportunity?.markupPercent).not.toBeCloseTo((3200 / 1803 - 1) * 100, 4);
    expect(repository.exchangeRateReads).toBe(1);
    expect(repository.lastPriceInputs).toHaveLength(2);
  });

  it("prices NSUU-002724 / SKU 800147 at 2,140 MDL with the authoritative RTL 999 rate", async () => {
    const service = new DefaultPricingInventoryService(
      new FakePricingInventoryRepository([
        makePrice(null, 118.8, goldPriceType, "USD"),
      ], [], [], 17.5876, 18.0105),
      new FakeCompanyAccessService(),
      new FakePermissionService(),
    );

    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);

    expect(result.partnerCheckoutPriceMdl).toMatchObject({
      amount: 2140,
      conversionEvidence: {
        sourceAmount: 118.8,
        appliedRate: 18.0105,
        ratePurpose: "retail_price_usd_to_mdl",
        resultingAmount: 2140,
      },
    });
    expect(result.partnerCheckoutPriceMdl?.amount).not.toBe(2110);
  });

  it("rounds the partner conversion while preserving the governed RETAIL amount", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([
      makePrice(null, 1, goldPriceType, "USD"),
      makePrice(null, 16.5, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"),
      makePrice(null, 1, MSRP_PRICE_TYPE_EXTERNAL_REF, ""),
    ], [], [], 17.5, 16.5), new FakeCompanyAccessService(), new FakePermissionService());

    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);
    expect(result.partnerPriceMdl).toMatchObject({ amount: 18, formattedAmount: "18 MDL" });
    expect(result.partnerCheckoutPriceMdl).toMatchObject({ amount: 17, formattedAmount: "17 MDL" });
    expect(result.retailPrice).toMatchObject({ amount: 16.5, formattedAmount: "17 MDL" });
    expect(result.commercialOpportunity?.grossProfitMdl).toBe(-1.5);
  });

  it("keeps an authoritative MDL partner price unchanged at the checkout boundary", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([
      makePrice(null, 123.45, goldPriceType, "MDL"),
    ], [], [], 17.5, 18.25), new FakeCompanyAccessService(), new FakePermissionService());

    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);

    expect(result.partnerCheckoutPriceMdl).toMatchObject({
      amount: 123.45,
      currencyCode: "MDL",
      conversionEvidence: {
        sourceAmount: 123.45,
        sourceCurrencyCode: "MDL",
        appliedRate: null,
        rateId: null,
        ratePurpose: null,
        resultingAmount: 123.45,
      },
    });
  });

  it("produces the confirmed 78.65 percent markup example without rounding reverse USD inputs", () => {
    const result = calculateReverseMarkupPercent("101.4631401238042", "181.2680115273775");
    expect(result.toString()).toBe("78.65405240385452259");
    expect(result.toDecimalPlaces(2).toFixed(2)).toBe("78.65");
  });

  it("does not substitute RTL when BCRU is missing", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([
      makePrice(null, 103.94, goldPriceType, "USD"),
      makePrice(null, 3146, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"),
      makePrice(null, 177, MSRP_PRICE_TYPE_EXTERNAL_REF, ""),
    ], [], [], null, 17.7712), new FakeCompanyAccessService(), new FakePermissionService());
    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);
    expect(result.partnerPrice).not.toBeNull();
    expect(result.partnerPriceMdl).toBeNull();
    expect(result.partnerCheckoutPriceMdl).not.toBeNull();
    expect(result.retailPrice).not.toBeNull();
    expect(result.commercialOpportunity).toBeNull();
  });

  it("does not substitute BCRU when RTL is missing", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([
      makePrice(null, 103.94, goldPriceType, "USD"),
      makePrice(null, 3146, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"),
      makePrice(null, 177, MSRP_PRICE_TYPE_EXTERNAL_REF, ""),
    ], [], [], 17.3504, null), new FakeCompanyAccessService(), new FakePermissionService());
    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);
    expect(result.partnerPriceMdl).not.toBeNull();
    expect(result.partnerCheckoutPriceMdl).toBeNull();
    expect(result.msrpPriceUsd).not.toBeNull();
    expect(result.retailPrice).not.toBeNull();
    expect(result.commercialOpportunity).toBeNull();
  });

  it("reuses one bulk rate and two bulk price reads for multiple products", async () => {
    const repository = new FakePricingInventoryRepository([], [], [], 17.1461);
    const service = new DefaultPricingInventoryService(repository, new FakeCompanyAccessService(), new FakePermissionService());

    await service.getProductCommercialViews("user-1", ["product-1", "product-2", "product-3"]);

    expect(repository.exchangeRateReads).toBe(1);
    expect(repository.lastPriceInputs).toHaveLength(2);
    expect(repository.lastPriceInputs.every((input) => input.productIds.length === 3)).toBe(true);
  });

  it("preserves negative gross profit and markup", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([
      makePrice(null, 100, goldPriceType, "999"),
      makePrice(null, 800, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"),
      makePrice(null, 40, MSRP_PRICE_TYPE_EXTERNAL_REF, ""),
    ], [], [], 20, 20), new FakeCompanyAccessService(), new FakePermissionService());

    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);

    expect(result.commercialOpportunity).toMatchObject({ grossProfitMdl: -1200, formattedGrossProfitMdl: "-1\u00a0200 MDL", formattedMarkup: "-60.00%" });
  });

  it("suppresses derived profit while keeping last-good prices visible when price domains are stale", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([
      makePrice(null, 100, goldPriceType, "USD"),
      makePrice(null, 800, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"),
    ], [], [], 20, 20, false), new FakeCompanyAccessService(), new FakePermissionService());

    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);

    expect(result.partnerPrice).not.toBeNull();
    expect(result.retailPrice).not.toBeNull();
    expect(result.commercialOpportunity).toBeNull();
    expect(result.retailBelowPartnerPrice).toBe(false);
  });

  it("maps stock quantities to visible service-owned stock statuses", async () => {
    const repository = new FakePricingInventoryRepository([], [
      makeStock("product-in-stock", 24, null),
      makeStock("product-low-stock", 2, null),
      makeStock("product-out", 0, null),
      makeStock("product-expected", 0, 10),
    ]);
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(),
    );

    const result = await service.getProductCommercialViews("user-1", [
      "product-in-stock",
      "product-low-stock",
      "product-out",
      "product-expected",
    ]);

    expect(result.map((item) => item.stock?.status)).toEqual([
      "in_stock",
      "low_stock",
      "out_of_stock",
      "out_of_stock",
    ]);
    expect(result[0]?.stock?.exactAvailableQuantity).toBe(24);
    expect(result[3]?.stock?.exactIncomingQuantity).toBe(10);
    expect(result[3]?.stock?.expectedArrival).toBeNull();
  });

  it("selects the earliest confirmed zero-characteristic arrival and sums only that date",async()=>{const arrivals:ProductSupplierArrival[]=[arrival("2026-08-02",4),arrival("2026-08-01",3),arrival("2026-08-01",2),{...arrival("2026-07-31",99),externalCharacteristicRef:"44444444-4444-4444-8444-444444444444"}];const service=new DefaultPricingInventoryService(new FakePricingInventoryRepository([], [makeStock("product-1",0,20)],arrivals),new FakeCompanyAccessService(),new FakePermissionService());const [result]=await service.getProductCommercialViews("user-1",["product-1"]);expect(result.stock).toMatchObject({status:"expected",expectedArrival:{expectedDate:"2026-08-01",expectedQuantity:5,sourceStatus:"confirmed_supply"}});expect(result.stock?.label).toContain("1 августа 2026 г.");});

  it("keeps available stock and confirmed arrival independently",async()=>{const service=new DefaultPricingInventoryService(new FakePricingInventoryRepository([], [makeStock("product-1",8,20)],[arrival("2026-08-01",5)]),new FakeCompanyAccessService(),new FakePermissionService());const [result]=await service.getProductCommercialViews("user-1",["product-1"]);expect(result.stock?.status).toBe("in_stock");expect(result.stock?.expectedArrival).toMatchObject({expectedQuantity:5,expectedDate:"2026-08-01",formattedExpectedDate:"1 августа 2026 г."});});
  it("treats a confirmed atomic arrival without a balance row as zero stock",async()=>{const service=new DefaultPricingInventoryService(new FakePricingInventoryRepository([],[],[arrival("2026-08-01",5)]),new FakeCompanyAccessService(),new FakePermissionService());const [result]=await service.getProductCommercialViews("user-1",["product-1"]);expect(result.stock).toMatchObject({status:"expected",exactAvailableQuantity:0,expectedArrival:{expectedDate:"2026-08-01",expectedQuantity:5}});});

  it("filters availability by positive stock and keeps stock-plus-arrival products in expected", async () => {
    const repository = new FakePricingInventoryRepository(
      [],
      [makeStock("stock-only", 3, null), makeStock("both", 7, null), makeStock("zero", 0, null)],
      [
        { ...arrival("2026-08-01", 4), productId: "arrival-only" },
        { ...arrival("2026-08-02", 2), productId: "both" },
      ],
    );
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(),
    );

    await expect(service.getProductIdsByAvailability("user-1", "in_stock")).resolves.toEqual(["stock-only", "both"]);
    await expect(service.getProductIdsByAvailability("user-1", "expected")).resolves.toEqual(["arrival-only", "both"]);
  });

  it("returns retail and stock without fetching or projecting confidential partner pricing", async () => {
    const repository = new FakePricingInventoryRepository([
      makePrice(null, 45.81, goldPriceType, "999"),
      makePrice(null, 1_550, RETAIL_PRICE_TYPE_EXTERNAL_REF, "MDL"),
      makePrice(null, 89, MSRP_PRICE_TYPE_EXTERNAL_REF, "USD"),
    ], [makeStock("product-1", 8, null)], [], 17.35, 17.77);
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view", "stock.view"]),
    );

    const [result] = await service.getProductCommercialViews("user-1", ["product-1"]);

    expect(result).toMatchObject({
      partnerPrice: null,
      partnerPriceMdl: null,
      commercialOpportunity: null,
      retailPrice: { currencyCode: "MDL" },
      stock: { exactAvailableQuantity: 8 },
    });
    expect(repository.lastPriceInputs).toHaveLength(1);
    expect(repository.lastPriceInputs[0]?.external1cPriceTypeIds)
      .toEqual([RETAIL_PRICE_TYPE_EXTERNAL_REF, MSRP_PRICE_TYPE_EXTERNAL_REF]);
    expect(JSON.stringify(result)).not.toContain("45.81");
  });

  it("keeps authoritative partner pricing available only through the server write-side method", async () => {
    const repository = new FakePricingInventoryRepository([
      makePrice(null, 45.81, goldPriceType, "999"),
      makePrice(null, 89, MSRP_PRICE_TYPE_EXTERNAL_REF, "USD"),
    ], [], [], 17.35, 17.77);
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view", "orders.manage"]),
    );

    const [result] = await service.getAuthoritativeProductCommercialViews(
      "user-1",
      ["product-1"],
    );

    expect(result.partnerPrice?.amount).toBe(45.81);
    expect(repository.authoritativePriceReads).toBe(1);
    expect(repository.authoritativeRateReads).toBe(1);
  });

  it("returns authoritative order pricing with the existing retail-only visibility context", async () => {
    const repository = new FakePricingInventoryRepository([
      makePrice(null, 45.81, goldPriceType, "999"),
      makePrice(null, 89, MSRP_PRICE_TYPE_EXTERNAL_REF, "USD"),
    ], [], [], 17.35, 17.77);
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view", "orders.manage"]),
    );

    const result = await service.getAuthoritativeOrderPricing("user-1", ["product-1"]);

    expect(result.commercialMode).toBe("retail_only");
    expect(result.views[0]?.partnerPrice?.amount).toBe(45.81);
    expect(repository.authoritativePriceReads).toBe(1);
  });

  it("prices an order through the server-selected governed contract price type", async () => {
    const cashPriceType = "77777777-7777-4777-8777-777777777777";
    const repository = new FakePricingInventoryRepository([
      makePrice(null, 120, cashPriceType, "MDL"),
      makePrice(null, 45.81, goldPriceType, "USD"),
    ]);
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view", "orders.manage"]),
    );

    const result = await service.getAuthoritativeOrderPricing("user-1", ["product-1"], cashPriceType);

    expect(result.views[0]?.partnerPrice?.amount).toBe(120);
    expect(repository.lastAuthoritativePriceInput?.external1cPriceTypeId).toBe(cashPriceType);
  });

  it("keeps the authoritative order conversion rate available to retail-only users", async () => {
    const repository = new FakePricingInventoryRepository([], [], [], 17.35, 17.77);
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view", "orders.manage"]),
    );

    await expect(
      service.getAuthoritativeUsdMdlRateSnapshot("user-1"),
    ).resolves.toMatchObject({ mdlPerUsdRate: 17.35 });
    await expect(service.getApprovedUsdMdlRate("user-1")).resolves.toBeNull();
  });

  it("returns only the permitted retail conversion snapshot", async () => {
    const repository = new FakePricingInventoryRepository(
      [],
      [],
      [],
      17.35,
      17.77,
    );
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.retail_price.view"]),
    );

    await expect(
      service.getRetailUsdMdlRateSnapshot("user-1"),
    ).resolves.toMatchObject({ mdlPerUsdRate: 17.77 });
    await expect(
      service.getApprovedUsdMdlRateSnapshot("user-1"),
    ).resolves.toBeNull();
  });

  it("uses the RLS-permitted active partner conversion for approved USD/MDL reads", async () => {
    const repository = new FakePricingInventoryRepository(
      [],
      [],
      [],
      17.3504,
      17.7712,
    );
    const service = new DefaultPricingInventoryService(
      repository,
      new FakeCompanyAccessService(),
      new FakePermissionService(["pricing.partner_price.view"]),
    );

    await expect(
      service.getApprovedUsdMdlRateSnapshot("user-1"),
    ).resolves.toMatchObject({
      mdlPerUsdRate: 17.3504,
      effectiveDate: "2026-07-09",
    });
    expect(repository.exchangeRateReads).toBe(1);
  });
});

class FakePricingInventoryRepository implements PricingInventoryRepository {
  lastPriceInputs: ListProductPricesInput[] = [];
  exchangeRateReads = 0;
  authoritativePriceReads = 0;
  authoritativeRateReads = 0;
  lastAuthoritativePriceInput: ListProductPricesInput | null = null;
  retailHistory: RetailPriceHistoryRow | null = null;
  lastRetailHistoryInput: {
    productId: string;
    range: "3m" | "6m" | "12m" | "all";
  } | null = null;

  constructor(
    private readonly prices: ProductPrice[],
    private readonly stockBalances: ProductStockBalance[] = [],
    private readonly supplierArrivals: ProductSupplierArrival[] = [],
    private readonly mdlPerUsdRate: number | null = null,
    private readonly retailUsdToMdlRate: number | null = mdlPerUsdRate,
    private readonly derivedPriceDomainsFresh = true,
  ) {}

  async areDerivedPriceDomainsFresh() { return this.derivedPriceDomainsFresh; }

  async getActiveCommercialRateSnapshot() {
    this.exchangeRateReads += 1;
    return {
      partnerPriceUsdToMdl: this.mdlPerUsdRate ? rate("partner_price_usd_to_mdl", this.mdlPerUsdRate) : null,
      retailPriceUsdToMdl: this.retailUsdToMdlRate ? rate("retail_price_usd_to_mdl", this.retailUsdToMdlRate) : null,
    };
  }

  async getAuthoritativeCommercialRateSnapshot() {
    this.authoritativeRateReads += 1;
    return {
      partnerPriceUsdToMdl: this.mdlPerUsdRate
        ? rate("partner_price_usd_to_mdl", this.mdlPerUsdRate)
        : null,
      retailPriceUsdToMdl: this.retailUsdToMdlRate
        ? rate("retail_price_usd_to_mdl", this.retailUsdToMdlRate)
        : null,
    };
  }

  async listPricesForProducts(
    input: ListProductPricesInput,
  ): Promise<ProductPrice[]> {
    this.lastPriceInputs.push(input);
    const requestedPriceTypes = input.external1cPriceTypeIds ?? [input.external1cPriceTypeId];
    return this.prices.filter(
      (price) => (price.companyId === null || price.companyId === input.companyId) && requestedPriceTypes.includes(price.external1cPriceTypeId ?? undefined),
    );
  }

  async listAuthoritativePricesForProducts(
    input: ListProductPricesInput,
  ): Promise<ProductPrice[]> {
    this.authoritativePriceReads += 1;
    this.lastAuthoritativePriceInput = input;
    return this.prices.filter(
      (price) =>
        (price.companyId === null || price.companyId === input.companyId)
        && price.external1cPriceTypeId === input.external1cPriceTypeId,
    );
  }

  async listStockForProducts(): Promise<ProductStockBalance[]> {
    return this.stockBalances;
  }
  async getRetailPriceHistory(
    productId: string,
    range: "3m" | "6m" | "12m" | "all",
  ): Promise<RetailPriceHistoryRow> {
    this.lastRetailHistoryInput = { productId, range };
    if (!this.retailHistory) throw new Error("Retail history fixture missing.");
    return this.retailHistory;
  }
  async listStockTotalsForProducts(){return this.stockBalances.map(item=>({productId:item.productId,physicalQuantity:item.availableQuantity,reservedQuantity:item.reservedQuantity??0,availableQuantity:item.availableQuantity,incomingQuantity:item.expectedQuantity??0,hasVariantStock:false,syncedAt:item.updatedFrom1cAt??now}));}
  async listSupplierArrivalsForProducts(){return this.supplierArrivals;}
  async listProductIdsWithPositiveStock(){return this.stockBalances.filter((item)=>item.availableQuantity>0).map((item)=>item.productId);}
  async listProductIdsWithConfirmedArrival(){return [...new Set(this.supplierArrivals.filter((item)=>item.expectedQuantity>0&&item.externalCharacteristicRef==="00000000-0000-0000-0000-000000000000").map((item)=>item.productId))];}

  async findProductPrice(): Promise<ProductPrice | null> {
    return null;
  }

  async upsertProductPrice(
    input: UpsertProductPriceInput,
  ): Promise<PricingUpsertResult<ProductPrice>> {
    const record = makePrice(input.companyId, input.priceAmount, input.external1cPriceTypeId);
    return { record, created: true };
  }

  async findProductStockBalance(
    _input: FindProductStockBalanceInput,
  ): Promise<ProductStockBalance | null> {
    return null;
  }

  async upsertProductStockBalance(
    _input: UpsertProductStockBalanceInput,
  ): Promise<PricingUpsertResult<ProductStockBalance>> {
    throw new Error("Not needed");
  }
}

function makeMembership(): CompanyMembership {
  return {
    id: "membership-1",
    userId: "user-1",
    companyId: "company-1",
    roleId: "role-1",
    status: MembershipStatus.Active,
    approvedBy: null,
    approvedAt: null,
    revokedBy: null,
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function makeActiveContext() {
  return {
    user: {
      id: "user-1",
      email: "user@example.com",
      fullName: "User",
      phone: null,
      userType: UserType.External,
      status: UserStatus.Active,
      createdAt: now,
      updatedAt: now,
    },
    company: {
      id: "company-1",
      external1cId: "PARTNER-1",
      external1cPriceTypeId: "23cb93ec-3eb5-11f0-8d8a-7239d3b7bd5c",
      displayName: "Partner",
      status: CompanyStatus.Active,
      createdAt: now,
      updatedAt: now,
    },
    membership: makeMembership(),
  };
}

class NotNeeded {
  async upsertProductPrice() {
    throw new Error("Not needed");
  }
}

class FakeCompanyAccessService implements CompanyAccessService {
  async getOwnMemberships(): Promise<CompanyMembership[]> {
    return [makeMembership()];
  }

  async getActiveCompanyContext() {
    return makeActiveContext();
  }

  async validateCompanyAccess() {
    return {
      isAllowed: true,
      context: makeActiveContext(),
    };
  }

  async ensureActiveMembership(): Promise<CompanyMembership> {
    return makeMembership();
  }
}

class FakePermissionService implements PermissionService {
  constructor(
    private readonly permissionCodes = [
      "pricing.partner_price.view",
      "pricing.retail_price.view",
      "stock.view",
    ],
  ) {}
  async getRole() {
    return null;
  }

  async getRolePermissions() {
    return [];
  }

  async getEffectivePermissionContext() {
    return {
      userId: "user-1", companyId: "company-1",
      profileStatus: "active", companyStatus: "active",
      membershipId: "membership-1", membershipStatus: "active",
      roleId: "role-1", roleCode: "partner_owner", roleName: "Partner Owner",
      isInternalOverride: false,
      rolePermissionCodes: this.permissionCodes,
      allowedOverrideCodes: [],
      deniedOverrideCodes: [],
      effectivePermissionCodes: this.permissionCodes,
    };
  }

  async hasPermission(
    _userId: string,
    _companyId: string,
    permissionCode: string,
  ): Promise<boolean> {
    return this.permissionCodes.includes(permissionCode);
  }

  async ensurePermission(_userId: string, _companyId: string, permissionCode: string) {
    return {
      isAllowed: true,
      permissionCode,
      context: makeActiveContext(),
    };
  }
}

const now = "2026-07-09T00:00:00.000Z";

function makeRetailHistory(): RetailPriceHistoryRow {
  return {
    current: {
      amount: 2499,
      currency: "MDL",
      effectiveAt: "2026-07-20T00:00:00.000Z",
    },
    points: [
      {
        amount: 2399,
        currency: "MDL",
        effectiveAt: "2026-07-12T00:00:00.000Z",
        source: "initial_baseline",
      },
      {
        amount: 2499,
        currency: "MDL",
        effectiveAt: "2026-07-20T00:00:00.000Z",
        source: "price_sync_snapshot",
      },
    ],
    firstAt: "2026-07-12T00:00:00.000Z",
    lastAt: "2026-07-20T00:00:00.000Z",
    previousAmount: 2399,
    minimumAmount: 2399,
    maximumAmount: 2499,
    mode: "accumulated",
    range: "12m",
    truncated: false,
  };
}

function makePrice(companyId: string | null, amount: number, external1cPriceTypeId: string | null = "BASE", currency = "BGN"): ProductPrice {
  return {
    id: `price-${companyId ?? "generic"}`,
    productId: "product-1",
    companyId,
    external1cPriceTypeId,
    currency,
    currencyStatus: "resolved",
    priceAmount: amount,
    validFrom: now,
    validTo: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}
function rate(purpose: CommercialRate["purpose"], value: number): CommercialRate { return { id: `rate-${purpose}`, purpose, rate: value, effectiveAt: now, publishedAt: now, publishedBy: "internal-1", publisherName: "Manager", publisherEmail: null, sourceType: "manual_from_1c", sourceNote: "1C", evidenceComment: null, previousRateId: null, isActive: true }; }
const goldPriceType = "23cb93ec-3eb5-11f0-8d8a-7239d3b7bd5c";
function arrival(expectedDate:string,expectedQuantity:number):ProductSupplierArrival{return{productId:"product-1",externalCharacteristicRef:"00000000-0000-0000-0000-000000000000",expectedDate,expectedQuantity,publishedAt:now};}

function makeStock(
  productId: string,
  availableQuantity: number,
  expectedQuantity: number | null,
): ProductStockBalance {
  return {
    id: `stock-${productId}`,
    productId,
    warehouseName: "Main warehouse",
    availableQuantity,
    reservedQuantity: 0,
    expectedQuantity,
    expectedAt: expectedQuantity ? "2026-07-20T00:00:00.000Z" : null,
    updatedFrom1cAt: now,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

describe("synthetic commercial identity rejection", () => {
  it("does not fabricate prices for former demo IDs without governed prices", async () => {
    const service = new DefaultPricingInventoryService(new FakePricingInventoryRepository([]), new FakeCompanyAccessService(), new FakePermissionService(["pricing.partner_price.view"]));
    const views = await service.getProductCommercialViews("user-1", ["demo-product-dome-camera", "demo-product-controller", "demo-product-poe-switch"]);
    expect(views).toHaveLength(3);
    for (const view of views) expect(view).toMatchObject({ partnerPrice: null, stock: null, isDemoData: false });
  });
});
