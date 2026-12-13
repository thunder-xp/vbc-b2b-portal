import { describe, expect, it, vi } from "vitest";

import { DomainConflictError, InvalidStateError } from "../../../access-control/services";
import type { CartRepository } from "../../repositories";
import { OrderRepositoryError } from "../../repositories/order.repository";
import { DefaultCartService } from "../cart.service";

describe("DefaultCartService", () => {
  const projectId = "8dfc3488-0067-4726-b58b-509c283b3082";
  const lineId = "c4104f15-8c68-403a-8811-6558fd0812fd";

  it("loads the selector from one authorized aggregate without fetching lines or prices", async () => {
    const { service, repository, permissionService, pricingService } = makeDependencies();
    await expect(service.getWorkspace("user-1")).resolves.toEqual({ activeCartId: null, carts: [] });
    expect(permissionService.ensurePermission).toHaveBeenCalledWith("user-1", "company-1", "orders.manage");
    expect(repository.getWorkspace).toHaveBeenCalledExactlyOnceWith("company-1");
    expect(repository.listItems).not.toHaveBeenCalled();
    expect(pricingService.getProductCommercialViews).not.toHaveBeenCalled();
  });

  it("scopes management and transfers to the authenticated company's cart", async () => {
    const { service, repository } = makeDependencies();
    await service.changeProject("user-1", { operation: "create", name: "  Obiect 1  " });
    expect(repository.changeProject).toHaveBeenCalledWith("company-1", { operation: "create", name: "Obiect 1" });
    await service.transferItem("user-1", lineId, projectId, "copy");
    expect(repository.transferItem).toHaveBeenCalledWith("company-1", lineId, projectId, "copy");
    expect(repository.getWorkspace).toHaveBeenCalledTimes(2);
  });

  it("reuses the authorized company for cart visibility without resolving membership twice", async () => {
    const { service, pricingService } = makeDependencies();
    const visibility = vi.fn().mockResolvedValue({ mode: "retail_only", canViewPartnerTotals: false });
    Object.assign(pricingService, { getCommercialVisibilityForCompany: visibility, getCommercialVisibility: vi.fn() });
    const cart = await service.getCart("user-1");
    expect(visibility).toHaveBeenCalledExactlyOnceWith("user-1", "company-1");
    expect(pricingService.getCommercialVisibility).not.toHaveBeenCalled();
    expect(cart.commercialMode).toBe("retail_only");
    expect(cart).not.toHaveProperty("total");
  });

  it("denies workspace reads and mutations before data access for unauthorized users", async () => {
    const { service, repository, permissionService } = makeDependencies();
    permissionService.ensurePermission.mockRejectedValue(new Error("Denied"));
    await expect(service.getWorkspace("user-1")).rejects.toThrow("Denied");
    await expect(service.changeProject("user-1", { operation: "select", cartId: projectId })).rejects.toThrow("Denied");
    await expect(service.transferItem("user-1", lineId, projectId, "move")).rejects.toThrow("Denied");
    expect(repository.changeProject).not.toHaveBeenCalled();
    expect(repository.getWorkspace).not.toHaveBeenCalled();
    expect(repository.transferItem).not.toHaveBeenCalled();
  });

  it.each([" ", "a\nb", "a".repeat(81)])("rejects invalid project names %j before persistence", async (name) => {
    const { service, repository } = makeDependencies();
    await expect(service.changeProject("user-1", { operation: "rename", name, cartId: projectId })).rejects.toBeInstanceOf(InvalidStateError);
    expect(repository.changeProject).not.toHaveBeenCalled();
  });

  it("rejects untrusted archive confirmations and transfer modes", async () => {
    const { service, repository } = makeDependencies();
    await expect(service.changeProject("user-1", { operation: "archive", cartId: projectId, confirmNonEmpty: "false" as never })).rejects.toBeInstanceOf(InvalidStateError);
    await expect(service.transferItem("user-1", lineId, projectId, "drop" as never)).rejects.toBeInstanceOf(InvalidStateError);
    expect(repository.changeProject).not.toHaveBeenCalled();
    expect(repository.transferItem).not.toHaveBeenCalled();
  });

  it("pins both quick add and selections to the captured cart and never retries into another", async () => {
    const { service, repository } = makeDependencies();
    repository.addItem.mockRejectedValue(new OrderRepositoryError("PT409"));
    repository.addItems.mockRejectedValue(new OrderRepositoryError("PT409"));
    await expect(service.addItem("user-1", "product-1", 2, projectId)).rejects.toMatchObject({ code: "CART_CONTEXT_CHANGED" });
    await expect(service.addItems("user-1", [{ productId: "product-1", quantity: 1, snapshotPartnerPrice: 12 }], projectId))
      .rejects.toMatchObject({ code: "CART_CONTEXT_CHANGED" });
    expect(repository.addItem).toHaveBeenCalledExactlyOnceWith("company-1", "product-1", 2, projectId);
    expect(repository.addItems).toHaveBeenCalledExactlyOnceWith("company-1", [{ productId: "product-1", quantity: 1 }], projectId);
  });

  it("projects and totals same-SKU contexts by exact cart line without collapsing quantities", async () => {
    const dependencies = makeDependencies();
    const standard = { id: "standard-line", cartId: "cart-1", productId: "product-1", quantity: 2, createdAt: "2026-01-01", updatedAt: "2026-01-01" };
    dependencies.repository.listItems.mockResolvedValue([standard, { ...standard, id: "campaign-line", quantity: 1 }]);
    const view = (id: string, amount: number, context: object | null) => ({ cartItemId: id, productId: "product-1", campaignContext: context,
      partnerPrice: { amount, currencyCode: "USD" }, partnerCheckoutPriceMdl: { amount: id === "standard-line" ? 166 : 149, currencyCode: "MDL" },
      partnerPriceMdl: { amount: id === "standard-line" ? 162 : 145, currencyCode: "MDL" }, stock: { exactAvailableQuantity: 100 } });
    dependencies.pricingService.getProductCommercialViews.mockResolvedValue([
      view("standard-line", 9.21, null), view("campaign-line", 8.25, { campaignId: "offer", eligible: true }),
    ]);
    const cart = await dependencies.service.getCart("user-1");
    expect(cart.lines).toHaveLength(2);
    expect(cart.lines[0]).toMatchObject({ id: "standard-line", quantity: 2, campaignContext: null });
    expect(cart.lines[1]).toMatchObject({ id: "campaign-line", quantity: 1, campaignContext: { campaignId: "offer" } });
    expect(cart.lines[0]?.partnerLineTotal).toContain("332");
    expect(cart.lines[1]?.partnerLineTotal).toContain("149");
    expect(cart.total).toContain("481");
    expect(cart.totalUnitCount).toBe(3);
    expect(dependencies.catalogService.getProductsByIds).toHaveBeenCalledOnce();
    expect(dependencies.pricingService.getProductCommercialViews).toHaveBeenCalledOnce();
  });

  it("normalizes mixed cart contexts into one governed estimate line per product", async () => {
    const dependencies = makeDependencies();
    const row = { id: "standard-p1", cartId: "cart-1", productId: "product-1", quantity: 2, createdAt: "2026-01-01", updatedAt: "2026-01-01" };
    dependencies.repository.listItems.mockResolvedValue([
      row,
      { ...row, id: "campaign-p1", quantity: 1 },
      { ...row, id: "standard-p2", productId: "product-2", quantity: 4 },
      { ...row, id: "campaign-p2", productId: "product-2", quantity: 2 },
    ]);
    dependencies.catalogService.getProductsByIds.mockResolvedValue([
      { id: "product-1", slug: "camera", name: "Camera", sku: "SKU-1", imageUrl: null },
      { id: "product-2", slug: "recorder", name: "Recorder", sku: "SKU-2", imageUrl: null },
    ]);
    dependencies.pricingService.getAuthoritativeProductCommercialViews = vi.fn().mockResolvedValue([
      { productId: "product-1", partnerPrice: { amount: 9.21, currencyCode: "USD", lastUpdatedAt: "2026-10-06T10:00:00Z" } },
      { productId: "product-2", partnerPrice: { amount: 15.5, currencyCode: "USD", lastUpdatedAt: "2026-10-06T10:00:00Z" } },
    ]);

    const source = await dependencies.service.getEstimateSource("user-1");

    expect(source.lines).toEqual([
      expect.objectContaining({ productId: "product-1", quantity: 3, partnerPrice: 9.21 }),
      expect.objectContaining({ productId: "product-2", quantity: 6, partnerPrice: 15.5 }),
    ]);
    expect(dependencies.catalogService.getProductsByIds).toHaveBeenCalledWith("user-1", ["product-1", "product-2"]);
    expect(dependencies.pricingService.getAuthoritativeProductCommercialViews).toHaveBeenCalledWith("user-1", ["product-1", "product-2"]);
    expect(dependencies.pricingService.getProductCommercialViews).not.toHaveBeenCalled();
  });

  it("reads only the selected owned project without changing the active cart", async () => {
    const { service, repository } = makeDependencies();
    const cartId = "22222222-2222-4222-8222-222222222222";
    repository.getWorkspace.mockResolvedValue({ activeCartId: "cart-1", carts: [{ id: cartId, submitting: false }] });
    await expect(service.getEstimateSource("user-1", cartId)).resolves.toMatchObject({ cartId });
    expect(repository.listItems).toHaveBeenCalledWith(cartId);
    expect(repository.changeProject).not.toHaveBeenCalled();
    expect(repository.findActive).not.toHaveBeenCalled();
    await expect(service.getEstimateSource("user-1", "33333333-3333-4333-8333-333333333333")).rejects.toBeInstanceOf(InvalidStateError);
    repository.getWorkspace.mockResolvedValue({ activeCartId: cartId, carts: [{ id: cartId, submitting: true }] });
    await expect(service.getEstimateSource("user-1", cartId)).rejects.toBeInstanceOf(InvalidStateError);
    expect(repository.listItems).toHaveBeenCalledOnce();
  });

  it("fails closed when an estimate source contains a product outside the active catalog", async () => {
    const dependencies = makeDependencies();
    dependencies.catalogService.getProductsByIds.mockResolvedValue([]);

    await expect(dependencies.service.getEstimateSource("user-1")).rejects.toMatchObject({
      name: "NotFoundError",
    });
  });

  it("preserves empty and unavailable cart failures at the estimate boundary", async () => {
    const empty = makeDependencies();
    empty.repository.listItems.mockResolvedValue([]);
    await expect(empty.service.getEstimateSource("user-1")).rejects.toBeInstanceOf(InvalidStateError);

    const unavailable = makeDependencies();
    unavailable.repository.findActive.mockResolvedValue({
      id: "cart-1", companyId: "company-1", createdBy: "user-1", status: "submitting",
      intentVersion: 7, createdAt: "2026-01-01", updatedAt: "2026-01-01",
    });
    await expect(unavailable.service.getEstimateSource("user-1")).rejects.toBeInstanceOf(InvalidStateError);
  });
  it("adds an accessible catalog product through the scoped repository", async () => {
    const dependencies = makeDependencies();
    await expect(dependencies.service.addItem("user-1", " product-1 ", 2)).resolves.toBe(2);
    expect(dependencies.repository.addItem).toHaveBeenCalledWith("company-1", "product-1", 2, null);
    expect(dependencies.permissionService.ensurePermission).toHaveBeenCalledWith("user-1", "company-1", "orders.manage");
    expect(dependencies.repository.getActiveItemCount).toHaveBeenCalledWith("company-1");
  });

  it.each([0, -1, 1.5, 10000])("rejects invalid quantity %s", async (quantity) => {
    const { service, repository } = makeDependencies();
    await expect(service.addItem("user-1", "product-1", quantity)).rejects.toBeInstanceOf(InvalidStateError);
    expect(repository.addItem).not.toHaveBeenCalled();
  });

  it("merges a working selection with one catalog read, one commercial read, and one Cart RPC", async () => {
    const dependencies = makeDependencies();
    const result = await dependencies.service.addItems("user-1", [
      { productId: "product-1", quantity: 2, snapshotPartnerPrice: 9 },
      { productId: "product-1", quantity: 3, snapshotPartnerPrice: 9 },
    ]);
    expect(dependencies.catalogService.getProductOrderIdentities).toHaveBeenCalledOnce();
    expect(dependencies.pricingService.getProductCommercialViews).toHaveBeenCalledOnce();
    expect(dependencies.repository.addItems).toHaveBeenCalledWith("company-1", [{ productId: "product-1", quantity: 5 }], null);
    expect(result).toMatchObject({ cartId: "cart-1", added: 1, updated: 0, priceChanged: 1, missingPrice: 0, totalUnitCount: 2 });
  });

  it("uses one bulk catalog read and one bulk commercial read for cart totals", async () => {
    const dependencies = makeDependencies();
    const cart = await dependencies.service.getCart("user-1");
    expect(dependencies.catalogService.getProductsByIds).toHaveBeenCalledOnce();
    expect(dependencies.pricingService.getProductCommercialViews).toHaveBeenCalledOnce();
    expect(cart.lines[0]).toMatchObject({ quantity: 2, availableStock: 5, availabilityGroup: "available", imageUrl: "https://example.test/camera-thumb.jpg" });
    expect(cart.lines[0]?.partnerLineTotal).toContain("350,00");
    expect(cart.total).toContain("350,00");
    expect(cart.lines[0]?.partnerUnitPrice).toContain("175");
    expect(cart.lines[0]?.onlineLineTotal).toContain("330,00");
    expect(cart.onlineTotal).toContain("330,00");
    expect(cart.onlineSavings).toContain("20");
    expect(cart.pricingMode).toBe("rate_999_default");
    expect(cart.paymentIntent).toBe("pay_later");
    expect(cart.positionCount).toBe(1);
    expect(cart.totalUnitCount).toBe(2);
    expect(dependencies.repository.findReconciliationLock).not.toHaveBeenCalled();
  });

  it("projects a submitting cart reconciliation lock without changing its lines", async () => {
    const dependencies = makeDependencies();
    dependencies.repository.findActive.mockResolvedValueOnce({
      id: "cart-1", companyId: "company-1", createdBy: "user-1", status: "submitting",
      intentVersion: 7, createdAt: "2026-08-25T09:56:00Z", updatedAt: "2026-08-25T09:56:00Z",
    });
    dependencies.repository.findReconciliationLock.mockResolvedValueOnce({
      orderId: "order-1", correlationId: "correlation-1",
      startedAt: "2026-08-25T09:56:00Z", lastAttemptAt: null, attemptCount: 0,
    });

    const cart = await dependencies.service.getCart("user-1");

    expect(cart.lines).toHaveLength(1);
    expect(cart.reconciliationLock).toMatchObject({ correlationId: "correlation-1", attemptCount: 0 });
    expect(dependencies.repository.findReconciliationLock).toHaveBeenCalledOnce();
  });

  it("returns a stable domain conflict when a locked cart mutation is attempted", async () => {
    const dependencies = makeDependencies();
    dependencies.repository.removeItem.mockRejectedValueOnce(new Error("not active"));
    dependencies.repository.findReconciliationLockForItem.mockResolvedValueOnce({
      orderId: "order-1", correlationId: "correlation-1",
      startedAt: "2026-08-25T09:56:00Z", lastAttemptAt: null, attemptCount: 0,
    });

    await expect(dependencies.service.removeItem("user-1", "item-1")).rejects.toMatchObject({
      name: "DomainConflictError",
      code: "CART_RECONCILIATION_STALE",
      message: "correlation-1",
    } satisfies Partial<DomainConflictError>);
  });

  it("returns the authoritative aggregate after quantity and remove mutations", async () => {
    const dependencies = makeDependencies();
    dependencies.repository.getActiveItemCount.mockResolvedValueOnce(7).mockResolvedValueOnce(0);

    await expect(dependencies.service.updateQuantity("user-1", "item-1", 7)).resolves.toBe(7);
    await expect(dependencies.service.removeItem("user-1", "item-1")).resolves.toBe(0);

    expect(dependencies.repository.getActiveItemCount).toHaveBeenNthCalledWith(1, "company-1");
    expect(dependencies.repository.getActiveItemCount).toHaveBeenNthCalledWith(2, "company-1");
  });

  it("redacts partner prices and totals for a retail-only employee", async () => {
    const dependencies = makeDependencies();
    dependencies.pricingService.getCommercialVisibility = vi.fn().mockResolvedValue({
      mode: "retail_only",
      canViewPartnerPrice: false,
      canViewPartnerTotals: false,
      canViewRetailPrice: true,
    });
    dependencies.pricingService.getProductCommercialViews.mockResolvedValueOnce([{
      productId: "product-1",
      partnerPrice: null,
      retailPrice: { amount: 20, currencyCode: "MDL", formattedAmount: "20,00 MDL" },
      stock: { exactAvailableQuantity: 5, expectedArrival: null },
    }]);

    const cart = await dependencies.service.getCart("user-1");

    expect(cart.commercialMode).toBe("retail_only");
    expect(cart).not.toHaveProperty("total");
    expect(cart.lines[0]).not.toHaveProperty("partnerUnitPrice");
    expect(cart.lines[0]).not.toHaveProperty("partnerLineTotal");
    expect(cart.retailReferenceTotal).toContain("40,00");
    expect(JSON.stringify(cart)).not.toContain("10.00");
  });

  it("preserves unknown stock as null instead of converting it to zero", async () => {
    const dependencies = makeDependencies();
    dependencies.pricingService.getProductCommercialViews.mockResolvedValueOnce([{
      productId: "product-1",
      partnerPrice: null,
      retailPrice: null,
      stock: null,
    }]);

    const cart = await dependencies.service.getCart("user-1");

    expect(cart.lines[0]).toMatchObject({
      availableStock: null,
      retailUnitPrice: null,
      availabilityGroup: "confirmation",
    });
    expect(cart.lines[0]).not.toHaveProperty("partnerUnitPrice");
  });

  it("renders retained Estimate identity when a cart product is no longer catalog-visible", async () => {
    const dependencies = makeDependencies();
    dependencies.repository.listItems.mockResolvedValueOnce([{
      id: "item-1",
      cartId: "cart-1",
      productId: "product-1",
      quantity: 2,
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
      retainedProduct: { name: "Retained camera", sku: "SKU-OLD", slug: "retained-camera", imageUrl: null },
    }]);
    dependencies.catalogService.getProductsByIds.mockResolvedValueOnce([]);

    const cart = await dependencies.service.getCart("user-1");

    expect(cart.lines).toEqual([expect.objectContaining({
      productName: "Retained camera",
      sku: "SKU-OLD",
      quantity: 2,
      availableStock: 0,
      catalogVisible: false,
      partnerUnitPrice: "175 MDL",
    })]);
    expect(cart.positionCount).toBe(1);
    expect(cart.totalUnitCount).toBe(2);
  });

  it("loads the sidebar badge through the lightweight aggregate only", async () => {
    const dependencies = makeDependencies();

    await expect(dependencies.service.getItemCount("user-1")).resolves.toBe(2);

    expect(dependencies.repository.getActiveItemCount).toHaveBeenCalledWith("company-1");
    expect(dependencies.repository.findActive).not.toHaveBeenCalled();
    expect(dependencies.repository.listItems).not.toHaveBeenCalled();
    expect(dependencies.catalogService.getProductsByIds).not.toHaveBeenCalled();
    expect(dependencies.pricingService.getProductCommercialViews).not.toHaveBeenCalled();
  });

  it("loads quick-order quantities without product, pricing, or checkout reads", async () => {
    const dependencies = makeDependencies();

    await expect(dependencies.service.getQuickOrderState("user-1")).resolves.toEqual({
      productQuantities: { "product-1": 2 },
      totalUnitCount: 2,
    });

    expect(dependencies.repository.findActive).toHaveBeenCalledOnce();
    expect(dependencies.repository.listItems).toHaveBeenCalledWith("cart-1");
    expect(dependencies.catalogService.getProductsByIds).not.toHaveBeenCalled();
    expect(dependencies.pricingService.getProductCommercialViews).not.toHaveBeenCalled();
  });

  it("returns the canonical checkout intent without commercial reads", async () => {
    const dependencies = makeDependencies();

    await expect(
      dependencies.service.getCheckoutIntent("user-1", "cart-1"),
    ).resolves.toEqual({ cartId: "cart-1", intentVersion: 7 });

    expect(dependencies.repository.listItems).not.toHaveBeenCalled();
    expect(dependencies.catalogService.getProductsByIds).not.toHaveBeenCalled();
    expect(
      dependencies.pricingService.getProductCommercialViews,
    ).not.toHaveBeenCalled();
  });

  it("keeps estimate line identities while resolving current price and stock in bounded batches", async () => {
    const dependencies = makeDependencies();
    const result = await dependencies.service.mergeEstimateProducts("user-1", {
      estimateId: "estimate-1", versionId: "version-1", expectedRevision: 3, requestKey: "request-1",
      lines: [{ lineId: "line-1", productId: "product-1", quantity: 2, snapshotPartnerPrice: 8 }, { lineId: "line-2", productId: "product-1", quantity: 3, snapshotPartnerPrice: 8 }],
    });
    expect(dependencies.catalogService.getProductsByIds).toHaveBeenCalledOnce();
    expect(dependencies.pricingService.getProductCommercialViews).toHaveBeenCalledOnce();
    expect(dependencies.repository.mergeEstimateProducts).toHaveBeenCalledWith(expect.objectContaining({ items: [
      expect.objectContaining({ lineId: "line-1", productId: "product-1", quantity: 2, currentPrice: 10, availableQuantity: 5, stockStatus: "FULLY_AVAILABLE" }),
      expect.objectContaining({ lineId: "line-2", productId: "product-1", quantity: 3, currentPrice: 10, availableQuantity: 3, stockStatus: "FULLY_AVAILABLE" }),
    ] }));
    expect(result).toMatchObject({ cartId: "cart-1", fullyAvailable: 2 });
  });

  it("allocates a shared stock balance once across duplicate product lines", async () => {
    const { service, pricingService } = makeDependencies();
    const lines = [4, 3, 1].map((quantity, index) => ({
      lineId: String(index), productId: "product-1", quantity, snapshotPartnerPrice: 4,
    }));
    await expect(service.previewEstimateProducts("user-1", lines)).resolves.toMatchObject([
      { availableQuantity: 5, stockStatus: "FULLY_AVAILABLE" },
      { availableQuantity: 1, stockStatus: "PARTIAL_STOCK" },
      { availableQuantity: 0, stockStatus: "OUT_OF_STOCK" },
    ]);
    expect(pricingService.getProductCommercialViews).toHaveBeenCalledOnce();
  });

  it.each([
    [8, "FULLY_AVAILABLE"],
    [3, "PARTIAL_STOCK"],
    [0, "OUT_OF_STOCK"],
    [null, "STOCK_UNKNOWN"],
  ] as const)("classifies current available quantity %s as %s", async (availableQuantity, stockStatus) => {
    const dependencies = makeDependencies();
    dependencies.pricingService.getProductCommercialViews.mockResolvedValue([{
      productId: "product-1",
      partnerPrice: { amount: 12, currencyCode: "USD" },
      stock: { exactAvailableQuantity: availableQuantity },
    }]);
    await dependencies.service.mergeEstimateProducts("user-1", {
      estimateId: "estimate-1", versionId: "version-1", expectedRevision: 3, requestKey: "request-1",
      lines: [{ lineId: "line-1", productId: "product-1", quantity: 5, snapshotPartnerPrice: 8 }],
    });
    expect(dependencies.repository.mergeEstimateProducts).toHaveBeenCalledWith(expect.objectContaining({
      items: [expect.objectContaining({ availableQuantity, stockStatus, currentPrice: 12, currencyCode: "USD" })],
    }));
  });

  it("keeps unavailable identity in the preview but prevents transfer after a catalog or pricing change", async () => {
    const dependencies = makeDependencies();
    const input = {
      estimateId: "estimate-1", versionId: "version-1", expectedRevision: 3, requestKey: "request-1",
      lines: [{ lineId: "line-1", productId: "product-1", quantity: 5, snapshotPartnerPrice: 8 }],
    };
    dependencies.pricingService.getProductCommercialViews.mockResolvedValue([]);
    await expect(dependencies.service.previewEstimateProducts("user-1", input.lines))
      .resolves.toMatchObject([{ classification: "PRICE_UNAVAILABLE", currentPrice: null }]);
    await expect(dependencies.service.mergeEstimateProducts("user-1", input)).rejects.toBeInstanceOf(InvalidStateError);
    dependencies.catalogService.getProductsByIds.mockResolvedValue([]);
    await expect(dependencies.service.previewEstimateProducts("user-1", input.lines))
      .resolves.toMatchObject([{ productId: "product-1", availableQuantity: 0, stockStatus: "NOT_STOCKED" }]);
    await expect(dependencies.service.mergeEstimateProducts("user-1", input)).rejects.toBeInstanceOf(InvalidStateError);
    expect(dependencies.repository.mergeEstimateProducts).not.toHaveBeenCalled();
  });
});

