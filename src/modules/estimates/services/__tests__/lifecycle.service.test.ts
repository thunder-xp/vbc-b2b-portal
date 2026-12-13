import { describe, expect, it, vi } from "vitest";

import { InvalidStateError, NotFoundError } from "../../../access-control/services";
import { EstimateVersionConflictError, type EstimateLifecycleRepository, type EstimateRepository } from "../../repositories";
import type { CustomerProposalDto, Estimate, EstimateVersion } from "../../types";
import { EstimateLifecycleService } from "../lifecycle.service";

describe("EstimateLifecycleService", () => {
  it("loads version documents and deliveries in two bulk reads without N+1 queries", async () => {
    const dependencies = makeDependencies(300);
    const workflow = await dependencies.service.getWorkflow("user-1", "estimate-1");
    expect(workflow.versions).toHaveLength(1);
    expect(workflow.versions[0]?.estimateRevision).toBe(3);
    expect(workflow.customer).toEqual({ id: "customer-1", displayName: "Customer", primaryEmail: "client@example.com", revision: 2 });
    expect(dependencies.lifecycle.listLatestDocuments).toHaveBeenCalledOnce();
    expect(dependencies.deliveryRepository.listByVersionIds).toHaveBeenCalledOnce();
    expect(dependencies.deliveryRepository.listByVersionIds).toHaveBeenCalledWith(["version-1"]);
    expect(dependencies.lifecycle.listVersionCartConversions).not.toHaveBeenCalled();
    expect(workflow.guidedState).toEqual(expect.objectContaining({ state: "draft", primaryAction: null }));
    expect(workflow.draftReadiness).toEqual(expect.objectContaining({
      state: "prepare_pdf",
      primaryAction: "generate_pdf",
      ready: true,
    }));
  });

  it("loads one accepted-version conversion projection only when order guidance needs it", async () => {
    const dependencies = makeDependencies();
    const acceptedEstimate = { ...dependencies.estimate, status: "accepted" as const, lifecycleStatus: "accepted" as const, acceptedVersionId: "version-1" };
    const acceptedVersion = { ...dependencies.version, status: "accepted" as const, acceptedAt: "2026-09-05T10:00:00Z" };
    vi.mocked(dependencies.estimates.findAggregateById).mockResolvedValue({ ...dependencies.aggregate, estimate: acceptedEstimate });
    vi.mocked(dependencies.lifecycle.listVersions).mockResolvedValue([acceptedVersion]);
    vi.mocked(dependencies.lifecycle.listVersionCartConversions).mockResolvedValue([{ versionId: "version-1", createdBy: "user-1", direction: "estimate_to_cart", cart: { id: "cart-1", companyId: "company-1", createdBy: "user-1", status: "active", items: [{ productId: "product-1", quantity: 2, commercialSource: "STANDARD" }] } }]);

    const workflow = await dependencies.service.getWorkflow("user-1", "estimate-1");

    expect(dependencies.lifecycle.listVersionCartConversions).toHaveBeenCalledOnce();
    expect(dependencies.lifecycle.listVersionCartConversions).toHaveBeenCalledWith("estimate-1", "version-1");
    expect(workflow.guidedState).toEqual(expect.objectContaining({ state: "resume_checkout", primaryAction: "resume_checkout", resumeCartId: "cart-1" }));
  });

  it("fails closed before delivery or conversion evidence is returned across companies", async () => {
    const dependencies = makeDependencies();
    vi.mocked(dependencies.estimates.findAggregateById).mockResolvedValue({ ...dependencies.aggregate, estimate: { ...dependencies.estimate, companyId: "company-2" } });
    await expect(dependencies.service.getWorkflow("user-1", "estimate-1")).rejects.toBeInstanceOf(NotFoundError);
    expect(dependencies.deliveryRepository.listByVersionIds).not.toHaveBeenCalled();
    expect(dependencies.lifecycle.listVersionCartConversions).not.toHaveBeenCalled();
  });

  it.each([20, 100, 300])("creates one exact %i-line version without per-line writes", async (lineCount) => {
    const dependencies = makeDependencies(lineCount);
    const result = await dependencies.service.createVersion("user-1", "estimate-1", 3, "11111111-1111-4111-8111-111111111111", "Offer", "Rates changed");
    expect(result.versionNumber).toBe(1);
    expect(dependencies.lifecycle.createVersion).toHaveBeenCalledOnce();
    expect(dependencies.lifecycle.createVersion).toHaveBeenCalledWith(expect.objectContaining({
      estimateId: "estimate-1", expectedRevision: 3, note: "Offer", changeReason: "Rates changed",
      requestKey: "11111111-1111-4111-8111-111111111111", requestFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      customerProposalSnapshot: dependencies.proposal,
    }));
    expect(dependencies.proposalService.preparePreview).toHaveBeenCalledOnce();
    expect(dependencies.estimates.findAggregateById).not.toHaveBeenCalled();
  });

  it("turns one structured stale result into one terminal domain conflict", async () => {
    const dependencies = makeDependencies();
    vi.mocked(dependencies.lifecycle.createVersion).mockResolvedValue({ status: "conflict", currentRevision: 4, code: "ESTIMATE_VERSION_CONFLICT" });
    await expect(dependencies.service.createVersion("user-1", "estimate-1", 3, "11111111-1111-4111-8111-111111111111"))
      .rejects.toEqual(expect.objectContaining({ name: EstimateVersionConflictError.name, currentRevision: 4 }));
    expect(dependencies.lifecycle.createVersion).toHaveBeenCalledOnce();
    expect(dependencies.proposalService.preparePreview).toHaveBeenCalledOnce();
  });

  it("delegates valid transitions to one guarded repository operation", async () => {
    const dependencies = makeDependencies();
    await dependencies.service.transitionVersion("user-1", "version-1", "sent", "email", "Customer");
    expect(dependencies.lifecycle.transitionVersion).toHaveBeenCalledWith({ versionId: "version-1", status: "sent", channel: "email", note: "Customer" });
  });

  it("requires and forwards a governed rejection reason", async () => {
    const dependencies = makeDependencies();
    await expect(dependencies.service.transitionVersion("user-1", "version-1", "rejected"))
      .rejects.toThrow("Выберите причину отклонения.");
    await dependencies.service.transitionVersion("user-1", "version-1", "rejected", null, "", "price");
    expect(dependencies.lifecycle.transitionVersion).toHaveBeenCalledWith(expect.objectContaining({
      versionId: "version-1",
      status: "rejected",
      rejectionReason: "price",
    }));
  });

  it("denies cross-company duplication and version access", async () => {
    const dependencies = makeDependencies();
    vi.mocked(dependencies.estimates.findById).mockResolvedValue({ ...dependencies.estimate, companyId: "company-2" });
    await expect(dependencies.service.duplicateEstimate("user-1", "estimate-1")).rejects.toBeInstanceOf(NotFoundError);
    expect(dependencies.lifecycle.duplicate).not.toHaveBeenCalled();
  });

  it("refreshes version product prices with one catalog and one commercial batch", async () => {
    const dependencies = makeDependencies();
    await dependencies.service.createDraftFromVersion("user-1", "version-1");
    expect(dependencies.catalog.getProductsByIds).toHaveBeenCalledOnce();
    expect(dependencies.pricing.getProductCommercialViews).toHaveBeenCalledOnce();
    expect(dependencies.lifecycle.restoreDraft).toHaveBeenCalledWith("version-1", [expect.objectContaining({ productId: "product-1", amount: 12 })]);
  });

  it("creates an estimate from the cart without mutating or submitting the cart", async () => {
    const dependencies = makeDependencies();
    await dependencies.service.createEstimateFromCart("user-1", "Site estimate", "11111111-1111-1111-1111-111111111111");
    expect(dependencies.cart.getEstimateSource).toHaveBeenCalledOnce();
    expect(dependencies.lifecycle.createFromCart).toHaveBeenCalledWith(expect.objectContaining({
      cartId: "cart-1", name: "Site estimate", lines: [expect.objectContaining({ productId: "product-1", quantity: 2, partnerPrice: 12 })],
    }));
    expect(dependencies.cart.addItem).not.toHaveBeenCalled();
  });

  it.each([
    "Оборудование",
    "Система видеонаблюдения",
    "Тестовая смета №1",
    "Echipamente video",
    "Камеры / NVR / HDD",
    "Проект Chișinău 2026",
  ])("preserves cart estimate name Unicode exactly: %s", async (name) => {
    const dependencies = makeDependencies();
    await dependencies.service.createEstimateFromCart("user-1", name, "11111111-1111-1111-1111-111111111111");
    expect(dependencies.lifecycle.createFromCart).toHaveBeenCalledWith(expect.objectContaining({ name }));
  });

  it("passes only product lines to the cart conversion service", async () => {
    const dependencies = makeDependencies();
    vi.mocked(dependencies.estimates.findById).mockResolvedValue({ ...dependencies.estimate, lifecycleStatus: "accepted", acceptedVersionId: "version-1", revision: 5 });
    vi.mocked(dependencies.lifecycle.findVersion).mockResolvedValue({ ...dependencies.version, status: "accepted" });
    await dependencies.service.addEquipmentToCart("user-1", "estimate-1", "version-1", 5, "22222222-2222-2222-2222-222222222222");
    expect(dependencies.cart.mergeEstimateProducts).toHaveBeenCalledWith("user-1", expect.objectContaining({
      estimateId: "estimate-1", versionId: "version-1", expectedRevision: 5,
      lines: [expect.objectContaining({ lineId: "item-0", productId: "product-1", quantity: 2, snapshotPartnerPrice: 10 })],
    }));
  });

  it("selects only persisted product identities and rejects duplicate, foreign or non-product lines", async () => {
    const { service, cart, estimates, aggregate } = makeDependencies(2);
    vi.mocked(estimates.findAggregateById).mockResolvedValue({
      ...aggregate, items: [...aggregate.items, { ...aggregate.items[0]!, id: "another", productId: "product-2", quantity: 4 }],
    });
    const cartId = "22222222-2222-4222-8222-222222222222";
    const add = (lineIds: string[]) => service.addEquipmentToCart("user-1", "estimate-1", null, 3, cartId, { cartId, lineIds });
    for (const lines of [[], ["item-1"], ["foreign"], ["item-0", "item-0"]]) {
      await expect(add(lines)).rejects.toBeInstanceOf(InvalidStateError);
    }
    expect(cart.mergeEstimateProducts).not.toHaveBeenCalled();
    await add(["another"]);
    expect(cart.mergeEstimateProducts).toHaveBeenCalledWith("user-1", expect.objectContaining({
      cartId, lines: [expect.objectContaining({ lineId: "another", productId: "product-2", quantity: 4 })],
    }));
  });

  it("uses the persisted archived estimate directly when no immutable proposal exists", async () => {
    const dependencies = makeDependencies();
    const archivedEstimate = {
      ...dependencies.estimate,
      status: "archived" as const,
      archivedAt: "2026-10-01T08:00:00Z",
    };
    vi.mocked(dependencies.estimates.findAggregateById).mockResolvedValue({
      ...dependencies.aggregate,
      estimate: archivedEstimate,
    });

    const preview = await dependencies.service.getOrderConversionPreview("user-1", "estimate-1", null, 3);
    const result = await dependencies.service.addEquipmentToCart(
      "user-1",
      "estimate-1",
      null,
      3,
      "22222222-2222-2222-2222-222222222222",
    );

    expect(preview).toMatchObject({ versionId: null, orderableLineCount: 1, estimateRevision: 3 });
    expect(result).toMatchObject({ cartId: "cart-1" });
    expect(dependencies.cart.mergeEstimateProducts).toHaveBeenCalledWith("user-1", expect.objectContaining({
      estimateId: "estimate-1",
      versionId: null,
      expectedRevision: 3,
      lines: [expect.objectContaining({ lineId: "item-0", productId: "product-1", quantity: 2 })],
    }));
    expect(dependencies.lifecycle.findVersion).not.toHaveBeenCalled();
    expect(dependencies.lifecycle.transitionVersion).not.toHaveBeenCalled();
    expect(dependencies.lifecycle.createVersion).not.toHaveBeenCalled();
    expect(archivedEstimate.archivedAt).toBe("2026-10-01T08:00:00Z");
  });

  it("builds the accepted-version conversion review server-side with explicit exclusions and differences", async () => {
    const dependencies = makeDependencies();
    const acceptedEstimate = { ...dependencies.estimate, lifecycleStatus: "accepted" as const, acceptedVersionId: "version-1", revision: 5 };
    const acceptedVersion = {
      ...dependencies.version,
      status: "accepted" as const,
      snapshot: {
        ...dependencies.version.snapshot,
        estimate: { customer_name: "Customer", project_name: "Site" },
        items: [
          ...dependencies.version.snapshot.items,
          { id: "item-2", line_type: "external", description: "Special bracket", quantity: 1, unit: "pcs" },
          { id: "item-3", line_type: "custom", description: "Note", quantity: 1, unit: "pcs" },
        ],
      },
    };
    vi.mocked(dependencies.estimates.findById).mockResolvedValue(acceptedEstimate);
    vi.mocked(dependencies.lifecycle.findVersion).mockResolvedValue(acceptedVersion);

    const preview = await dependencies.service.getOrderConversionPreview("user-1", "estimate-1", "version-1", 5);

    expect(preview).toMatchObject({
      estimateNumber: "KP-2026-000001", customerName: "Customer", projectName: "Site", estimateRevision: 5,
      orderableLineCount: 1, orderableUnitCount: 2, excludedLineCount: 3,
      serviceLineCount: 1, externalLineCount: 1, invalidLineCount: 1,
      changedPriceCount: 1, stockIssueCount: 0,
    });
    expect(preview.lines.map((line) => line.classification)).toEqual([
      "ORDERABLE", "NON_ORDERABLE_WORK", "EXTERNAL_NOMENCLATURE", "CUSTOM_LINE",
    ]);
    expect(dependencies.cart.previewEstimateProducts).toHaveBeenCalledOnce();
  });

  it("rejects a stale accepted-version revision before any commercial lookup or cart mutation", async () => {
    const dependencies = makeDependencies();
    vi.mocked(dependencies.estimates.findById).mockResolvedValue({ ...dependencies.estimate, lifecycleStatus: "accepted", acceptedVersionId: "version-1" });
    vi.mocked(dependencies.lifecycle.findVersion).mockResolvedValue({ ...dependencies.version, status: "accepted" });

    await expect(dependencies.service.getOrderConversionPreview("user-1", "estimate-1", "version-1", 2))
      .rejects.toBeInstanceOf(InvalidStateError);
    expect(dependencies.cart.previewEstimateProducts).not.toHaveBeenCalled();
    expect(dependencies.cart.mergeEstimateProducts).not.toHaveBeenCalled();
  });

  it.each([
    ["draft", "draft"],
    ["ready", "sent"],
    ["ready", "accepted"],
    ["ready", "rejected"],
    ["ready", "expired"],
  ] as const)("admits a readable %s/%s estimate without changing workflow state", async (status, lifecycleStatus) => {
    const dependencies = makeDependencies();
    const estimate = { ...dependencies.estimate, status, lifecycleStatus, acceptedVersionId: lifecycleStatus === "accepted" ? "version-1" : null };
    vi.mocked(dependencies.estimates.findById).mockResolvedValue(estimate);
    await expect(dependencies.service.addEquipmentToCart("user-1", "estimate-1", "version-1", 3, "22222222-2222-2222-2222-222222222222"))
      .resolves.toMatchObject({ cartId: "cart-1" });
    expect(dependencies.cart.mergeEstimateProducts).toHaveBeenCalledOnce();
    expect(estimate).toMatchObject({ status, lifecycleStatus });
    expect(dependencies.lifecycle.transitionVersion).not.toHaveBeenCalled();
    expect(dependencies.lifecycle.markReady).not.toHaveBeenCalled();
  });

  it("blocks a soft-deleted or otherwise unreadable estimate before cart mutation", async () => {
    const dependencies = makeDependencies();
    vi.mocked(dependencies.estimates.findById).mockResolvedValue(null);
    await expect(dependencies.service.addEquipmentToCart("user-1", "estimate-1", "version-1", 3, "22222222-2222-2222-2222-222222222222"))
      .rejects.toBeInstanceOf(NotFoundError);
    expect(dependencies.cart.mergeEstimateProducts).not.toHaveBeenCalled();
  });
});

