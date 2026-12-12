import { describe, expect, it, vi } from "vitest";

import { NotFoundError } from "../../../access-control/services";
import type { PartnerOrderHistoryRepository } from "../../repositories";
import { compareQuickReorderPrices, QuickReorderService } from "../quick-reorder.service";

const ORDER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("QuickReorderService preview", () => {
  it("bulk-loads current commercial data once and defaults valid lines to historical quantities", async () => {
    const dependencies = makeDependencies();
    const result = await dependencies.service.preview("user-1", ORDER_ID);

    expect(dependencies.repository.getReorderSource).toHaveBeenCalledWith(ORDER_ID);
    expect(dependencies.pricing.getProductCommercialViews).toHaveBeenCalledOnce();
    expect(dependencies.pricing.getProductCommercialViews).toHaveBeenCalledWith("user-1", ["product-1", "product-2"]);
    expect(result.lines[0]).toMatchObject({ historicalQuantity: 3, selectedByDefault: true, status: "available", currentUnitPrice: { currencyCode: "MDL" } });
    expect(result.lines[0]).not.toHaveProperty("priceDifference");
    expect(result.lines[1]).toMatchObject({ selectedByDefault: true, status: "temporarily_unavailable" });
  });

  it("admits missing-price demand while rejecting only structurally invalid products", async () => {
    const dependencies = makeDependencies();
    dependencies.pricing.getProductCommercialViews.mockResolvedValue([
      commercial("product-1", null, 5),
      commercial("product-2", 20, 0),
    ]);
    dependencies.repository.getReorderSource.mockResolvedValue({
      ...source(),
      lines: [
        source().lines[0],
        { ...source().lines[1], currentIsActive: false },
        { ...source().lines[0], lineId: "line-3", productId: "product-3", currentExternalProductRef: "invalid" },
      ],
    });

    const result = await dependencies.service.preview("user-1", ORDER_ID);

    expect(result.lines.map((line) => line.status)).toEqual(["missing_price", "unavailable", "review_required"]);
    expect(result.lines.map((line) => line.canSelect)).toEqual([true, false, false]);
  });

  it("marks stale current prices for review without excluding them from conversion", async () => {
    const dependencies = makeDependencies();
    const value = source();
    value.lines[0].lineId = "11111111-1111-4111-8111-111111111111";
    dependencies.repository.getReorderSource.mockResolvedValue(value);
    dependencies.pricing.getProductCommercialViews.mockResolvedValue([{ ...commercial("product-1", 10, 5), partnerPrice: { amount: 10, currencyCode: "USD", formattedAmount: "$10.00", lastUpdatedAt: "2026-01-01T00:00:00Z" } }]);

    const preview = await dependencies.service.preview("user-1", ORDER_ID);
    const conversion = await dependencies.service.addSelectedToCart("user-1", {
      orderId: ORDER_ID,
      requestKey: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      expectedCartId: null,
      lines: [{ lineId: value.lines[0].lineId, quantity: 1, confirmationToken: preview.lines[0].confirmationToken }],
    });

    expect(preview.lines[0]).toMatchObject({ status: "review_required", canSelect: true });
    expect(conversion).toMatchObject({ cartId: "cart-1", skipped: 0, attention: 1 });
    expect(dependencies.cart.mergeOrderReorderItems).toHaveBeenCalledWith(expect.objectContaining({
      orderId: ORDER_ID,
      items: [{ lineId: value.lines[0].lineId, productId: "product-1", quantity: 1 }],
    }));
  });

  it("denies a source order outside the active company", async () => {
    const dependencies = makeDependencies();
    dependencies.repository.getReorderSource.mockResolvedValue({ ...source(), companyId: "other-company" });

    await expect(dependencies.service.preview("user-1", ORDER_ID)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("bounds current commerce reads and deduplicates repeated historical product IDs", async () => {
    const { service, repository, pricing } = makeDependencies();
    const lines = Array.from({ length: 150 }, (_, index) => line(`line-${index}`, `product-${index % 110}`, 1));
    repository.getReorderSource.mockResolvedValue({ ...source(), lines });
    const preview = await service.preview("user-1", ORDER_ID);
    expect(preview.lines).toHaveLength(150);
    expect(repository.getReorderSource).toHaveBeenCalledOnce();
    expect(pricing.getAuthoritativeOrderPricing.mock.calls.map(([, ids]) => ids.length)).toEqual([100, 10]);
  });
});

describe("repeat order to Live Commerce Selection", () => {
  it("loads only bounded completed-order summaries for the active company", async () => {
    const dependencies = makeDependencies();
    dependencies.repository.listRecentRepeatableOrders.mockResolvedValue([{
      id: ORDER_ID,
      orderNumber: "NSUU-001",
      documentDate: "2026-08-12T00:00:00Z",
      positionCount: 2,
      totalUnitCount: 5,
    }]);

    const result = await dependencies.service.listRecentRepeatableOrders("user-1", 3);

    expect(dependencies.repository.listRecentRepeatableOrders).toHaveBeenCalledWith({ companyId: "company-1", limit: 3 });
    expect(dependencies.permission.ensurePermission).toHaveBeenCalledWith("user-1", "company-1", "orders.view");
    expect(dependencies.permission.ensurePermission).toHaveBeenCalledWith("user-1", "company-1", "catalog.view");
    expect(result[0]).toMatchObject({ orderLabel: "№ NSUU-001", productCount: 2, unitCount: 5 });
  });

  it("classifies current truth per line without exposing historical prices", async () => {
    const dependencies = makeDependencies();
    const value = source();
    value.lines.push({ ...value.lines[0], lineId: "line-3", productId: "product-3", currentIsActive: false });
    value.lines.push({ ...value.lines[0], lineId: "line-4", productId: "product-4" });
    dependencies.repository.getRepeatOrderSelectionSource.mockResolvedValue(value);
    dependencies.pricing.getProductCommercialViews.mockResolvedValue([
      commercial("product-1", 10, 5),
      commercial("product-2", 20, 0),
      commercial("product-3", 30, 5),
      commercial("product-4", null, 5),
    ]);

    const result = await dependencies.service.previewForSelection("user-1", ORDER_ID);

    expect(result.lines.map((line) => line.status)).toEqual(["READY", "UNAVAILABLE", "PRODUCT_INACTIVE", "PRICE_UNAVAILABLE"]);
    expect(result).toMatchObject({ readyCount: 1, attentionCount: 3 });
    expect(JSON.stringify(result)).not.toContain("historicalUnitPrice");
  });

  it("re-resolves one bounded batch and retains zero-stock demand", async () => {
    const dependencies = makeDependencies();
    const value = source();
    value.lines[0].lineId = "11111111-1111-4111-8111-111111111111";
    value.lines[1].lineId = "22222222-2222-4222-8222-222222222222";
    dependencies.repository.getRepeatOrderSelectionSource.mockResolvedValue(value);
    const authoritative = vi.fn().mockResolvedValue([
      commercial("product-1", 10, 5),
      commercial("product-2", 20, 0),
    ]);
    dependencies.pricing.getAuthoritativeProductCommercialViews = authoritative;

    const result = await dependencies.service.prepareSelection("user-1", {
      orderId: ORDER_ID,
      lines: [
        { lineId: value.lines[0].lineId, quantity: 4 },
        { lineId: value.lines[1].lineId, quantity: 2 },
      ],
    });

    expect(authoritative).toHaveBeenCalledOnce();
    expect(authoritative).toHaveBeenCalledWith("user-1", ["product-1", "product-2"]);
    expect(result).toMatchObject({ readyCount: 2, attentionCount: 0 });
    expect(result.items).toEqual([
      expect.objectContaining({ product: expect.objectContaining({ id: "product-1" }), quantity: 4 }),
      expect.objectContaining({ product: expect.objectContaining({ id: "product-2" }), quantity: 2 }),
    ]);
    expect(dependencies.cart.mergeOrderReorderItems).not.toHaveBeenCalled();
  });

  it.each([5, 20, 50])("keeps a %i-line selection to one source read and one commercial read", async (lineCount) => {
    const dependencies = makeDependencies();
    const lines = Array.from({ length: lineCount }, (_, index) => {
      const sequence = (index + 1).toString(16).padStart(12, "0");
      return {
        ...line(`11111111-1111-4111-8111-${sequence}`, `product-${index + 1}`, index + 1),
        lineNumber: index + 1,
        currentSku: `SKU-${index + 1}`,
        currentSlug: `camera-${index + 1}`,
      };
    });
    dependencies.repository.getRepeatOrderSelectionSource.mockResolvedValue({ ...source(), lines });
    const authoritative = vi.fn().mockResolvedValue(
      lines.map((item) => commercial(item.productId, 10, 100)),
    );
    dependencies.pricing.getAuthoritativeProductCommercialViews = authoritative;

    const result = await dependencies.service.prepareSelection("user-1", {
      orderId: ORDER_ID,
      lines: lines.map((item) => ({ lineId: item.lineId, quantity: item.historicalQuantity })),
    });

    expect(dependencies.repository.getRepeatOrderSelectionSource).toHaveBeenCalledOnce();
    expect(authoritative).toHaveBeenCalledOnce();
    expect(authoritative).toHaveBeenCalledWith("user-1", lines.map((item) => item.productId));
    expect(result.items).toHaveLength(lineCount);
    expect(result).toMatchObject({ readyCount: lineCount, attentionCount: 0 });
    expect(dependencies.cart.mergeOrderReorderItems).not.toHaveBeenCalled();
  });
});

describe("quick reorder commercial difference", () => {
  it.each([
    [10, 12, "increased", 2, 20],
    [10, 8, "decreased", -2, -20],
    [10, 10, "unchanged", 0, 0],
  ] as const)("classifies %s to %s as %s", (historical, current, kind, absolute, percent) => {
    expect(compareQuickReorderPrices(historical, "USD", current, "USD")).toMatchObject({
      kind,
      absoluteDifference: absolute,
      percentageDifference: percent,
    });
  });

  it("does not compare different currencies or mutate either source value", () => {
    const historical = 10;
    const current = 180;
    expect(compareQuickReorderPrices(historical, "USD", current, "MDL")).toMatchObject({
      kind: "unavailable",
      label: "Сравнение цены недоступно",
    });
    expect(historical).toBe(10);
    expect(current).toBe(180);
  });
});

describe("QuickReorderService confirmed cart conversion", () => {
  const requestKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const expectedCartId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const lineIds = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  async function prepared() {
    const deps = makeDependencies();
    const value = source();
    value.lines.forEach((item, index) => { item.lineId = lineIds[index]; });
    deps.repository.getReorderSource.mockResolvedValue(value);
    deps.cart.mergeOrderReorderItems.mockResolvedValue({
      cartId: expectedCartId, repeated: false, addedProductIds: ["product-1"], updatedProductIds: ["product-2"], totalUnitCount: 12,
    });
    const preview = await deps.service.preview("user-1", ORDER_ID);
    const lines = preview.lines.map(({ lineId, historicalQuantity: quantity, confirmationToken }) => ({ lineId, quantity, confirmationToken }));
    return { ...deps, value, input: { orderId: ORDER_ID, requestKey, expectedCartId, lines } };
  }

  it("rechecks the entire order in one commercial batch and merges only product identities and quantities", async () => {
    const { service, input, pricing, permission, cart } = await prepared();
    const result = await service.addSelectedToCart("user-1", input);
    expect(pricing.getAuthoritativeOrderPricing).toHaveBeenCalledTimes(2);
    expect(pricing.getAuthoritativeOrderPricing).toHaveBeenLastCalledWith("user-1", ["product-1", "product-2"]);
    expect(permission.ensurePermission).toHaveBeenCalledWith("user-1", "company-1", "cart.manage");
    expect(permission.ensurePermission).toHaveBeenCalledWith("user-1", "company-1", "orders.manage");
    expect(cart.mergeOrderReorderItems).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      orderId: ORDER_ID, expectedCartId, requestKey,
      requestFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      items: [{ lineId: lineIds[0], productId: "product-1", quantity: 3 }, { lineId: lineIds[1], productId: "product-2", quantity: 2 }],
    }));
    expect(result).toMatchObject({ added: 1, updated: 1, attention: 1, totalUnitCount: 12 });
    expect(result.items[1]).toMatchObject({ result: "updated", requiresAttention: true });
  });

  it("enriches only requested lines and flags edited demand exceeding stock", async () => {
    const { service, pricing, input, cart } = await prepared();
    const preview = await service.preview("user-1", ORDER_ID, [lineIds[0]]);
    expect(preview.lines).toHaveLength(1);
    expect(pricing.getAuthoritativeOrderPricing).toHaveBeenLastCalledWith("user-1", ["product-1"]);
    const result = await service.addSelectedToCart("user-1", { ...input, lines: [{ ...input.lines[0], quantity: 6 }] });
    expect(cart.mergeOrderReorderItems).toHaveBeenCalledWith(expect.objectContaining({
      items: [{ lineId: lineIds[0], productId: "product-1", quantity: 6 }],
    }));
    expect(result.items[0].requiresAttention).toBe(true);
  });

  it.each(["stock", "price", "inactive", "identity", "tamper"])("requires a new confirmation after a %s change", async (change) => {
    const { service, value, pricing, input, cart } = await prepared();
    if (change === "stock") pricing.getProductCommercialViews.mockResolvedValue([commercial("product-1", 10, 1)]);
    if (change === "price") pricing.getProductCommercialViews.mockResolvedValue([commercial("product-1", 12, 5)]);
    if (change === "inactive") value.lines[0].currentIsActive = false;
    if (change === "identity") value.lines[0].currentExternalProductRef = lineIds[1];
    if (change === "tamper") input.lines[0].confirmationToken = "0".repeat(64);
    await expect(service.addSelectedToCart("user-1", input)).rejects.toMatchObject({ code: "REORDER_PREVIEW_CHANGED" });
    expect(cart.mergeOrderReorderItems).not.toHaveBeenCalled();
  });

  it("rejects cross-company, unknown, duplicate and fractional selections before mutation", async () => {
    const { service, value, input, cart } = await prepared();
    for (const lines of [
      [{ ...input.lines[0], lineId: requestKey }], [input.lines[0], input.lines[0]], [{ ...input.lines[0], quantity: 1.5 }],
    ]) await expect(service.addSelectedToCart("user-1", { ...input, lines })).rejects.toThrow();
    value.companyId = "other-company";
    await expect(service.addSelectedToCart("user-1", input)).rejects.toBeInstanceOf(NotFoundError);
    expect(cart.mergeOrderReorderItems).not.toHaveBeenCalled();
  });

  it("retains the request key and fingerprint on retry and recognizes separate purchases", async () => {
    const { service, input, cart } = await prepared();
    await service.addSelectedToCart("user-1", input);
    cart.mergeOrderReorderItems.mockResolvedValueOnce({
      cartId: expectedCartId, repeated: true, addedProductIds: ["product-1"], updatedProductIds: ["product-2"],
    });
    const replay = await service.addSelectedToCart("user-1", input);
    expect(replay.repeated).toBe(true);
    expect(replay).not.toHaveProperty("totalUnitCount");
    expect(cart.mergeOrderReorderItems.mock.calls[0]).toEqual(cart.mergeOrderReorderItems.mock.calls[1]);
    await service.addSelectedToCart("user-1", { ...input, requestKey: ORDER_ID });
    expect(cart.mergeOrderReorderItems.mock.calls[2][0].requestKey).toBe(ORDER_ID);
  });

  it.each(["hidden", "retail_only"])("does not expose partner pricing in %s mode", async (commercialMode) => {
    const { service, pricing } = await prepared();
    pricing.getAuthoritativeOrderPricing.mockResolvedValue({ commercialMode, views: [commercial("product-1", 10, 5)] });
    const result = await service.preview("user-1", ORDER_ID);
    expect(result.lines[0]).not.toHaveProperty("historicalUnitPrice");
    expect(result.lines[0]).not.toHaveProperty("currentUnitPrice");
    expect(result.lines[0]).not.toHaveProperty("priceDifference");
  });
});

