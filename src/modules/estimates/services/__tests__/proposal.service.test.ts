import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

import { DomainConflictError, InvalidStateError, NotFoundError } from "../../../access-control/services";
import { ProposalSettingsConflictError, ProposalSettingsUnavailableError, type EstimateRepository, type ProposalRepository } from "../../repositories";
import type { EstimateAggregate, GeneratedEstimateDocument, ProposalTemplate } from "../../types";
import { renderProposalPdf } from "../proposal-pdf.renderer";
import { proposalDeliveryDefaults } from "../proposal-presentation";
import { canEditProposalPresentation, DEFAULT_PROPOSAL_SETTINGS, DefaultProposalService, normalizeSettings, stableJson } from "../proposal.service";

vi.mock("../proposal-pdf.renderer", () => ({ renderProposalPdf: vi.fn().mockResolvedValue({ bytes: new Uint8Array([37, 80, 68, 70]), pageCount: 1 }) }));

const template: ProposalTemplate = { id: "template-1", companyId: null, key: "equipment_supply", name: "Поставка оборудования", configuration: DEFAULT_PROPOSAL_SETTINGS, isSystem: true };
const readyDocument: GeneratedEstimateDocument = { id: "doc-1", companyId: "company-1", estimateId: "estimate-1", estimateRevision: 3, versionId: null, templateId: "template-1", generationFingerprint: "a".repeat(64), status: "ready", storageBucket: "estimate-proposals", storageKey: "company-1/estimate-1/doc-1.pdf", pageCount: 1, fileSizeBytes: 4, checksumSha256: "b".repeat(64), safeError: null, createdAt: "2026-07-16T10:00:00Z" };

