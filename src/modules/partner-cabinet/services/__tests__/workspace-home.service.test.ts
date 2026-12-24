import { describe, expect, it, vi } from "vitest";

import type { PricingInventoryService } from "../../../pricing-inventory";
import type { NotificationRepository } from "../../../notifications";
import type { DocumentRepository } from "../../../documents/repositories";
import { buildPaymentCalendar, financeBusinessDate } from "../../../finance/services/finance.service";
import type { CommercialFreshnessReadModel } from "../../repositories/commercial-freshness.repository";
import type {
  WorkspaceDashboardProjection,
  WorkspaceDashboardRepository,
  WorkspaceDashboardSelections,
} from "../../repositories/workspace-dashboard.repository";
import type { PartnerWorkspaceContextService } from "../workspace-context.service";
import { resolveWorkspaceCapabilities } from "../workspace-capability.service";
import { buildFinanceGuidance, buildQuickActions, DefaultWorkspaceHomeService, getPaymentCalendarWindow, mixDashboardDiscoveryCandidates } from "../workspace-home.service";

function guidanceFor(obligations: Parameters<typeof buildPaymentCalendar>[0]) {
  return buildFinanceGuidance(obligations, buildPaymentCalendar(obligations, 0, "2026-09-07T09:00:00Z", Date.now()));
}