function makeDependencies() {
  const repository = {
    getReorderSource: vi.fn().mockResolvedValue(source()),
    getRepeatOrderSelectionSource: vi.fn().mockResolvedValue(source()),
    listRecentRepeatableOrders: vi.fn().mockResolvedValue([]),
  } as unknown as PartnerOrderHistoryRepository & {
    getReorderSource: ReturnType<typeof vi.fn>;
    getRepeatOrderSelectionSource: ReturnType<typeof vi.fn>;
    listRecentRepeatableOrders: ReturnType<typeof vi.fn>;
  };
  const companyAccess = {
    getOwnMemberships: vi.fn().mockResolvedValue([{ companyId: "company-1", status: "active" }]),
    getActiveCompanyContext: vi.fn().mockResolvedValue({ company: { id: "company-1" } }),
  };
  const permission = { ensurePermission: vi.fn().mockResolvedValue(undefined) };
  const getProductCommercialViews = vi.fn().mockResolvedValue([
    commercial("product-1", 10, 5),
    commercial("product-2", 20, 0),
  ]);
  const pricing = {
    getProductCommercialViews,
    getAuthoritativeOrderPricing: vi.fn(async (userId: string, ids: string[]) => ({
      commercialMode: "full", views: await getProductCommercialViews(userId, ids),
    })),
    getAuthoritativeProductCommercialViews: undefined as ReturnType<typeof vi.fn> | undefined,
  };
  const cart = {
    mergeOrderReorderItems: vi.fn().mockResolvedValue({ cartId: "cart-1", repeated: false, addedProductIds: ["product-1"], updatedProductIds: [] }),
  };
  const service = new QuickReorderService(repository, companyAccess as never, permission as never, pricing as never, cart as never);
  return { service, repository, permission, pricing, cart };
}