describe("DefaultProposalService", () => {
  let estimates: EstimateRepository; let proposals: ProposalRepository; let service: DefaultProposalService; let ensurePermission: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-16T10:00:00Z"));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    estimates = { findAggregateById: vi.fn().mockResolvedValue(aggregate()), findById: vi.fn().mockResolvedValue(aggregate().estimate) } as unknown as EstimateRepository;
    proposals = {
      listTemplates: vi.fn().mockResolvedValue([template]), getBranding: vi.fn().mockResolvedValue(null), getProductImages: vi.fn().mockResolvedValue(new Map([["product-1", "https://www.nsd.md/camera.png"]])),
      saveSettings: vi.fn().mockResolvedValue(4),
      copyTemplate: vi.fn().mockResolvedValue(template),
      claimGeneration: vi.fn().mockResolvedValue(readyDocument), markGenerating: vi.fn(), markReady: vi.fn(), markFailed: vi.fn(), findDocument: vi.fn().mockResolvedValue(readyDocument), uploadPdf: vi.fn(), downloadPdf: vi.fn(),
      findVersionProposal: vi.fn(), claimVersionGeneration: vi.fn(),
    };
    ensurePermission = vi.fn().mockResolvedValue({ isAllowed: true });
    service = new DefaultProposalService(estimates, proposals, { getOwnMemberships: vi.fn().mockResolvedValue([{ companyId: "company-1", status: "active" }]), getActiveCompanyContext: vi.fn().mockResolvedValue({ company: { id: "company-1", displayName: "Partner SRL", logoAssetPath: "company-1/logo mark.png" }, user: { fullName: "Ivan", email: "ivan@example.com", phone: "+373" } }) } as never, { ensurePermission } as never);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("prepares one immutable customer allowlist without internal commercial fields", async () => {
    const preview = await service.preparePreview("user-1", "estimate-1");
    const serialized = JSON.stringify(preview.proposal);
    expect(preview.proposal.sections[0].lines[0]).toEqual(expect.objectContaining({ lineType: "product", sku: "400691", productName: "Camera", unitPrice: 100, lineTotal: 200 }));
    expect(preview.proposal).toEqual(expect.objectContaining({ schemaVersion: "2026-12-13-v7", validUntilDate: "2026-07-30", vatMode: "separate", vatRatePercent: 20, settings: expect.objectContaining({ showSku: true, showProductName: true, showDescription: true, showHeadingGreeting: true }) }));
    expect(preview.proposal.branding).toEqual(expect.objectContaining({ contactName: "Ivan", logoUrl: "https://project.supabase.co/storage/v1/render/image/public/company-logos/company-1/logo%20mark.png?width=128&height=96&resize=contain&quality=70" }));
    for (const forbidden of ["companyId", "productId", "external1c", "internalCost", "marginPercent", "permission", "roleId"]) expect(serialized).not.toContain(forbidden);
    expect(Object.isFrozen(preview.proposal)).toBe(true);
    expect(proposals.getProductImages).toHaveBeenCalledTimes(1);
  });

  it("persists disabled display options in the new immutable proposal contract", async () => {
    vi.mocked(estimates.findAggregateById).mockResolvedValue(aggregate({
      proposalSettings: {
        ...DEFAULT_PROPOSAL_SETTINGS,
        showSku: false,
        showProductName: false,
        showDescription: false,
        showHeadingGreeting: false,
      },
    }));

    const preview = await service.preparePreview("user-1", "estimate-1");

    expect(preview.proposal.schemaVersion).toBe("2026-12-13-v7");
    expect(preview.proposal.settings).toEqual(expect.objectContaining({
      showSku: false,
      showProductName: false,
      showDescription: false,
      showHeadingGreeting: false,
    }));
  });

  it("uses the chosen language for governed text while preserving SKU, model and authored conditions", async () => {
    const source = aggregate({ proposalSettings: {
      locale: "ro", showTerms: true, paymentTerms: "La livrare", warrantyTerms: "Conform certificatului",
    } });
    source.items.push({ ...source.items[0], id: "service", lineType: "service", sectionId: "works", productId: null,
      productNameSnapshot: null, skuSnapshot: null, description: "Монтаж оборудования" });
    source.charges.push({ ...source.charges[0], customerVisible: false, description: "Private charge" });
    vi.mocked(estimates.findAggregateById).mockResolvedValue(source);
    const { proposal } = await service.preparePreview("user-1", "estimate-1");
    expect(proposal.settings).toMatchObject({ title: "Ofertă comercială", paymentTerms: "La livrare", warrantyTerms: "Conform certificatului" });
    expect(proposal.sections[0]).toMatchObject({ name: "Echipamente", lines: [{ sku: "400691", productName: "Camera", unitLabel: "buc." }] });
    expect(proposal.sections[2]).toMatchObject({ name: "Lucrări de instalare", lines: [{ description: "Montajul echipamentului" }] });
    expect(proposal.charges).toEqual([{ description: "Livrare", amount: 20 }]);
    expect(proposalDeliveryDefaults(proposal)).toMatchObject({ locale: "ro", subject: "Ofertă comercială KP-2026-000001", message: "Proiect: Site" });
    expect(normalizeSettings({ warrantyTerms: "Unconfirmed legacy default" }).warrantyTerms).toBe("");
  });

  it("filters nested database fields from version previews without changing a sent version or its existing PDF key", async () => {
    const { proposal } = await service.preparePreview("user-1", "estimate-1");
    const historical = { ...proposal, schemaVersion: "2026-09-15-v6" as const };
    const extraFields = {
      ...historical, internalNote: "private",
      settings: { ...historical.settings, privateContract: "private" },
      totals: { ...historical.totals, grossMargin: "private" },
      branding: { ...historical.branding, warehouse: "private" },
      sections: historical.sections.map((section) => ({ ...section,
        lines: section.lines.map((line) => ({ ...line, internalCostUnitPrice: "private", sourceUnitPrice: "private" })),
      })),
    };
    const stored = { companyId: "company-1", estimateId: "estimate-1", versionNumber: 1, proposal: extraFields };
    vi.mocked(proposals.findVersionProposal).mockResolvedValue(stored);
    vi.mocked(proposals.claimVersionGeneration).mockResolvedValue({ ...readyDocument, versionId: "version-1" });
    const preview = await service.prepareVersionPreview("user-1", "version-1");
    expect(preview.proposal).toEqual(historical);
    expect(Object.isFrozen(preview.proposal.sections[0].lines[0])).toBe(true);
    expect(stored.proposal.internalNote).toBe("private");
    await service.generateVersionPdf("user-1", "version-1");
    expect(proposals.claimVersionGeneration).toHaveBeenCalledWith({
      versionId: "version-1",
      fingerprint: createHash("sha256").update(`version:version-1:renderer:2026-09-15-controls-v2:${stableJson(historical)}`).digest("hex"),
    });
    expect(proposals.saveSettings).not.toHaveBeenCalled();
    expect(proposals.uploadPdf).not.toHaveBeenCalled();
    vi.mocked(proposals.findVersionProposal).mockResolvedValue({ ...stored, companyId: "other-company" });
    await expect(service.prepareVersionPreview("user-1", "version-1")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps a presentation-only sender override in the proposal snapshot without changing canonical branding", async () => {
    vi.mocked(estimates.findAggregateById).mockResolvedValue(aggregate({
      proposalSettings: { ...DEFAULT_PROPOSAL_SETTINGS, senderDisplayName: "  XVISION SECURITY  " },
    }));

    const preview = await service.preparePreview("user-1", "estimate-1");

    expect(preview.proposal.settings.senderDisplayName).toBe("XVISION SECURITY");
    expect(preview.proposal.branding.companyName).toBe("Partner SRL");
    expect(preview.proposal.branding.contactName).toBe("Ivan");
  });

  it("normalizes a bounded Unicode sender name and rejects markup", () => {
    expect(normalizeSettings({ ...DEFAULT_PROPOSAL_SETTINGS, senderDisplayName: "  Viziune Chișinău  " }).senderDisplayName).toBe("Viziune Chișinău");
    expect(normalizeSettings({ ...DEFAULT_PROPOSAL_SETTINGS, senderDisplayName: "X".repeat(140) }).senderDisplayName).toHaveLength(120);
    expect(() => normalizeSettings({ ...DEFAULT_PROPOSAL_SETTINGS, senderDisplayName: "<script>brand</script>" })).toThrow(InvalidStateError);
  });

  it("enforces company boundary and complete pricing", async () => {
    vi.mocked(estimates.findAggregateById).mockResolvedValue(aggregate({ companyId: "company-2" }));
    await expect(service.preparePreview("user-1", "estimate-1")).rejects.toBeInstanceOf(NotFoundError);
    vi.mocked(estimates.findAggregateById).mockResolvedValue(aggregate({ hasIncompletePricing: true }));
    await expect(service.preparePreview("user-1", "estimate-1")).rejects.toBeInstanceOf(InvalidStateError);
  });

  it("removes untrusted and credential-bearing image URLs from the customer DTO", async () => {
    vi.mocked(proposals.getProductImages).mockResolvedValue(new Map([["product-1", "https://attacker.example/image.png"]]));
    expect((await service.preparePreview("user-1", "estimate-1")).proposal.sections[0].lines[0].imageUrl).toBeNull();
    vi.mocked(proposals.getProductImages).mockResolvedValue(new Map([["product-1", "https://www.nsd.md/image.png?token=secret"]]));
    expect((await service.preparePreview("user-1", "estimate-1")).proposal.sections[0].lines[0].imageUrl).toBeNull();
  });

  it("accepts the same allowlisted Firebase product source used by catalog thumbnails", async () => {
    const image = "https://firebasestorage.googleapis.com/v0/b/novotech-systems-5449b.appspot.com/o/products%2Fcamera_thumb.jpg?alt=media&token=public-token";
    vi.mocked(proposals.getProductImages).mockResolvedValue(new Map([["product-1", image]]));
    expect((await service.preparePreview("user-1", "estimate-1")).proposal.sections[0].lines[0].imageUrl).toBe(image);
  });

  it("reuses one bounded product presentation read for preview descriptions and preserves manual text", async () => {
    proposals.getProductPresentation = vi.fn().mockResolvedValue(new Map([["product-1", {
      imageUrl: "https://www.nsd.md/camera.png",
      descriptionSummary: "Compact catalog introduction.",
      name: "Camera",
    }]]));
    const untouched = aggregate();
    untouched.items[0] = { ...untouched.items[0], description: "  Camera  " };
    vi.mocked(estimates.findAggregateById).mockResolvedValue(untouched);
    expect((await service.preparePreview("user-1", "estimate-1")).proposal.sections[0].lines[0].description).toBe("Compact catalog introduction.");
    expect(proposals.getProductPresentation).toHaveBeenCalledTimes(1);
    expect(proposals.getProductImages).not.toHaveBeenCalled();

    const manual = aggregate();
    manual.items[0] = { ...manual.items[0], description: "Customer-specific manual description." };
    vi.mocked(estimates.findAggregateById).mockResolvedValue(manual);
    expect((await service.preparePreview("user-1", "estimate-1")).proposal.sections[0].lines[0].description).toBe("Customer-specific manual description.");
  });

  it("preserves mixed Unicode in the immutable customer proposal DTO", async () => {
    const source = aggregate({ name: "Тестовая смета №1", customerName: "Echipamente Chișinău", projectName: "Проект Chișinău 2026" });
    source.sections[0] = { ...source.sections[0], name: "Система видеонаблюдения" };
    source.items[0] = { ...source.items[0], description: "Камеры / NVR / HDD" };
    vi.mocked(estimates.findAggregateById).mockResolvedValue(source);

    const proposal = (await service.preparePreview("user-1", "estimate-1")).proposal;

    expect(proposal.customerName).toBe("Echipamente Chișinău");
    expect(proposal.projectName).toBe("Проект Chișinău 2026");
    expect(proposal.sections.map((section) => section.name)).toEqual([
      "Оборудование",
      "Материалы",
      "Монтажные работы",
      "Пусконаладочные работы",
    ]);
    expect(proposal.sections[0].lines[0].description).toBe("Камеры / NVR / HDD");
    expect(Object.isFrozen(proposal)).toBe(true);
  });

  it("preserves an approved canonical section label in a new preview without changing grouping or totals", async () => {
    const source = aggregate({});
    source.sections[0] = { ...source.sections[0], systemKey: "equipment", name: "Echipamente / Оборудование UX" };
    vi.mocked(estimates.findAggregateById).mockResolvedValue(source);
    const proposal = (await service.preparePreview("user-1", "estimate-1")).proposal;
    expect(proposal.sections[0].name).toBe("Echipamente / Оборудование UX");
    expect(proposal.sections[0].subtotal).toBe(200);
    expect(proposal.sections[0].lines[0].lineTotal).toBe(200);
    expect(proposal.sections).toHaveLength(4);
    expect(Object.isFrozen(proposal)).toBe(true);
  });

  it("normalizes legacy commissioning work wording in customer preview without rewriting the estimate", async () => {
    const source = aggregate();
    source.sections[0] = { ...source.sections[0], systemKey: "commissioning_works", name: "Пусконаладочные работы" };
    source.items[0] = {
      ...source.items[0],
      lineType: "service",
      productId: null,
      serviceId: "service-1",
      skuSnapshot: null,
      productNameSnapshot: null,
      description: "Настройка оборудования",
    };
    vi.mocked(estimates.findAggregateById).mockResolvedValue(source);

    const proposal = (await service.preparePreview("user-1", "estimate-1")).proposal;

    expect(proposal.sections.find(section => section.name === "Пусконаладочные работы")?.lines[0]?.description)
      .toBe("Программирование сценария");
    expect(source.items[0].description).toBe("Настройка оборудования");
  });

  it("saves one settings batch without touching estimate lines", async () => {
    await service.saveSettings("user-1", "estimate-1", 3, template.id, DEFAULT_PROPOSAL_SETTINGS);
    expect(proposals.saveSettings).toHaveBeenCalledTimes(1);
    expect(estimates.findAggregateById).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: "draft", lifecycleStatus: "draft" }, true],
    [{ status: "ready", lifecycleStatus: "draft" }, true],
    [{ status: "archived", lifecycleStatus: "draft" }, true],
    [{ status: "archived", lifecycleStatus: "sent" }, false],
    [{ status: "archived", lifecycleStatus: "accepted" }, false],
    [{ status: "archived", lifecycleStatus: "rejected" }, false],
    [{ status: "archived", lifecycleStatus: "expired" }, false],
    [{ status: "archived", lifecycleStatus: "converted_to_order" }, false],
    [{ status: "sent", lifecycleStatus: "sent" }, false],
  ] as const)("derives the server-authoritative presentation capability for %o", (state, expected) => {
    expect(canEditProposalPresentation(state)).toBe(expected);
  });

  it("returns the archived unsent draft presentation capability in the preview DTO", async () => {
    const source = aggregate();
    source.estimate = { ...source.estimate, status: "archived", lifecycleStatus: "draft" };
    vi.mocked(estimates.findAggregateById).mockResolvedValue(source);

    await expect(service.preparePreview("user-1", "estimate-1"))
      .resolves.toMatchObject({ canEditProposalPresentation: true });
  });

  it("rejects immutable presentation states before persistence", async () => {
    vi.mocked(estimates.findById).mockResolvedValue({ ...aggregate().estimate, status: "archived", lifecycleStatus: "sent" });

    await expect(service.saveSettings("user-1", "estimate-1", 3, template.id, DEFAULT_PROPOSAL_SETTINGS))
      .rejects.toMatchObject({ code: "PROPOSAL_PRESENTATION_IMMUTABLE" } satisfies Partial<DomainConflictError>);
    expect(proposals.saveSettings).not.toHaveBeenCalled();
  });

  it("maps an authorization-race rejection to the immutable presentation contract", async () => {
    vi.mocked(proposals.saveSettings).mockRejectedValue(new ProposalSettingsUnavailableError());

    await expect(service.saveSettings("user-1", "estimate-1", 3, template.id, DEFAULT_PROPOSAL_SETTINGS))
      .rejects.toMatchObject({ code: "PROPOSAL_PRESENTATION_IMMUTABLE" } satisfies Partial<DomainConflictError>);
  });

  it("preserves a bounded proposal-settings revision conflict", async () => {
    vi.mocked(proposals.saveSettings).mockRejectedValue(new ProposalSettingsConflictError());

    await expect(service.saveSettings("user-1", "estimate-1", 2, template.id, DEFAULT_PROPOSAL_SETTINGS))
      .rejects.toMatchObject({ code: "PROPOSAL_SETTINGS_CONFLICT" } satisfies Partial<DomainConflictError>);
  });

  it("denies a cross-company presentation-settings mutation before persistence", async () => {
    vi.mocked(estimates.findById).mockResolvedValue({ ...aggregate().estimate, companyId: "company-2" });

    await expect(service.saveSettings("user-1", "estimate-1", 3, template.id, { ...DEFAULT_PROPOSAL_SETTINGS, senderDisplayName: "XVISION" })).rejects.toBeInstanceOf(NotFoundError);

    expect(proposals.saveSettings).not.toHaveBeenCalled();
  });

  it("blocks PDF generation from a mutable draft", async () => {
    await expect(service.generatePdf("user-1", "estimate-1")).rejects.toBeInstanceOf(InvalidStateError);
    expect(proposals.claimGeneration).not.toHaveBeenCalled();
  });

  it("downloads the private ready PDF only after the Estimate view permission", async () => {
    vi.mocked(proposals.downloadPdf).mockResolvedValue(new Uint8Array([37, 80, 68, 70, 45]));

    const result = await service.downloadPdf("user-1", "doc-1");

    expect(ensurePermission).toHaveBeenCalledWith("user-1", "company-1", "estimates.view");
    expect(result).toEqual({
      bytes: new Uint8Array([37, 80, 68, 70, 45]),
      filename: "commercial-proposal.pdf",
    });
    expect(proposals.downloadPdf).toHaveBeenCalledWith(
      "estimate-proposals",
      "company-1/estimate-1/doc-1.pdf",
    );
  });

  it("denies arbitrary cross-company document IDs before storage download", async () => {
    vi.mocked(proposals.findDocument).mockResolvedValue({
      ...readyDocument,
      companyId: "company-2",
      storageKey: "company-2/estimate-2/doc-1.pdf",
    });

    await expect(service.downloadPdf("user-1", "doc-1")).rejects.toBeInstanceOf(NotFoundError);
    expect(proposals.downloadPdf).not.toHaveBeenCalled();
  });

  it("does not resolve a document when Estimate view permission is denied", async () => {
    ensurePermission.mockRejectedValueOnce(new Error("permission denied"));

    await expect(service.downloadPdf("user-1", "doc-1")).rejects.toThrow("permission denied");
    expect(proposals.findDocument).not.toHaveBeenCalled();
    expect(proposals.downloadPdf).not.toHaveBeenCalled();
  });

  it("reuses a ready immutable version PDF without rendering or uploading it again", async () => {
    const preview = await service.preparePreview("user-1", "estimate-1");
    vi.mocked(proposals.claimVersionGeneration).mockResolvedValue({ ...readyDocument, versionId: "version-1" });

    const document = await service.generatePreparedVersionPdf("user-1", {
      proposal: preview.proposal,
      estimateId: "estimate-1",
      versionId: "version-1",
      versionNumber: 1,
    });

    expect(document.status).toBe("ready");
    expect(renderProposalPdf).not.toHaveBeenCalled();
    expect(proposals.markGenerating).not.toHaveBeenCalled();
    expect(proposals.uploadPdf).not.toHaveBeenCalled();
  });

  it("canonicalizes nested DTOs for stable deduplication", () => {
    expect(stableJson({ b: { y: 2, x: 1 }, a: [2, 1] })).toBe(stableJson({ a: [2, 1], b: { x: 1, y: 2 } }));
  });
});