function makeDependencies(lineCount = 1) {
  const estimate = makeEstimate();
  const proposal = makeProposal(lineCount);
  const version = makeVersion(proposal);
  const aggregate: NonNullable<Awaited<ReturnType<EstimateRepository["findAggregateById"]>>> = {
    estimate,
    finalCustomer: { id: "customer-1", displayName: "Customer", primaryEmail: "client@example.com", revision: 2 },
    sections: [{ id: "section-1", estimateId: estimate.id, name: "Equipment", sortOrder: 0, showSubtotal: true, discountPercent: 0, createdAt: estimate.createdAt, updatedAt: estimate.updatedAt }],
    items: Array.from({ length: lineCount }, (_, index) => ({ id: `item-${index}`, estimateId: estimate.id, sectionId: "section-1", lineType: index ? "service" : "product", productId: index ? null : "product-1", serviceId: null, position: index + 1, skuSnapshot: index ? null : "SKU-1", productNameSnapshot: index ? null : "Camera", sourceUnitPrice: index ? null : 10, sourceCurrencyCode: index ? null : "USD", sourceSnapshotAt: estimate.updatedAt, pricingMode: "direct", pricingInputValue: 10, internalCostUnitPrice: 10, convertedCostUnitPrice: 10, exchangeRate: 1, exchangeRateEffectiveDate: "2026-07-16", lineDiscountPercent: 0, description: "Line", quantity: 2, unit: "pcs", sellingUnitPrice: 10, lineTotal: 20, lineSubtotal: 20, lineDiscountAmount: 0, createdAt: estimate.createdAt, updatedAt: estimate.updatedAt })),
    charges: [],
  };
  const lifecycle = {
    listVersions: vi.fn().mockResolvedValue([version]), findVersion: vi.fn().mockResolvedValue(version), listLatestDocuments: vi.fn().mockResolvedValue(new Map()), listVersionCartConversions: vi.fn().mockResolvedValue([]),
    createVersion: vi.fn().mockResolvedValue({ status: "created", version, repeated: false }), markReady: vi.fn().mockResolvedValue(estimate), transitionVersion: vi.fn().mockResolvedValue(version),
    restoreDraft: vi.fn().mockResolvedValue(estimate), duplicate: vi.fn().mockResolvedValue({ ...estimate, id: "estimate-copy" }), createTemplate: vi.fn(), createFromCart: vi.fn().mockResolvedValue(estimate),
  } satisfies EstimateLifecycleRepository;
  const estimates = { findById: vi.fn().mockResolvedValue(estimate), findAggregateById: vi.fn().mockResolvedValue(aggregate) } as unknown as EstimateRepository;
  const proposalService = { preparePreview: vi.fn().mockResolvedValue({ proposal }) };
  const cart = {
    getEstimateSource: vi.fn().mockResolvedValue({ companyId: "company-1", cartId: "cart-1", lines: [{ productId: "product-1", sku: "SKU-1", productName: "Camera", quantity: 2, partnerPrice: 12, currencyCode: "USD", priceUpdatedAt: "2026-07-16T10:00:00Z" }] }),
    previewEstimateProducts: vi.fn().mockResolvedValue([{ lineId: "item-0", productId: "product-1", quantity: 2, snapshotPartnerPrice: 10, snapshotCurrencyCode: "USD", skuSnapshot: "SKU-1", productNameSnapshot: "Camera", classification: "ORDERABLE", sku: "SKU-1", productName: "Camera", currentPrice: 12, currentCurrencyCode: "USD", priceChanged: true, availableQuantity: 2, stockStatus: "FULLY_AVAILABLE", expectedArrivalDate: null }]),
    mergeEstimateProducts: vi.fn().mockResolvedValue({ cartId: "cart-1", totalLines: 1, catalogLines: 1, fullyAvailable: 1, partiallyAvailable: 0, unavailable: 0, stockUnknown: 0, externalLines: 0, changedPrice: 1, demandCaptured: 0, correlationId: "correlation-1", repeated: false }), addItem: vi.fn(),
  };
  const catalog = { getProductsByIds: vi.fn().mockResolvedValue([{ id: "product-1" }]) };
  const pricing = { getProductCommercialViews: vi.fn().mockResolvedValue([{ productId: "product-1", partnerPrice: { amount: 12, currencyCode: "USD", lastUpdatedAt: "2026-07-16T10:00:00Z" } }]) };
  const deliveryRepository = { listByVersionIds: vi.fn().mockResolvedValue([]) };
  const service = new EstimateLifecycleService(lifecycle, deliveryRepository as never, estimates, proposalService as never, cart as never,
    { getOwnMemberships: vi.fn().mockResolvedValue([{ companyId: "company-1", status: "active" }]), getActiveCompanyContext: vi.fn().mockResolvedValue({ company: { id: "company-1" } }) } as never,
    { ensurePermission: vi.fn().mockResolvedValue({ isAllowed: true }), getEffectivePermissionContext: vi.fn().mockResolvedValue({ effectivePermissionCodes: ["estimates.view", "estimates.manage", "proposal.send", "estimates.convert_to_cart", "orders.manage"] }) } as never, catalog as never, pricing as never);
  return { service, lifecycle, deliveryRepository, estimates, proposal, proposalService, estimate, version, aggregate, cart, catalog, pricing };
}