describe("DefaultWorkspaceHomeService", () => {
  it("keeps in-window unpaid obligations primary and never lets paid crowd them out", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-07T10:00:00Z"));
    try {
      const unpaid = Array.from({ length: 24 }, (_, index) => ({
        id: `unpaid-${index}`,
        reconciliationStatus: "READY",
        paymentStatus: "OPEN",
        remainingAmount: "100",
        paidAmount: "0",
        currency: "MDL",
        dueDate: index === 0 ? "2026-08-01" : index === 1 ? "2026-09-07" : `2026-10-${String(index).padStart(2, "0")}`,
        settlementLastPaymentAt: null,
        orderNumber: `ORDER-${index}`,
      }));
      const rows = [
        ...unpaid,
        { ...unpaid[0], id: "outside-horizon", dueDate: "2026-01-01", orderNumber: "OUTSIDE" },
        { ...unpaid[0], id: "recent-paid", paymentStatus: "SETTLED", remainingAmount: "0", paidAmount: "50", settlementLastPaymentAt: "2026-06-01T00:00:00Z", orderNumber: "PAID" },
        { ...unpaid[0], id: "old-paid", paymentStatus: "SETTLED", remainingAmount: "0", paidAmount: "50", settlementLastPaymentAt: "2025-12-31T00:00:00Z", orderNumber: "OLD" },
      ];
      const result = guidanceFor(rows as never);
      expect(result.paymentGraph).toHaveLength(24);
      expect(result.paymentGraph.map((item) => item.id)).toContain("unpaid-0");
      expect(result.paymentGraph.map((item) => item.id)).toContain("unpaid-1");
      expect(result.paymentGraph.map((item) => item.id)).toContain("unpaid-23");
      expect(result.paymentGraph.map((item) => item.id)).not.toContain("outside-horizon");
      expect(result.paymentGraph.map((item) => item.id)).not.toContain("recent-paid");
      expect(result.paymentGraph.map((item) => item.id)).not.toContain("old-paid");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses paid rows inside the dynamic window only as secondary calendar fill", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-07T10:00:00Z"));
    try {
      const base = { reconciliationStatus: "READY", currency: "MDL", orderNumber: "ORDER" };
      const rows = [
        { ...base, id: "future", paymentStatus: "OPEN", remainingAmount: "100", paidAmount: "0", dueDate: "2026-12-01", settlementLastPaymentAt: null },
        { ...base, id: "recent-paid", paymentStatus: "SETTLED", remainingAmount: "0", paidAmount: "50", dueDate: "2026-01-01", settlementLastPaymentAt: "2026-09-01T00:00:00Z" },
        { ...base, id: "old-paid", paymentStatus: "SETTLED", remainingAmount: "0", paidAmount: "50", dueDate: "2025-12-31", settlementLastPaymentAt: "2025-12-31T00:00:00Z" },
      ];
      const result = guidanceFor(rows as never);
      expect(result.paymentGraph.map((item) => item.id)).toEqual(["future", "recent-paid"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["30 days", [30], "2026-10-07", "2026-06-09"],
    ["120 days", [120], "2027-01-05", "2026-09-07"],
    ["multiple future payments", [10, 30, 120], "2027-01-05", "2026-09-07"],
  ])("anchors the 120-day payment window to the latest %s payment", (_case, offsets, expectedEnd, expectedStart) => {
    const today = "2026-09-07";
    const rows = offsets.map((offset, index) => paymentObligation(`future-${index}`, addTestDays(today, offset), "100"));

    expect(getPaymentCalendarWindow(rows, today)).toEqual({
      rangeStart: expectedStart,
      rangeEnd: expectedEnd,
      today,
      latestRelevantPaymentDate: expectedEnd,
    });
  });

  it("ends at today when all relevant payments are overdue", () => {
    const today = "2026-09-07";

    expect(getPaymentCalendarWindow([
      paymentObligation("old", "2026-01-01", "100"),
      paymentObligation("recent", "2026-09-01", "100"),
    ], today)).toEqual({
      rangeStart: "2026-05-10",
      rangeEnd: today,
      today,
      latestRelevantPaymentDate: "2026-09-01",
    });
  });

  it("uses the trailing 120 days ending today when there are no payments", () => {
    expect(getPaymentCalendarWindow([], "2026-09-07")).toEqual({
      rangeStart: "2026-05-10",
      rangeEnd: "2026-09-07",
      today: "2026-09-07",
      latestRelevantPaymentDate: null,
    });
  });

  it("includes paid and unpaid items on inclusive window boundaries and excludes older paid items", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-07T10:00:00Z"));
    try {
      const rows = [
        paymentObligation("end", "2026-10-07", "100"),
        paymentObligation("start", "2026-06-09", "100"),
        { ...paymentObligation("paid-start", "2026-01-01", "0"), paymentStatus: "SETTLED" as const, paidAmount: "50", settlementLastPaymentAt: "2026-06-09T10:00:00Z" },
        { ...paymentObligation("paid-inside", "2026-01-01", "0"), paymentStatus: "SETTLED" as const, paidAmount: "50", settlementLastPaymentAt: "2026-08-01T10:00:00Z" },
        { ...paymentObligation("paid-outside", "2026-01-01", "0"), paymentStatus: "SETTLED" as const, paidAmount: "50", settlementLastPaymentAt: "2026-06-08T10:00:00Z" },
      ];
      const result = guidanceFor(rows);

      expect(result.calendar).toMatchObject({
        startDate: "2026-06-09",
        endDate: "2026-10-07",
        today: "2026-09-07",
        todayPosition: expect.any(Number),
        amountScaleMaximum: 100,
      });
      expect(result.calendar.todayPosition).toBeCloseTo(75, 1);
      expect(result.calendar.axisLabels).toEqual(expect.arrayContaining([
        expect.objectContaining({ date: "2026-06-09", kind: "start", positionPercent: 0, showOnMobile: true }),
        expect.objectContaining({ date: "2026-08-01", kind: "payment", showOnMobile: false }),
        expect.objectContaining({ date: "2026-09-07", kind: "today", positionPercent: 75, showOnMobile: true }),
        expect.objectContaining({ date: "2026-10-07", kind: "end", positionPercent: 100, showOnMobile: true }),
      ]));
      expect(result.paymentGraph.map((item) => item.id)).toEqual(["start", "end", "paid-inside", "paid-start"]);
      expect(result.paymentGraph.filter((item) => item.timing === "paid")).toHaveLength(2);
      expect(result.paymentGraph.map((item) => item.id)).not.toContain("paid-outside");
    } finally {
      vi.useRealTimers();
    }
  });

  it("scales visible payment bars against the current partner maximum with a readable floor", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-07T10:00:00Z"));
    try {
      const result = guidanceFor([
        { ...paymentObligation("small", "2026-09-08", "1"), currency: "USD" },
        { ...paymentObligation("half", "2026-09-09", "25000"), currency: "MDL" },
        { ...paymentObligation("maximum", "2026-09-10", "50000"), currency: "EUR" },
      ]);

      expect(result.calendar.amountScaleMaximum).toBe(50000);
      expect(result.paymentGraph.map(({ id, relativeHeight }) => ({ id, relativeHeight }))).toEqual([
        { id: "small", relativeHeight: 22 },
        { id: "half", relativeHeight: 50 },
        { id: "maximum", relativeHeight: 100 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("passes the server-derived Estimate, conversion, and order capabilities to the shared sales provider", async () => {
    const salesWorkspace = {
      listEstimateOpportunities: vi.fn().mockResolvedValue([]),
    };
    await new DefaultWorkspaceHomeService(
      fakeContextService({
        capabilities: resolveWorkspaceCapabilities(new Set([
          "estimates.view",
          "proposal.send",
          "estimates.convert_to_cart",
          "orders.manage",
        ])),
      }),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      salesWorkspace as never,
    ).getWorkspaceHome("partner-1");

    expect(salesWorkspace.listEstimateOpportunities).toHaveBeenCalledWith("company-1", "partner-1", {
      canView: true,
      canSend: true,
      canConvert: true,
      canManageOrders: true,
    }, 6);
  });

  it("builds an operational dashboard from one aggregate and one commercial batch", async () => {
    const dashboardRepository = fakeDashboardRepository({
      reorderProducts: [{
        id: "product-1",
        sku: "400123",
        name: "Camera",
        slug: "camera",
        imageUrl: null,
        categoryId: null,
        categoryName: null,
        labelCodes: [],
        purchaseCount: 4,
      }],
    });
    const pricingInventoryService = fakePricingInventoryService();
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      dashboardRepository,
      pricingInventoryService,
    ).getWorkspaceHome("partner-1");

    expect(dashboardRepository.getDashboard).toHaveBeenCalledOnce();
    expect(pricingInventoryService.getProductCommercialViews).toHaveBeenCalledWith(
      "partner-1",
      ["product-1"],
    );
    expect(workspace.company).toEqual({
      name: "Partner Company",
      role: "Partner Owner",
      priceType: "GOLD",
    });
    expect(workspace.reorderProducts[0]).toMatchObject({
      product: { id: "product-1", sku: "400123" },
      purchaseCount: 4,
    });
    expect(workspace.quickActions.map((action) => action.key)).toEqual([
      "cart",
      "quick_product_selection",
      "repeat_order",
      "estimate",
      "documents",
    ]);
    expect(JSON.stringify(workspace)).not.toMatch(/f7df2069|33333333/);
  });

  it("exposes Quick Product Selection only when the governed Catalog capability is available", () => {
    const available = resolveWorkspaceCapabilities(new Set(["catalog.view", "orders.manage"])).navigation;
    const catalogOnly = resolveWorkspaceCapabilities(new Set(["catalog.view"])).navigation;

    expect(buildQuickActions(available)).toContainEqual({
      key: "quick_product_selection",
      label: "Быстрый подбор товаров",
      href: "/cabinet/quick-order",
    });
    expect(buildQuickActions(catalogOnly).some((action) => action.key === "quick_product_selection")).toBe(false);
  });

  it("does not expose the partner tier without partner-price permission", async () => {
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService({
        capabilities: resolveWorkspaceCapabilities(new Set([
          "catalog.view",
          "pricing.retail_price.view",
          "stock.view",
        ])),
      }),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
    ).getWorkspaceHome("partner-1");

    expect(workspace.company.priceType).toBeNull();
    expect(workspace.financeSummary).toBeNull();
    expect(workspace.companySummary).toBeNull();
  });

  it("adds actionable warnings only for real aggregate conditions", async () => {
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository({
        attentionItems: [{
          id: "warning-1",
          kind: "shipment_overdue",
          objectId: "order-1",
          objectNumber: "NSUU-1",
          occurredAt: "2026-07-29T00:00:00Z",
          comment: null,
          title: null,
          description: null,
          plannedDate: "2026-07-29",
          sourceFingerprint: "a".repeat(64),
          dismissPolicy: "until_source_change",
          severity: "warning",
          href: "/cabinet/orders/order-1",
          ctaLabel: "Открыть заказ",
          relevanceState: "active",
        }],
      }),
      fakePricingInventoryService(),
    ).getWorkspaceHome("partner-1");

    expect(workspace.attentionItems).toEqual([
      expect.objectContaining({
        title: "Отгрузка заказа NSUU-1 просрочена",
        href: "/cabinet/orders/order-1",
      }),
    ]);
  });

  it("uses the governed TEST return wording and cooldown policy", async () => {
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository({
        attentionItems: [{
          id: "11111111-1111-4111-8111-111111111111",
          kind: "test_return_overdue",
          objectId: "11111111-1111-4111-8111-111111111111",
          objectNumber: "NSUU-001498",
          occurredAt: "2026-08-01T00:00:00Z",
          comment: null,
          title: null,
          description: null,
          plannedDate: "2026-08-01",
          sourceFingerprint: "b".repeat(32),
          dismissPolicy: "cooldown_7_days",
          severity: "warning",
          href: "/cabinet/orders/11111111-1111-4111-8111-111111111111",
          ctaLabel: "Открыть заказ",
          relevanceState: "active",
        }],
      }),
      fakePricingInventoryService(),
    ).getWorkspaceHome("partner-1");

    expect(workspace.attentionItems[0]).toMatchObject({
      title: "Тестовый период завершён",
      dismissPolicy: "cooldown_7_days",
      href: "/cabinet/orders/11111111-1111-4111-8111-111111111111",
      orderNumber: "NSUU-001498",
      plannedDate: "2026-08-01",
      isTest: true,
    });
    expect(workspace.attentionItems[0]?.consequence).toContain("вернуть оборудование");
  });

  it("dismisses attention through the company-scoped repository method", async () => {
    const repository = fakeDashboardRepository();
    repository.dismissAttention = vi.fn().mockResolvedValue(undefined);
    const service = new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      repository,
      fakePricingInventoryService(),
    );

    await service.dismissAttention(
      "partner-1",
      "11111111-1111-4111-8111-111111111111",
      "c".repeat(32),
    );

    expect(repository.dismissAttention).toHaveBeenCalledWith(
      "company-1",
      "11111111-1111-4111-8111-111111111111",
      "c".repeat(32),
    );
  });

  it("uses only the canonical dashboard attention projection", async () => {
    const notifications = fakeNotificationRepository();
    vi.mocked(notifications.list).mockResolvedValue({
      unreadCount: 2,
      nextCursor: null,
      items: [
        notification("critical-1", "critical", "/cabinet/orders/order-2"),
        notification("duplicate", "warning", "/cabinet/orders/order-1"),
      ],
    });
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository({
        attentionItems: [{
          id: "warning-1",
          kind: "shipment_overdue",
          objectId: "order-1",
          objectNumber: "NSUU-1",
          occurredAt: "2026-07-29T00:00:00Z",
          comment: null,
          title: null,
          description: null,
          plannedDate: "2026-07-29",
          sourceFingerprint: "a".repeat(64),
          dismissPolicy: "until_source_change",
          severity: "warning",
          href: "/cabinet/orders/order-1",
          ctaLabel: "Открыть заказ",
          relevanceState: "active",
        }],
      }),
      fakePricingInventoryService(),
      notifications,
    ).getWorkspaceHome("partner-1");

    expect(notifications.list).not.toHaveBeenCalled();
    expect(workspace.attentionItems.map((item) => item.id)).toEqual(["warning-1"]);
  });

  it("hydrates a ready selection before the dashboard aggregate resolves", async () => {
    const repository = fakeDashboardRepository();
    repository.getProductSelections = vi.fn().mockResolvedValue({
      previousProducts: [dashboardProduct(1)], merchandisingProducts: [],
    });
    const aggregate = await repository.getDashboard("company-1");
    let finish!: (data: WorkspaceDashboardProjection) => void;
    repository.getDashboard.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const pricing = fakePricingInventoryService();
    const pending = new DefaultWorkspaceHomeService(
      fakeContextService(), fakeFreshness(), repository, pricing,
    ).getWorkspaceHome("partner-1");
    await vi.waitFor(() => expect(pricing.getProductCommercialViews).toHaveBeenCalledOnce());
    finish(aggregate);
    expect((await pending).reorderProducts).toHaveLength(1);
  });

  it("uses the login-scoped snapshot, all unique products, and one batched image projection", async () => {
    const candidates = Array.from({ length: 6 }, (_, index) => dashboardProduct(index + 1));
    const dashboardRepository = fakeDashboardRepository();
    dashboardRepository.getProductSelections = vi.fn().mockResolvedValue({
      snapshotHit: true,
      previousProducts: candidates,
      popularProducts: candidates.slice(0, 3),
      newProducts: candidates.slice(3, 5),
      hotProducts: candidates.slice(5),
      arrivalProducts: [{ ...dashboardProduct(7), sourceCodes: ["ARRIVAL"] }],
      merchandisingProducts: [],
      previousSourceFingerprint: "orders-v1",
      offerSourceFingerprint: "offers-v1",
      previousCandidateCount: 6,
      offerCandidateCount: 5,
      rotationBucket: 10,
    } satisfies WorkspaceDashboardSelections);
    const productReferences = {
      getProductReferencesByIds: vi.fn().mockImplementation(async (_userId: string, productIds: string[]) =>
        productIds.map((productId) => ({
          productId,
          slug: productId,
          sku: productId,
          name: productId,
          thumbnail: `/products/${productId}.jpg`,
          thumbnailFit: "contain" as const,
          publicationState: "published" as const,
        }))),
    };
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      dashboardRepository,
      fakePricingInventoryService(),
      undefined,
      undefined,
      undefined,
      undefined,
      productReferences,
      undefined,
      undefined,
      undefined,
      undefined,
    ).getWorkspaceHome("partner-1", "2026-08-01T10:00:00Z");

    expect(dashboardRepository.getProductSelections).toHaveBeenCalledWith(
      "partner-1",
      "company-1",
      "2026-08-01T10:00:00Z",
      { repeat: 365, popular: 365, new: 365, hot: 365 },
    );
    expect(workspace.reorderProducts).toHaveLength(6);
    expect(workspace.discoveryProducts).toHaveLength(7);
    expect(workspace.reorderProductTotalCount).toBe(6);
    expect(new Set(workspace.discoveryProducts.map((item) => item.product.id)).size).toBe(7);
    expect(workspace.discoveryProducts.map((item) => item.primaryDiscoverySignal)).toEqual([
      "HOT",
      "NEW",
      "TOP",
      "ARRIVAL",
      "NEW",
      "TOP",
      "TOP",
    ]);
    expect(workspace.discoveryProducts.find((item) => item.primaryDiscoverySignal === "ARRIVAL")?.product.merchandisingLabels).toEqual([]);
    expect(new Set(workspace.reorderProducts.map((item) => item.product.id)).size).toBe(6);
    expect(productReferences.getProductReferencesByIds).toHaveBeenCalledOnce();
    expect(workspace.reorderProducts.every((item) =>
      item.product.imageUrl === `/products/${item.product.id}.jpg`)).toBe(true);
  });

  it("keeps bounded product blocks stable within a login and rotates a new login", async () => {
    const candidates = Array.from({ length: 10 }, (_, index) => dashboardProduct(index + 1));
    const dashboardRepository = fakeDashboardRepository();
    dashboardRepository.getProductSelections = vi.fn().mockResolvedValue({
      snapshotHit: true,
      previousProducts: candidates,
      popularProducts: candidates.slice(0, 5),
      newProducts: candidates.slice(5),
      hotProducts: candidates,
      merchandisingProducts: [],
      previousSourceFingerprint: "orders-v1",
      offerSourceFingerprint: "offers-v1",
      previousCandidateCount: 10,
      offerCandidateCount: 5,
      rotationBucket: 10,
    } satisfies WorkspaceDashboardSelections);
    const opportunityRepository = {
      list: vi.fn().mockResolvedValue({
        totalCount: 10,
        items: candidates.map((candidate) => opportunity(candidate.id)),
      }),
      dismiss: vi.fn(),
    };
    const campaignRepository = {
      listPartner: vi.fn().mockResolvedValue({
        totalCount: 1,
        items: [{ ...campaign("promo", "product_offer", 1), products: candidates.map(campaignProduct) }],
      }),
    };
    const service = new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      dashboardRepository,
      fakePricingInventoryService(),
      undefined,
      opportunityRepository as never,
      campaignRepository as never,
    );

    const first = await service.getWorkspaceHome("partner-1", "login-a");
    const same = await service.getWorkspaceHome("partner-1", "login-a");
    const next = await service.getWorkspaceHome("partner-1", "login-b");
    const ids = (workspace: typeof first) => workspace.reorderProducts.map((item) => item.product.id);
    const discoveryIds = (workspace: typeof first) => workspace.discoveryProducts.map((item) => item.product.id);
    const specialOfferIds = (workspace: typeof first) => workspace.specialOfferProducts.map((item) => item.product.id);

    expect(ids(same)).toEqual(ids(first));
    expect(discoveryIds(same)).toEqual(discoveryIds(first));
    expect(specialOfferIds(same)).toEqual(specialOfferIds(first));
    expect(ids(next)).not.toEqual(ids(first));
    expect(specialOfferIds(next)).not.toEqual(specialOfferIds(first));
    expect(first.reorderProducts).toHaveLength(10);
    expect(first.opportunities).toEqual([]);
    expect(first.cursors?.opportunities).toBeUndefined();
    expect(first.sourceCounts?.opportunities).toBeUndefined();
    expect(first.discoveryProducts).toHaveLength(10);
    expect(first.specialOfferProducts).toHaveLength(10);
    expect(first.specialOfferProducts.every((item) => item.product.merchandisingLabels?.includes("SPECIAL_OFFER"))).toBe(true);
    expect(new Set(first.discoveryProducts.map((item) => item.product.id)).size).toBe(10);
    expect(opportunityRepository.list).not.toHaveBeenCalled();
    expect(campaignRepository.listPartner).toHaveBeenCalledTimes(3);
  });

  it("preserves commercial priority before session rotation across dashboard pages", async () => {
    const opportunityRepository = {
      list: vi.fn().mockResolvedValue({
        totalCount: 6,
        items: [
          { ...opportunity("lower-1"), priority: 80 },
          { ...opportunity("higher-1"), priority: 20 },
          { ...opportunity("related-1"), priority: 55 },
          { ...opportunity("lower-2"), priority: 80 },
          { ...opportunity("related-2"), priority: 55 },
          { ...opportunity("related-3"), priority: 55 },
        ],
      }),
      dismiss: vi.fn(),
    };

    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
      undefined,
      opportunityRepository as never,
      emptyCampaignPage(),
    ).getDashboardPage("partner-1", "login-a", { row: "opportunities", offset: 0 });

    expect(workspace.opportunities.map((item) => item.priority)).toEqual([20, 55, 55, 55, 80, 80]);
  });

  it("prioritizes watched arrivals without losing products to two live continuations", async () => {
    const continuationItems: WorkspaceDashboardProjection["continuationItems"] = [
      { id: "draft", kind: "estimate", name: "Site", positionCount: 2, totalUnits: 0, updatedAt: "2026-12-13" },
      { id: "mine", kind: "cart", name: null, positionCount: 1, totalUnits: 2, updatedAt: "2026-12-13" },
    ];
    const repository = fakeDashboardRepository({ continuationItems });
    const read = (permissions: string[]) => new DefaultWorkspaceHomeService(
      fakeContextService({ capabilities: resolveWorkspaceCapabilities(new Set(permissions)) }),
      fakeFreshness(), repository, fakePricingInventoryService(), undefined,
      { list: vi.fn().mockResolvedValue({ items: [
        opportunity("a"), opportunity("b"), opportunity("c"), opportunity("d"),
        { ...opportunity("watched"), priority: 40, type: "watched_product_back_in_stock" },
        { ...opportunity("expired"), expiresAt: "2001-01-01T00:00:00Z" },
      ] }), dismiss: vi.fn() },
      emptyCampaignPage(),
    );
    const service = read(["orders.manage", "estimates.view", "estimates.manage"]);
    const result = await service.getDashboardPage("partner-1", "login-a", { row: "opportunities", offset: 0 });
    expect(result.opportunities).toHaveLength(5);
    expect(result.opportunities[0].product?.id).toBe("watched");
    const home = await service.getWorkspaceHome("partner-1");
    expect(home.continuationItems.map((item) => item.href)).toEqual(["/cabinet/estimates/draft", "/cabinet/cart"]);
    const viewer = await read(["estimates.view"]).getWorkspaceHome("partner-1");
    expect(viewer.continuationItems).toEqual([]);
    expect(result.opportunities.map((item) => item.product?.id)).not.toContain("expired");
  });

  it("keeps only product-backed opportunities in the bounded Dashboard lane", async () => {
    const opportunityRepository = {
      list: vi.fn().mockResolvedValue({
        totalCount: 6,
        items: [
          { ...opportunity("product-1"), priority: 10 },
          { ...opportunity("template-1"), priority: 20, product: null, template: { id: "template-1" } },
          { ...opportunity("product-2"), priority: 30 },
          { ...opportunity("product-3"), priority: 40 },
          { ...opportunity("product-4"), priority: 50 },
          { ...opportunity("product-5"), priority: 60 },
        ],
      }),
      dismiss: vi.fn(),
    };

    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
      undefined,
      opportunityRepository as never,
      emptyCampaignPage(),
    ).getDashboardPage("partner-1", "login-a", { row: "opportunities", offset: 0 });

    expect(workspace.opportunities).toHaveLength(5);
    expect(workspace.opportunities.every((item) => Boolean(item.product))).toBe(true);
    expect(workspace.opportunities.map((item) => item.priority)).toEqual([10, 30, 40, 50, 60]);
  });

  it("continues a large active campaign within the same source page in bounded batches", async () => {
    const items = Array.from({ length: 19 }, (_, index) => campaignProduct(dashboardProduct(index + 1)));
    const campaigns = { listPartner: vi.fn().mockResolvedValue({
      totalCount: 1, items: [{ ...campaign("promo", "product_offer", 1), products: items }],
    }) };
    const pricing = fakePricingInventoryService();
    const service = new DefaultWorkspaceHomeService(
      fakeContextService(), fakeFreshness(), fakeDashboardRepository(), pricing, undefined, undefined, campaigns as never,
    );
    const first = await service.getWorkspaceHome("partner-1", "login-a");
    const cursor = first.cursors?.offers;
    expect(cursor).toEqual({ row: "offers", offset: 0, within: 12 });
    if (!cursor) throw Error("Missing offer continuation");
    const more = await service.getDashboardPage("partner-1", "login-a", cursor);
    expect(more.next).toBeNull();
    expect(more.specialOfferProducts).toHaveLength(7);
    expect(new Set([...first.specialOfferProducts, ...more.specialOfferProducts].map((p) => p.product.id)).size).toBe(19);
    expect(campaigns.listPartner).toHaveBeenLastCalledWith({ companyId: "company-1", filter: "active", limit: 12, offset: 0 });
    expect(pricing.getProductCommercialViews).toHaveBeenCalledTimes(2);
  });

  it("uses only active governed campaign products for Dashboard special offers", async () => {
    const campaignRepository = {
      listPartner: vi.fn().mockResolvedValue({
        totalCount: 3,
        items: [
          { ...campaign("hot", "product_offer", 1), products: [campaignProduct(dashboardProduct(1))] },
          campaign("popular", "category_campaign", 2),
          campaign("arrival", "arrival_promotion", 3),
        ],
      }),
    };

    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
      undefined,
      undefined,
      campaignRepository as never,
    ).getWorkspaceHome("partner-1");

    expect(campaignRepository.listPartner).toHaveBeenCalledWith({ companyId: "company-1", filter: "active", limit: 12, offset: 0 });
    expect(workspace.specialOfferProducts).toHaveLength(1);
    expect(workspace.specialOfferProducts[0].product).toMatchObject({ id: "product-1", merchandisingLabels: ["SPECIAL_OFFER"] });
    expect(workspace.discoveryProducts).toEqual([]);
  });

  it("builds a balanced mixed selection with each available signal and no duplicate product", () => {
    const shared = dashboardProduct(1);
    const mixed = mixDashboardDiscoveryCandidates({
      hot: [shared, dashboardProduct(2), dashboardProduct(3)],
      new: [shared, dashboardProduct(4), dashboardProduct(5)],
      popular: [dashboardProduct(6), dashboardProduct(7)],
      arrival: [{ ...dashboardProduct(8), sourceCodes: ["ARRIVAL"] }],
    });

    expect(mixed).toHaveLength(8);
    expect(new Set(mixed.map((item) => item.candidate.id)).size).toBe(8);
    expect(new Set(mixed.map((item) => item.signal))).toEqual(new Set(["HOT", "NEW", "TOP", "ARRIVAL"]));
    expect(mixDashboardDiscoveryCandidates({
      hot: [shared, dashboardProduct(2), dashboardProduct(3)],
      new: [shared, dashboardProduct(4), dashboardProduct(5)],
      popular: [dashboardProduct(6), dashboardProduct(7)],
      arrival: [{ ...dashboardProduct(8), sourceCodes: ["ARRIVAL"] }],
    })).toEqual(mixed);
  });

  it("projects twelve-month company sales as separate currency line series without another read", async () => {
    const dashboardRepository = fakeDashboardRepository({
      salesAnalytics: {
        businessDate: "2026-09-08",
        periodStart: "2025-10-01",
        periodEnd: "2026-09-08",
        series: [
          {
            currency: "MDL",
            total: 75_000,
            orderCount: 3,
            averageOrder: 25_000,
            comparisons: salesComparisons(75_000, 60_000, 3, 2),
            points: salesMonths([0, 0, 0, 0, 0, 0, 0, 0, 0, 25_000, 0, 50_000]),
          },
          {
            currency: "USD",
            total: 2_000,
            orderCount: 1,
            averageOrder: 2_000,
            comparisons: salesComparisons(2_000, 0, 1, 0),
            points: salesMonths([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2_000]),
          },
        ],
      },
    });

    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      dashboardRepository,
      fakePricingInventoryService(),
    ).getWorkspaceHome("partner-1");

    expect(dashboardRepository.getDashboard).toHaveBeenCalledOnce();
    expect(workspace.salesAnalytics).toMatchObject({
      periodStart: "2025-10-01",
      periodEnd: "2026-09-08",
      totalOrderCount: 4,
      series: [
        { currency: "MDL", total: 75_000, orderCount: 3, averageOrder: 25_000 },
        { currency: "USD", total: 2_000, orderCount: 1, averageOrder: 2_000 },
      ],
    });
    expect(workspace.salesAnalytics?.series[0].points).toHaveLength(12);
    expect(workspace.salesAnalytics?.series[0].points[6]).toMatchObject({ showLabel: true, showLabelOnMobile: true });
    expect(workspace.salesAnalytics?.series[0].points[9]).toMatchObject({ amount: 25_000, yPercent: 55 });
    expect(workspace.salesAnalytics?.series[0].points[11]).toMatchObject({ amount: 50_000, xPercent: 97.5, yPercent: 20, labelAlign: "end" });
    expect(workspace.salesAnalytics?.series[1].points[11]).toMatchObject({ amount: 2_000, yPercent: 20 });
  });

  it("does not expose Sales analytics without the existing Orders capability", async () => {
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService({ capabilities: resolveWorkspaceCapabilities(new Set(["catalog.view"])) }),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
    ).getWorkspaceHome("partner-1");

    expect(workspace.salesAnalytics).toBeNull();
  });

  it("does not query or serialize finance without finance.view_company even with an aggregate", async () => {
    const getOverviewData = vi.fn();
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService({ capabilities: resolveWorkspaceCapabilities(new Set(["catalog.view"])) }),
      fakeFreshness(),
      fakeDashboardRepository({ financeSummary: {
        totals: [{ currency: "MDL", receivable: 40, advance: 0 }], contractCount: 1,
        lastSuccessfulAt: new Date().toISOString(), stale: false,
      } }),
      fakePricingInventoryService(),
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { getOverviewData } as never,
    ).getWorkspaceHome("partner-1");

    expect(getOverviewData).not.toHaveBeenCalled();
    expect(workspace).toMatchObject({ financeControl: null, financeSummary: null, financeGuidance: null });
  });

  it("marks an unavailable finance read without guessing zero balances or blocking the rest of the workspace", async () => {
    const getOverviewData = vi.fn().mockRejectedValue(new Error("finance unavailable"));
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(), fakeFreshness(), fakeDashboardRepository(), fakePricingInventoryService(),
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { getOverviewData } as never,
    ).getWorkspaceHome("partner-1");

    expect(getOverviewData).toHaveBeenCalledWith("company-1");
    expect(workspace.financeControl).toMatchObject({ stale: true, incomplete: true, creditConfirmed: false, currencies: [] });
    expect(workspace.financeGuidance).toBeNull();
  });

  it("derives the dynamic 120-day payment graph from the already loaded local Finance obligations", async () => {
    const today = financeBusinessDate(new Date());
    const previousYear = `${Number(today.slice(0, 4)) - 1}-12-31`;
    const financeRepository = {
      getOverviewData: vi.fn().mockResolvedValue({
        balances: [],
        obligations: [
          paymentObligation("overdue", addTestDays(today, -2), "100"),
          paymentObligation("today", today, "200"),
          paymentObligation("upcoming", addTestDays(today, 15), "400"),
          paymentObligation("later", addTestDays(today, 31), "800"),
          { ...paymentObligation("settled", addTestDays(today, -10), "0"), paidAmount: "300", paymentStatus: "SETTLED", settlementLastPaymentAt: `${addTestDays(today, -10)}T10:00:00Z` },
          { ...paymentObligation("settled-old", previousYear, "0"), paidAmount: "500", paymentStatus: "SETTLED", settlementLastPaymentAt: `${previousYear}T10:00:00Z` },
        ],
        unavailableCount: 0,
        syncState: { lastSuccessAt: new Date().toISOString() },
      }),
    };

    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      financeRepository as never,
    ).getWorkspaceHome("partner-1");

    expect(financeRepository.getOverviewData).toHaveBeenCalledOnce();
    expect(workspace.financeControl?.currencies).toMatchObject([{ currency: "MDL", overdue: 100, nextPaymentAmount: 100, limit: null }]);
    expect(workspace.financeGuidance?.paymentGraph.map((item) => item.timing)).toEqual(["overdue", "today", "upcoming", "upcoming", "paid"]);
    expect(workspace.financeGuidance?.paymentGraph.find((item) => item.id === "settled")).toMatchObject({ amount: 300, orderNumber: "settled", timing: "paid" });
    expect(workspace.financeGuidance?.paymentGraph.map((item) => item.id)).not.toContain("settled-old");
    expect(workspace.financeGuidance?.paymentGraph.map((item) => item.id)).toContain("later");
    expect(workspace.financeGuidance?.paymentGraph.every((item) => item.relativeHeight >= 22 && item.relativeHeight <= 100)).toBe(true);
    expect(workspace.financeGuidance?.calendar).toEqual({
      startDate: addTestDays(addTestDays(today, 31), -120),
      endDate: addTestDays(today, 31),
      today,
      todayPosition: expect.any(Number),
      amountScaleMaximum: expect.any(Number),
      axisLabels: expect.any(Array),
    });
    expect(workspace.financeGuidance?.paymentGraph.every((item) => item.positionPercent >= 2.5 && item.positionPercent <= 97.5)).toBe(true);
  });

  it.each([
    ["succeeded", 0, 0, true],
    ["failed", 0, 0, false],
    ["succeeded", 4, 0, false],
    ["succeeded", 0, 1, false],
  ] as const)("reuses Finance totals for %s, age %i hours, %i excluded obligations", async (status, age, unavailableCount, reliable) => {
    const lastSuccessAt = new Date(Date.now() - age * 3_600_000).toISOString();
    const next = addTestDays(financeBusinessDate(new Date()), 2);
    const getOverviewData = vi.fn().mockResolvedValue({
      balances: [{ currencyCode: "MDL", signedBalance: "15.555" }],
      obligations: [paymentObligation("a", next, "0.1"), paymentObligation("b", next, "0.2")],
      unavailableCount, syncState: { status, lastSuccessAt },
    });
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(), fakeFreshness(), fakeDashboardRepository({ financeSummary: {
        totals: [{ currency: "USD", receivable: 999, advance: 999 }], contractCount: 1,
        lastSuccessfulAt: "2026-01-01T00:00:00Z", stale: false,
      } }), fakePricingInventoryService(),
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      { getOverviewData } as never,
    ).getWorkspaceHome("partner-1");
    expect(getOverviewData).toHaveBeenCalledOnce();
    expect(workspace.financeControl).toMatchObject({
      synchronizedAt: lastSuccessAt, currencies: [{ currency: "MDL", debt: 15.56, overdue: reliable ? 0 : null }],
    });
    const summary = workspace.financeSummary;
    if (status === "failed" || age > 3) expect(summary).toBeNull();
    else expect(summary).toMatchObject({ totals: [{ currency: "MDL", receivable: 15.56, advance: 0 }], contractCount: 1 });
    const guidance = workspace.financeGuidance!;
    expect(guidance.periods).toHaveLength(4);
    for (const period of [guidance, ...guidance.periods]) {
      expect(period).toMatchObject({
        fresh: reliable, state: reliable ? "due_soon" : "unavailable", nextDueDate: next,
        totals: [{ currency: "MDL", overdue: reliable ? 0 : null, outstanding: 0.3 }],
      });
    }
  });

  it("returns a truthful empty Finance graph without adding another read", async () => {
    const financeRepository = {
      getOverviewData: vi.fn().mockResolvedValue({
        balances: [],
        obligations: [],
        unavailableCount: 0,
        syncState: { lastSuccessAt: new Date().toISOString() },
      }),
    };
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(), fakeFreshness(), fakeDashboardRepository(), fakePricingInventoryService(),
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      financeRepository as never,
    ).getWorkspaceHome("partner-1");

    expect(workspace.financeGuidance?.paymentGraph).toEqual([]);
    expect(financeRepository.getOverviewData).toHaveBeenCalledOnce();
  });

  it("enriches all dashboard opportunities in the existing product-reference batch", async () => {
    const opportunityRepository = {
      list: vi.fn().mockResolvedValue({
        totalCount: 2,
        items: [opportunity("product-1"), opportunity("product-2")],
      }),
      dismiss: vi.fn(),
    };
    const productReferences = {
      getProductReferencesByIds: vi.fn().mockResolvedValue([
        productReference("product-1", "/products/camera.jpg"),
        productReference("product-2", "/products/recorder.jpg"),
      ]),
    };
    const workspace = await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
      undefined,
      opportunityRepository as never,
      emptyCampaignPage(),
      undefined,
      productReferences,
    ).getDashboardPage("partner-1", "login-1", { row: "opportunities", offset: 0 });

    expect(productReferences.getProductReferencesByIds).toHaveBeenCalledOnce();
    expect(productReferences.getProductReferencesByIds).toHaveBeenCalledWith("partner-1", ["product-1", "product-2"]);
    expect(workspace.opportunities.map((item) => item.product?.reference?.thumbnail)).toEqual([
      "/products/camera.jpg",
      "/products/recorder.jpg",
    ]);
  });

  it("does not block the concise dashboard on document reads", async () => {
    const documents = {
      listPartnerRecent: vi.fn().mockResolvedValue([]),
      listPartner: vi.fn(),
    } as unknown as DocumentRepository;

    await new DefaultWorkspaceHomeService(
      fakeContextService({
        capabilities: resolveWorkspaceCapabilities(new Set([
          "documents.view_company",
          "documents.view_product",
        ])),
      }),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
      undefined,
      undefined,
      undefined,
      documents,
    ).getWorkspaceHome("partner-1");

    expect(documents.listPartnerRecent).not.toHaveBeenCalled();
    expect(documents.listPartner).not.toHaveBeenCalled();
  });

  it("skips the dashboard document read when no document type is permitted", async () => {
    const documents = {
      listPartnerRecent: vi.fn(),
      listPartner: vi.fn(),
    } as unknown as DocumentRepository;

    await new DefaultWorkspaceHomeService(
      fakeContextService(),
      fakeFreshness(),
      fakeDashboardRepository(),
      fakePricingInventoryService(),
      undefined,
      undefined,
      undefined,
      documents,
    ).getWorkspaceHome("partner-1");

    expect(documents.listPartnerRecent).not.toHaveBeenCalled();
    expect(documents.listPartner).not.toHaveBeenCalled();
  });
});