function aggregate(overrides: Partial<EstimateAggregate["estimate"]> = {}): EstimateAggregate {
  const now = "2026-07-16T10:00:00Z";
  return {
    estimate: { id: "estimate-1", companyId: "company-1", createdBy: "user-1", estimateNumber: "KP-2026-000001", name: "CCTV", customerName: "Customer", projectName: "Site", currencyCode: "USD", currencyRate: 1, currencyRateEffectiveDate: "2026-07-16", validityDays: 14, globalDiscountPercent: 0, vatMode: "separate", vatRatePercent: 20, subtotalAmount: 200, lineDiscountTotal: 0, sectionDiscountTotal: 0, globalDiscountAmount: 0, chargesTotal: 20, vatAmount: 44, totalExcludingVat: 220, grossProfitAmount: 40, overallMarginPercent: 20, status: "draft", totalAmount: 264, hasIncompletePricing: false, revision: 3, archivedAt: null, createdAt: now, updatedAt: now, ...overrides },
    sections: [{ id: "section-1", estimateId: "estimate-1", name: "Оборудование", sortOrder: 0, showSubtotal: true, discountPercent: 0, createdAt: now, updatedAt: now }],
    items: [{ id: "item-1", estimateId: "estimate-1", sectionId: "section-1", lineType: "product", productId: "product-1", serviceId: null, position: 1, skuSnapshot: "400691", productNameSnapshot: "Camera", sourceUnitPrice: 80, sourceCurrencyCode: "USD", sourceSnapshotAt: now, pricingMode: "direct", pricingInputValue: 100, internalCostUnitPrice: 80, convertedCostUnitPrice: 80, exchangeRate: 1, exchangeRateEffectiveDate: "2026-07-16", lineDiscountPercent: 0, description: "Камера", quantity: 2, unit: "pcs", sellingUnitPrice: 100, lineTotal: 200, lineSubtotal: 200, lineDiscountAmount: 0, createdAt: now, updatedAt: now }],
    charges: [{ id: "charge-1", estimateId: "estimate-1", chargeType: "delivery", description: "Доставка", amount: 20, vatApplicable: true, customerVisible: true, sortOrder: 0, createdAt: now, updatedAt: now }],
  };
}