function makeEstimate(): Estimate {
  return { id: "estimate-1", companyId: "company-1", createdBy: "user-1", estimateNumber: "KP-2026-000001", name: "Site", customerName: "Customer", projectName: "Site", currencyCode: "USD", currencyRate: 1, currencyRateEffectiveDate: "2026-07-16", validityDays: 14, globalDiscountPercent: 0, vatMode: "separate", vatRatePercent: 20, subtotalAmount: 20, lineDiscountTotal: 0, sectionDiscountTotal: 0, globalDiscountAmount: 0, chargesTotal: 0, vatAmount: 4, totalExcludingVat: 20, grossProfitAmount: 4, overallMarginPercent: 20, status: "draft", totalAmount: 24, hasIncompletePricing: false, proposalTemplateId: null, proposalSettings: {}, sourceEstimateId: null, sourceVersionId: null, acceptedVersionId: null, revision: 3, archivedAt: null, createdAt: "2026-07-16T10:00:00Z", updatedAt: "2026-07-16T10:00:00Z" };
}

function makeProposal(lineCount: number): CustomerProposalDto {
  return { schemaVersion: "2026-07-16-v1", estimateNumber: "KP-2026-000001", generatedForDate: "2026-07-16", customerName: "Customer", projectName: "Site", currencyCode: "USD", settings: { paymentTerms: "Prepayment", deliveryTerms: "Agreement" } as CustomerProposalDto["settings"], branding: { companyName: "Partner", legalName: null, contactName: null, phone: null, email: null, website: null, fiscalInformation: null, address: null, logoUrl: null }, sections: [{ name: "Equipment", subtotal: lineCount * 20, lines: Array.from({ length: lineCount }, (_, index) => ({ position: index + 1, description: "Line", sku: "SKU", imageUrl: null, quantity: 2, unitLabel: "pcs", unitPrice: 10, lineDiscountPercent: 0, lineTotal: 20 })) }], charges: [], totals: { subtotal: 20, discounts: 0, charges: 0, totalExcludingVat: 20, vat: 4, total: 24 } };
}

function makeVersion(proposal: CustomerProposalDto): EstimateVersion {
  return { id: "version-1", estimateId: "estimate-1", companyId: "company-1", versionNumber: 1, estimateRevision: 3, status: "prepared", estimateNumber: "KP-2026-000001", currencyCode: "USD", totalAmount: 24, snapshot: { estimate: {}, sections: [], items: [{ id: "item-0", line_type: "product", product_id: "product-1", quantity: 2, source_unit_price: 10, source_currency_code: "USD", sku_snapshot: "SKU-1", product_name_snapshot: "Camera", unit: "pcs" }, { id: "item-1", line_type: "service", quantity: 1 }], charges: [] }, customerProposalSnapshot: proposal, proposalTemplateId: null, note: null, changeReason: null, createdBy: "user-1", createdByName: "Partner User", createdAt: "2026-07-16T10:00:00Z", sentAt: null, sentChannel: null, acceptedAt: null, rejectedAt: null, rejectionReason: null };
}