function emptyCampaignPage() {
  return { listPartner: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }) } as never;
}

function opportunity(productId: string) {
  return {
    id: `opportunity-${productId}`,
    type: "repeat_purchase_available" as const,
    priority: 1,
    reasonCode: "repeat_purchase",
    reasonMetadata: {},
    secondaryReasons: [],
    fingerprint: productId,
    firstDetectedAt: "2026-08-01T00:00:00Z",
    lastConfirmedAt: "2026-08-01T00:00:00Z",
    sourceType: "product",
    sourceId: productId,
    product: { id: productId, sku: productId, name: productId, slug: productId, imageUrl: null, categoryName: null, partnerPrice: null, retailPrice: null, availableQuantity: 1, expectedArrivalDate: null, expectedArrivalQuantity: null },
    template: null,
  };
}

function campaign(id: string, type: "product_offer" | "category_campaign" | "arrival_promotion", priority: number) {
  return {
    id,
    code: id,
    title: id,
    description: id,
    type,
    startsAt: "2026-09-01T00:00:00Z",
    endsAt: "2026-09-30T00:00:00Z",
    priority,
    imageAssetPath: null,
    termsSummary: "Test terms",
    mechanicType: "legacy_promo" as const,
    products: [],
  };
}

function campaignProduct(candidate: ReturnType<typeof dashboardProduct>) {
  return {
    itemId: `campaign-item-${candidate.id}`,
    productId: candidate.id,
    sku: candidate.sku,
    name: candidate.name,
    slug: candidate.slug,
    imageUrl: candidate.imageUrl,
    minimumQuantity: 1,
    maximumQuantityPerCompany: null,
    partnerMessage: null,
    mechanicType: "legacy_promo" as const,
    promoThresholdQuantity: null,
    msrpPrice: null,
    partnerPrice: null,
    specialPrice: { amount: 90, currency: "MDL" },
    price: { amount: 90, currency: "MDL" },
    availableQuantity: 2,
    expectedArrivalDate: null,
  };
}