function makeDependencies() {
  const repository = {
    getWorkspace: vi.fn().mockResolvedValue({ activeCartId: null, carts: [] }),
    changeProject: vi.fn().mockResolvedValue(undefined),
    transferItem: vi.fn().mockResolvedValue(undefined),
    getActiveItemCount: vi.fn().mockResolvedValue(2),
    findActive: vi.fn().mockResolvedValue({ id: "cart-1", companyId: "company-1", createdBy: "user-1", status: "active", intentVersion: 7, createdAt: "2026-01-01", updatedAt: "2026-01-01" }),
    findReconciliationLock: vi.fn().mockResolvedValue(null),
    findReconciliationLockForItem: vi.fn().mockResolvedValue(null),
    listItems: vi.fn().mockResolvedValue([{ id: "item-1", cartId: "cart-1", productId: "product-1", quantity: 2, createdAt: "2026-01-01", updatedAt: "2026-01-01" }]),
    addItem: vi.fn(), addItems: vi.fn().mockResolvedValue({ cartId: "cart-1", added: 1, updated: 0 }), updateItemQuantity: vi.fn(), removeItem: vi.fn(), mergeEstimateProducts: vi.fn().mockResolvedValue({ cartId: "cart-1", totalLines: 2, catalogLines: 2, fullyAvailable: 2, partiallyAvailable: 0, unavailable: 0, stockUnknown: 0, externalLines: 0, changedPrice: 2, demandCaptured: 0, correlationId: "correlation-1", repeated: false }), mergeOrderReorderItems: vi.fn(),
  } satisfies CartRepository;
  const companyAccessService = {
    getOwnMemberships: vi.fn().mockResolvedValue([{ companyId: "company-1", status: "active" }]),
    getActiveCompanyContext: vi.fn().mockResolvedValue({ company: { id: "company-1" } }),
  };
  const permissionService = { ensurePermission: vi.fn().mockResolvedValue({ isAllowed: true }) };
  const catalogService = {
    getProductOrderIdentities: vi.fn().mockResolvedValue([{ id: "product-1" }]),
    getProductsByIds: vi.fn().mockResolvedValue([{ id: "product-1", slug: "camera", name: "Camera", sku: "SKU-1", imageUrl: "https://example.test/camera-thumb.jpg" }]),
  };
  const pricingService: {
    getProductCommercialViews: ReturnType<typeof vi.fn>;
    getAuthoritativeProductCommercialViews?: ReturnType<typeof vi.fn>;
    getCommercialVisibility?: ReturnType<typeof vi.fn>;
  } = { getProductCommercialViews: vi.fn().mockResolvedValue([{
    productId: "product-1",
    partnerPrice: { amount: 10, currencyCode: "USD", formattedAmount: "$10.00" },
    partnerPriceMdl: {
      amount: 165,
      currencyCode: "MDL",
      formattedAmount: "165 MDL",
      conversionEvidence: {
        sourceAmount: 10,
        sourceCurrencyCode: "USD",
        appliedRate: 16.5,
        rateId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        ratePurpose: "partner_price_usd_to_mdl",
        rateSourceType: "one_c_automatic",
        rateEffectiveAt: "2026-09-20T00:00:00.000Z",
        ratePublishedAt: "2026-09-20T10:00:00.000Z",
        resultingAmount: 165,
        resultingCurrencyCode: "MDL",
      },
    },
    partnerCheckoutPriceMdl: {
      amount: 175,
      currencyCode: "MDL",
      formattedAmount: "175 MDL",
      conversionEvidence: {
        sourceAmount: 10,
        sourceCurrencyCode: "USD",
        appliedRate: 17.5,
        rateId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        ratePurpose: "retail_price_usd_to_mdl",
        rateSourceType: "one_c_automatic",
        rateEffectiveAt: "2026-09-20T00:00:00.000Z",
        ratePublishedAt: "2026-09-20T10:00:00.000Z",
        resultingAmount: 175,
        resultingCurrencyCode: "MDL",
      },
    },
    stock: { exactAvailableQuantity: 5, expectedArrival: null },
  }]) };
  const service = new DefaultCartService(repository, companyAccessService as never, permissionService as never, catalogService as never, pricingService as never);
  return { service, repository, companyAccessService, permissionService, catalogService, pricingService };
}