function source() {
  return {
    orderId: ORDER_ID,
    companyId: "company-1",
    orderNumber: "NSUU-001",
    orderCurrencyCode: "USD",
    lines: [line("line-1", "product-1", 3), line("line-2", "product-2", 2)],
  };
}

function line(lineId: string, productId: string, quantity: number) {
  return {
    lineId, lineNumber: 1, productId,
    historicalExternalProductRef: "11111111-1111-1111-1111-111111111111",
    historicalProductName: "Camera", historicalSku: "SKU-1", historicalQuantity: quantity,
    historicalUnitPrice: 8, historicalCurrencyCode: "USD", productExists: true,
    currentExternalProductRef: "11111111-1111-1111-1111-111111111111",
    currentName: "Camera", currentSku: "SKU-1", currentSlug: "camera", currentImageUrl: null,
    currentCategoryId: "category-1", currentIsActive: true, currentIsVisible: true,
  };
}

function commercial(productId: string, amount: number | null, stock: number) {
  return {
    productId,
    partnerPrice: amount === null ? null : { amount, currencyCode: "USD", formattedAmount: `$${amount.toFixed(2)}`, lastUpdatedAt: new Date().toISOString() },
    partnerCheckoutPriceMdl: amount === null ? null : { amount, currencyCode: "MDL", formattedAmount: `${amount} MDL` },
    retailPrice: null,
    stock: { exactAvailableQuantity: stock, expectedArrival: null },
    isDemoData: false,
  };
}