function paymentObligation(id: string, dueDate: string, remainingAmount: string) {
  return {
    id,
    companyId: "company-1",
    oneCOrderId: id,
    orderNumber: id,
    orderDate: dueDate,
    oneCCounterpartyId: null,
    oneCContractId: null,
    oneCOrganizationId: null,
    scheduleLineNumber: 1,
    sourceOrderDataVersion: null,
    paymentPercent: "100",
    plannedAmount: remainingAmount,
    vatAmount: "0",
    currency: "MDL",
    dueDate,
    paymentMethod: "bank",
    bankAccountId: null,
    bankAccountName: null,
    paidAmount: "0",
    remainingAmount,
    paymentStatus: "OPEN" as const,
    settlementLastPaymentAt: null,
    orderPosted: true,
    orderDeletionMark: false,
    orderStatus: null,
    reconciliationStatus: "READY" as const,
    unsupportedReason: null,
    sourceModifiedAt: null,
    sourceObservedAt: new Date().toISOString(),
    syncedAt: new Date().toISOString(),
  };
}

function addTestDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function salesMonths(amounts: number[]) {
  return amounts.map((amount, index) => ({
    month: new Date(Date.UTC(2025, 9 + index, 1)).toISOString().slice(0, 10),
    amount,
    orderCount: amount > 0 ? 1 : 0,
  }));
}

function productReference(productId: string, thumbnail: string) {
  return {
    productId,
    slug: productId,
    sku: productId,
    name: productId,
    thumbnail,
    thumbnailFit: "contain" as const,
    publicationState: "published" as const,
  };
}

function dashboardProduct(index: number) {
  return {
    id: `product-${index}`,
    sku: `40000${index}`,
    name: `Product ${index}`,
    slug: `product-${index}`,
    imageUrl: null,
    categoryId: null,
    categoryName: null,
    labelCodes: index % 3 === 0 ? ["HOT" as const] : ["TOP" as const],
    purchaseCount: index,
  };
}

function fakeNotificationRepository(): NotificationRepository {
  return {
    getSummary: vi.fn(),
    list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    markRead: vi.fn(),
    updateSelection: vi.fn(),
    markAllRead: vi.fn(),
    dismiss: vi.fn(),
    getPreferences: vi.fn(),
    setPreference: vi.fn(),
  };
}

function notification(
  id: string,
  severity: "critical" | "warning",
  actionUrl: string,
) {
  return {
    id,
    eventCode: "shipment_overdue",
    eventGroup: "shipments" as const,
    severity,
    mandatory: true,
    title: "Требуется внимание",
    message: "Проверьте отгрузку.",
    actionLabel: "Открыть",
    actionUrl,
    occurredAt: "2026-07-30T10:00:00Z",
    readAt: null,
    dismissedAt: null,
    expiresAt: "2026-08-30T10:00:00Z",
    relativeTime: "",
  };
}

function fakeContextService(
  overrides: Partial<Awaited<ReturnType<PartnerWorkspaceContextService["getWorkspaceContext"]>>> = {},
): PartnerWorkspaceContextService {
  return {
    async getWorkspaceContext() {
      return {
        userId: "partner-1",
        userDisplayName: "Partner User",
        userEmail: "partner@example.com",
        profileStatus: "active",
        accessState: "active",
        companyId: "company-1",
        companyName: "Partner Company",
        companyStatus: "active",
        membershipId: "membership-1",
        membershipStatus: "active",
        membershipRole: "Partner Owner",
        membershipRoleCode: "partner_owner",
        companyLogoAssetPath: null,
        companyLogoUrl: null,
        canManageCompanyLogo: true,
        external1cCode: "UU-001940",
        external1cPriceTypeId: "33333333-3333-4333-8333-333333333333",
        priceTypeName: "GOLD",
        capabilities: resolveWorkspaceCapabilities(new Set([
          "catalog.view",
          "pricing.partner_price.view",
          "pricing.retail_price.view",
          "stock.view",
          "orders.manage",
          "reservations.manage",
          "estimates.view",
          "finance.view_company",
          "company_users.manage",
          "documents.view_company",
        ])),
        ...overrides,
      };
    },
  };
}

function fakeFreshness(): CommercialFreshnessReadModel {
  return {
    async getFreshness() {
      return [
        { domain: "rates", updatedAt: "2026-07-25T00:00:00Z" },
        { domain: "prices", updatedAt: "2026-07-25T00:00:00Z" },
        { domain: "stock", updatedAt: "2026-07-25T00:00:00Z" },
        { domain: "arrivals", updatedAt: "2026-07-25T00:00:00Z" },
      ];
    },
  };
}

function fakeDashboardRepository(
  overrides: Partial<WorkspaceDashboardProjection> = {},
): WorkspaceDashboardRepository & {
  getDashboard: ReturnType<typeof vi.fn<WorkspaceDashboardRepository["getDashboard"]>>;
} {
  return {
    getDashboard: vi.fn(async () => ({
      attentionItems: [],
      orderSummary: {
        active: 0,
        confirmed: 0,
        attention: 0,
        portalProcessing: 0,
        recent: [],
      },
      shipmentSummary: {
        overdue: 0,
        today: 0,
        nextThreeDays: 0,
        later: 0,
        items: [],
      },
      continuationItems: [],
      reorderProducts: [],
      merchandisingProducts: [],
      financeSummary: null,
      salesAnalytics: {
        businessDate: "2026-09-08",
        periodStart: "2025-10-01",
        periodEnd: "2026-09-08",
        series: [],
      },
      companySummary: null,
      freshness: { ordersUpdatedAt: null, financeUpdatedAt: null },
      ...overrides,
    })),
  };
}

function salesComparisons(
  currentAmount: number,
  previousAmount: number,
  currentOrderCount: number,
  previousOrderCount: number,
): WorkspaceDashboardProjection["salesAnalytics"]["series"][number]["comparisons"] {
  return ([30, 60, 90, 180] as const).map((days) => ({
    days,
    currentStart: days === 30 ? "2026-08-10" : "2026-03-13",
    currentEnd: "2026-09-08",
    previousStart: days === 30 ? "2025-08-10" : "2025-03-13",
    previousEnd: "2025-09-08",
    currentAmount,
    previousAmount,
    currentOrderCount,
    previousOrderCount,
  }));
}

function fakePricingInventoryService(): PricingInventoryService & {
  getProductCommercialViews: ReturnType<typeof vi.fn<PricingInventoryService["getProductCommercialViews"]>>;
} {
  return {
    getProductCommercialViews: vi.fn(async (_userId, productIds) =>
      productIds.map((productId) => ({
        productId,
        partnerPrice: null,
        retailPrice: {
          amount: 100,
          currencyCode: "MDL",
          formattedAmount: "100 MDL",
          lastUpdatedAt: "2026-07-30T00:00:00Z",
        },
        stock: {
          status: "in_stock" as const,
          label: "В наличии: 2 шт.",
          exactAvailableQuantity: 2,
          exactPhysicalQuantity: 2,
          exactReservedQuantity: 0,
          exactIncomingQuantity: 0,
          expectedArrival: null,
          hasVariantStock: false,
          lastUpdatedAt: "2026-07-30T00:00:00Z",
        },
        retailBelowPartnerPrice: false,
        isDemoData: false,
      })),
    ),
  };
}
