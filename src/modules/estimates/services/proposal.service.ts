import { createHash } from "node:crypto";

import type { CompanyAccessService, PermissionService } from "../../access-control/services";
import { DomainConflictError, InvalidStateError, NotFoundError } from "../../access-control/services";
import { MembershipStatus } from "../../access-control/types";
import { normalizeProductImageUrl } from "../../catalog/components/product-image-source";
import { isDefaultProductDescription } from "../../catalog/services/product-description-summary";
import { companyLogoUrl } from "../../partner-cabinet/services/company-logo-url";
import { ProposalSettingsConflictError, ProposalSettingsUnavailableError, type EstimateRepository, type ProposalRepository } from "../repositories";
import type { CustomerProposalDto, Estimate, GeneratedEstimateDocument, ProposalSettings, ProposalTemplate } from "../types";
import { estimateWorkNameForLocale, getEstimatesCopy } from "../../partner-locale/estimates-copy";
import { isPartnerLocale, type PartnerLocale } from "../../partner-locale/locale";
import { localizeProposalSettings, proposalTemplatePhrase } from "../../partner-locale/proposal-document-copy";
import { CURRENT_PROPOSAL_SCHEMA } from "./proposal-presentation";
import { CANONICAL_ESTIMATE_SECTIONS, estimateSectionPresentationName, resolveCanonicalLineSectionKey } from "./estimate-sections";

const VIEW_PERMISSION = "estimates.view";
const MANAGE_PERMISSION = "estimates.manage";
const PDF_PERMISSION = "estimates.generate_pdf";
const STORAGE_BUCKET = "estimate-proposals";
const PROPOSAL_PDF_RENDERER_VERSION = "2026-09-15-controls-v2";

export type ProposalPreviewDto = {
  proposal: CustomerProposalDto;
  estimateId: string;
  estimateRevision: number;
  canEditProposalPresentation: boolean;
  selectedTemplateId: string | null;
  templates: ProposalTemplate[];
};

export type VersionProposalPreviewDto = {
  proposal: CustomerProposalDto;
  estimateId: string;
  versionId: string;
  versionNumber: number;
};

export const DEFAULT_PROPOSAL_SETTINGS: ProposalSettings = {
  senderDisplayName: "",
  title: "Коммерческое предложение",
  introduction: "Предлагаем решение для вашего проекта на следующих условиях.",
  deliveryTerms: "", paymentTerms: "", warrantyTerms: "", validityText: "", showTerms: false,
  installationNotes: "", exclusions: "", customerNote: "", footerNote: "",
  showProductImages: true, showSku: true, showProductName: true, showDescription: true, showHeadingGreeting: true,
  showUnitPrice: true, showLineDiscount: true,
  showSectionSubtotals: true, showVatBreakdown: true, showPartnerLogo: true,
};

export class DefaultProposalService {
  constructor(
    private readonly estimateRepository: EstimateRepository,
    private readonly proposalRepository: ProposalRepository,
    private readonly companyAccessService: CompanyAccessService,
    private readonly permissionService: PermissionService,
    private readonly readLocale: () => Promise<PartnerLocale> = async () => "ru",
  ) {}

  async preparePreview(userId: string, estimateId: string, permission = VIEW_PERMISSION): Promise<ProposalPreviewDto> {
    const startedAt = performance.now();
    const context = await this.resolveContext(userId, permission);
    const contextResolvedAt = performance.now();
    const aggregate = await this.estimateRepository.findAggregateById(normalizeId(estimateId));
    const aggregateResolvedAt = performance.now();
    if (!aggregate || aggregate.estimate.companyId !== context.company.id) throw new NotFoundError("Estimate was not found.");
    if (aggregate.estimate.hasIncompletePricing || aggregate.items.some((item) => item.sellingUnitPrice === null || item.lineTotal === null)) {
      throw new InvalidStateError("Заполните цены всех позиций перед подготовкой предложения.");
    }

    const productIds = aggregate.items.flatMap((item) => item.productId ? [item.productId] : []);
    const [templates, profile, productPresentation, partnerLocale] = await Promise.all([
      this.proposalRepository.listTemplates(context.company.id),
      this.proposalRepository.getBranding(context.company.id),
      this.proposalRepository.getProductPresentation
        ? this.proposalRepository.getProductPresentation(productIds)
        : this.proposalRepository.getProductImages(productIds).then((images) => new Map(
            [...images].map(([productId, imageUrl]) => [productId, { imageUrl, descriptionSummary: null, name: "" }]),
          )),
      this.readLocale(),
    ]);
    const images = new Map([...productPresentation].map(([productId, presentation]) => [productId, presentation.imageUrl]));
    const enrichedAggregate = {
      ...aggregate,
      items: aggregate.items.map((item) => {
        const presentation = item.productId ? productPresentation.get(item.productId) : null;
        const description = item.lineType === "product"
          && presentation?.descriptionSummary
          && isDefaultProductDescription(item.description, item.productNameSnapshot)
          ? presentation.descriptionSummary
          : item.description;
        return { ...item, description };
      }),
    };
    const stored = { templateId: aggregate.estimate.proposalTemplateId ?? null, settings: aggregate.estimate.proposalSettings ?? {} };
    const locale = isPartnerLocale(stored.settings.locale) ? stored.settings.locale : partnerLocale;
    const normalizedTemplates = templates.map((template) => ({
      ...template,
      name: template.isSystem ? proposalTemplatePhrase(template.name, partnerLocale) : template.name,
      configuration: localizeProposalSettings(normalizeSettings(template.configuration), locale),
    }));
    const selectedTemplate = normalizedTemplates.find((template) => template.id === stored.templateId) ?? normalizedTemplates.find((template) => template.key === "equipment_supply") ?? normalizedTemplates[0];
    const settings = localizeProposalSettings(normalizeSettings({ ...selectedTemplate?.configuration, ...stored.settings }), locale);
    const dto = prepareCustomerProposal({ aggregate: enrichedAggregate, settings, companyName: context.company.displayName, companyLogoUrl: companyLogoUrl(context.company.logoAssetPath ?? null), userName: context.user.fullName, userEmail: context.user.email, userPhone: context.user.phone, profile, images });
    console.info({
      event: "estimate_proposal_preview_prepared",
      estimateId: aggregate.estimate.id,
      companyId: context.company.id,
      lineCount: aggregate.items.length,
      durationMs: Math.round(performance.now() - startedAt),
      stageMs: {
        context: Math.round(contextResolvedAt - startedAt),
        aggregate: Math.round(aggregateResolvedAt - contextResolvedAt),
        supportingReadsAndProjection: Math.round(performance.now() - aggregateResolvedAt),
      },
      deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
    });
    return { proposal: dto, estimateId: aggregate.estimate.id, estimateRevision: aggregate.estimate.revision, canEditProposalPresentation: canEditProposalPresentation(aggregate.estimate), selectedTemplateId: selectedTemplate?.id ?? null, templates: normalizedTemplates };
  }

  async saveSettings(userId: string, estimateId: string, expectedRevision: number, templateId: string | null, settings: ProposalSettings) {
    const context = await this.resolveContext(userId, MANAGE_PERMISSION);
    const estimate = await this.estimateRepository.findById(normalizeId(estimateId));
    if (!estimate || estimate.companyId !== context.company.id) throw new NotFoundError("Estimate was not found.");
    if (!canEditProposalPresentation(estimate)) {
      throw new DomainConflictError("PROPOSAL_PRESENTATION_IMMUTABLE");
    }
    const normalized = normalizeSettings(settings);
    let revision: number;
    try {
      revision = await this.proposalRepository.saveSettings({ estimateId: estimate.id, expectedRevision, templateId: templateId ? normalizeId(templateId) : null, settings: normalized });
    } catch (error) {
      if (error instanceof ProposalSettingsConflictError) {
        throw new DomainConflictError("PROPOSAL_SETTINGS_CONFLICT");
      }
      if (error instanceof ProposalSettingsUnavailableError) {
        throw new DomainConflictError("PROPOSAL_PRESENTATION_IMMUTABLE");
      }
      throw error;
    }
    console.info({ event: "estimate_proposal_settings_updated", estimateId: estimate.id, companyId: context.company.id, revision });
    return { revision };
  }

  async copyTemplate(userId: string, sourceTemplateId: string, name: string): Promise<ProposalTemplate> {
    const context = await this.resolveContext(userId, "proposal_templates.manage");
    const normalizedName = name.trim();
    if (!normalizedName || normalizedName.length > 120) throw new InvalidStateError("Укажите название шаблона.");
    return this.proposalRepository.copyTemplate({ companyId: context.company.id, sourceTemplateId: normalizeId(sourceTemplateId), name: normalizedName });
  }

  async prepareVersionPreview(userId: string, versionId: string): Promise<VersionProposalPreviewDto> {
    const context = await this.resolveContext(userId, VIEW_PERMISSION);
    const version = await this.proposalRepository.findVersionProposal(normalizeId(versionId));
    if (!version || version.companyId !== context.company.id) throw new NotFoundError("Версия сметы не найдена.");
    return { proposal: projectCustomerSnapshot(version.proposal), estimateId: version.estimateId, versionId: normalizeId(versionId), versionNumber: version.versionNumber };
  }

  async generateVersionPdf(userId: string, versionId: string): Promise<GeneratedEstimateDocument> {
    const startedAt = performance.now();
    const context = await this.resolveContext(userId, PDF_PERMISSION);
    const contextResolvedAt = performance.now();
    const normalizedVersionId = normalizeId(versionId);
    const version = await this.proposalRepository.findVersionProposal(normalizedVersionId);
    const versionResolvedAt = performance.now();
    if (!version || version.companyId !== context.company.id) throw new NotFoundError("Версия сметы не найдена.");
    const preview = { proposal: projectCustomerSnapshot(version.proposal), estimateId: version.estimateId, versionId: normalizedVersionId, versionNumber: version.versionNumber };
    const document = await this.generatePreparedVersionPdfForCompany(context.company.id, preview);
    console.info({ event: "estimate_version_pdf_request_performance", estimateId: version.estimateId, versionId: normalizedVersionId, documentId: document.id, stageMs: { context: Math.round(contextResolvedAt - startedAt), snapshotRead: Math.round(versionResolvedAt - contextResolvedAt), fingerprintRenderAndStorage: Math.round(performance.now() - versionResolvedAt) }, durationMs: Math.round(performance.now() - startedAt), deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA ?? null });
    return document;
  }

  async generatePreparedVersionPdf(userId: string, preview: VersionProposalPreviewDto): Promise<GeneratedEstimateDocument> {
    const context = await this.resolveContext(userId, PDF_PERMISSION);
    return this.generatePreparedVersionPdfForCompany(context.company.id, preview);
  }

  private async generatePreparedVersionPdfForCompany(companyId: string, preview: VersionProposalPreviewDto): Promise<GeneratedEstimateDocument> {
    const startedAt = performance.now();
    const rendererVersion = preview.proposal.schemaVersion === CURRENT_PROPOSAL_SCHEMA ? CURRENT_PROPOSAL_SCHEMA : PROPOSAL_PDF_RENDERER_VERSION;
    const fingerprint = createHash("sha256").update(`version:${preview.versionId}:renderer:${rendererVersion}:${stableJson(preview.proposal)}`).digest("hex");
    let document = await this.proposalRepository.claimVersionGeneration({ versionId: preview.versionId, fingerprint });
    if (document.status === "ready" || document.status === "generating") return document;
    await this.proposalRepository.markGenerating(document.id);
    try {
      const { renderProposalPdf } = await import("./proposal-pdf.renderer");
      const rendererLoadedAt = performance.now();
      const rendered = await renderProposalPdf(preview.proposal);
      const renderedAt = performance.now();
      const key = `${companyId}/${preview.estimateId}/versions/${preview.versionId}/${document.id}.pdf`;
      await this.proposalRepository.uploadPdf(STORAGE_BUCKET, key, rendered.bytes);
      const uploadedAt = performance.now();
      const checksum = createHash("sha256").update(rendered.bytes).digest("hex");
      document = await this.proposalRepository.markReady({ documentId: document.id, bucket: STORAGE_BUCKET, key, pageCount: rendered.pageCount, fileSizeBytes: rendered.bytes.byteLength, checksumSha256: checksum });
      console.info({ event: "estimate_version_pdf_generation_completed", estimateId: preview.estimateId, versionId: preview.versionId, documentId: document.id, pageCount: rendered.pageCount, fileSizeBytes: rendered.bytes.byteLength, imagePerformance: rendered.performance, durationMs: Math.round(performance.now() - startedAt), stageMs: { claimAndLoadRenderer: Math.round(rendererLoadedAt - startedAt), render: Math.round(renderedAt - rendererLoadedAt), upload: Math.round(uploadedAt - renderedAt), markReady: Math.round(performance.now() - uploadedAt) }, deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA ?? null });
      return document;
    } catch (error) {
      await this.proposalRepository.markFailed(document.id, "Не удалось сформировать PDF.");
      console.error({ event: "estimate_version_pdf_generation_failed", estimateId: preview.estimateId, versionId: preview.versionId, errorName: error instanceof Error ? error.name : typeof error });
      throw error;
    }
  }

  async generatePdf(userId: string, estimateId: string): Promise<GeneratedEstimateDocument> {
    void userId;
    void estimateId;
    throw new InvalidStateError("Сначала создайте версию предложения. PDF формируется только для зафиксированной версии.");
  }

  async downloadPdf(userId: string, documentId: string): Promise<{ bytes: Uint8Array; filename: string }> {
    const context = await this.resolveContext(userId, VIEW_PERMISSION);
    const document = await this.proposalRepository.findDocument(normalizeId(documentId));
    if (!document || document.companyId !== context.company.id || document.status !== "ready" || !document.storageBucket || !document.storageKey) throw new NotFoundError("Document was not found.");
    return { bytes: await this.proposalRepository.downloadPdf(document.storageBucket, document.storageKey), filename: "commercial-proposal.pdf" };
  }

  private async resolveContext(userId: string, permission: string) {
    const memberships = await this.companyAccessService.getOwnMemberships(userId);
    const membership = memberships.find((item) => item.status === MembershipStatus.Active);
    const context = await this.companyAccessService.getActiveCompanyContext(userId, membership?.companyId ?? "");
    await this.permissionService.ensurePermission(userId, context.company.id, permission);
    return context;
  }
}

export function canEditProposalPresentation(estimate: Pick<Estimate, "status" | "lifecycleStatus">): boolean {
  return estimate.status === "draft"
    || estimate.status === "ready"
    || (estimate.status === "archived" && estimate.lifecycleStatus === "draft");
}

function prepareCustomerProposal(input: {
  aggregate: Awaited<ReturnType<EstimateRepository["findAggregateById"]>> & {};
  settings: ProposalSettings; companyName: string; companyLogoUrl: string | null; userName: string | null; userEmail: string; userPhone: string | null;
  profile: Partial<import("../types").ProposalBranding> | null; images: Map<string, string | null>;
}): CustomerProposalDto {
  const { estimate, sections, items, charges } = input.aggregate;
  const locale = input.settings.locale ?? "ru";
  const copy = getEstimatesCopy(locale);
  const sectionNames = {
    equipment: copy.equipment,
    installation_materials: copy.installationMaterials,
    installation_works: copy.installationWorks,
    commissioning_works: copy.commissioningWorks,
  };
  const units = locale === "ro"
    ? { pcs: "buc.", hour: "h", meter: "m", set: "set", visit: "vizită", service: "serviciu" }
    : { pcs: "шт.", hour: "час", meter: "м", set: "компл.", visit: "выезд", service: "услуга" };
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const proposalLines = items.slice().sort((a, b) => a.position - b.position).map((item) => ({
    sectionKey: resolveCanonicalLineSectionKey(item.lineType, sectionById.get(item.sectionId) ?? null),
    position: item.position, lineType: item.lineType,
    description: item.lineType === "service" ? estimateWorkNameForLocale(item.description, locale) : item.description,
    sku: item.skuSnapshot,
    productName: item.lineType === "service" && item.productNameSnapshot ? estimateWorkNameForLocale(item.productNameSnapshot, locale) : item.productNameSnapshot,
    imageUrl: item.productId ? normalizeProposalProductImageUrl(input.images.get(item.productId) ?? null) : null,
    quantity: item.quantity, unitLabel: units[item.unit] ?? item.unit, unitPrice: item.sellingUnitPrice!,
    lineDiscountPercent: item.lineDiscountPercent, lineTotal: item.lineTotal!,
  }));
  const sectionRows = CANONICAL_ESTIMATE_SECTIONS.map((section) => {
    const lines = proposalLines.filter((line) => line.sectionKey === section.key).map((line) => ({
      position: line.position,
      lineType: line.lineType,
      description: line.description,
      sku: line.sku,
      productName: line.productName,
      imageUrl: line.imageUrl,
      quantity: line.quantity,
      unitLabel: line.unitLabel,
      unitPrice: line.unitPrice,
      lineDiscountPercent: line.lineDiscountPercent,
      lineTotal: line.lineTotal,
    }));
    const persistedName = estimateSectionPresentationName(
      section.key,
      sections.find(persisted => persisted.systemKey === section.key)?.name,
    );
    const name = persistedName === section.name ? sectionNames[section.key] : persistedName;
    return { name, subtotal: lines.reduce((sum, line) => sum + line.lineTotal, 0), lines };
  });
  const customerCharges = charges.filter((charge) => charge.customerVisible).sort((a, b) => a.sortOrder - b.sortOrder).map((charge) => ({
    description: charge.description === getEstimatesCopy("ru")[charge.chargeType] || charge.description === getEstimatesCopy("ro")[charge.chargeType]
      ? copy[charge.chargeType] : charge.description,
    amount: charge.amount,
  }));
  const generatedForDate = new Date().toISOString().slice(0, 10);
  return deepFreeze({
    schemaVersion: CURRENT_PROPOSAL_SCHEMA, estimateNumber: estimate.estimateNumber,
    generatedForDate, validUntilDate: addUtcDays(generatedForDate, estimate.validityDays), customerName: estimate.customerName, projectName: estimate.projectName,
    currencyCode: estimate.currencyCode, vatMode: estimate.vatMode, vatRatePercent: estimate.vatRatePercent, settings: { ...input.settings },
    branding: { companyName: input.companyName, legalName: input.profile?.legalName ?? null, contactName: input.profile?.contactName ?? input.userName, phone: input.profile?.phone ?? input.userPhone, email: input.profile?.email ?? input.userEmail, website: input.profile?.website ?? null, fiscalInformation: input.profile?.fiscalInformation ?? null, address: input.profile?.address ?? null, logoUrl: normalizePortalImageUrl(input.profile?.logoUrl ?? null) ?? normalizePortalImageUrl(input.companyLogoUrl) },
    sections: sectionRows, charges: customerCharges,
    totals: { subtotal: estimate.subtotalAmount, discounts: estimate.lineDiscountTotal + estimate.sectionDiscountTotal + estimate.globalDiscountAmount, charges: estimate.chargesTotal, totalExcludingVat: estimate.totalExcludingVat, vat: estimate.vatAmount, total: estimate.totalAmount },
  });
}

export function normalizeSettings(input: Partial<ProposalSettings>): ProposalSettings {
  const text = (key: keyof ProposalSettings, max: number) => typeof input[key] === "string" ? String(input[key]).trim().slice(0, max) : String(DEFAULT_PROPOSAL_SETTINGS[key]);
  const flag = (key: keyof ProposalSettings) => typeof input[key] === "boolean" ? Boolean(input[key]) : Boolean(DEFAULT_PROPOSAL_SETTINGS[key]);
  const title = text("title", 200);
  if (!title) throw new InvalidStateError("Укажите заголовок предложения.");
  const senderDisplayName = text("senderDisplayName", 120);
  if (/[<>]/.test(senderDisplayName)) throw new InvalidStateError("Название компании / бренда должно быть обычным текстом без разметки.");
  // Legacy settings held hard-coded boilerplate that was never published. Require an explicit
  // new document edit before including conditions or making any warranty representation.
  const showTerms = input.showTerms === true;
  return {
    ...(isPartnerLocale(input.locale) ? { locale: input.locale } : {}),
    senderDisplayName, title, introduction: text("introduction", 4000), showTerms,
    deliveryTerms: showTerms ? text("deliveryTerms", 2000) : "",
    paymentTerms: showTerms ? text("paymentTerms", 2000) : "",
    warrantyTerms: showTerms ? text("warrantyTerms", 2000) : "",
    installationNotes: showTerms ? text("installationNotes", 2000) : "",
    exclusions: showTerms ? text("exclusions", 2000) : "",
    customerNote: showTerms ? text("customerNote", 2000) : "",
    validityText: "", footerNote: text("footerNote", 1000),
    showProductImages: flag("showProductImages"), showSku: flag("showSku"),
    showProductName: flag("showProductName"), showDescription: flag("showDescription"),
    showHeadingGreeting: flag("showHeadingGreeting"), showUnitPrice: flag("showUnitPrice"),
    showLineDiscount: flag("showLineDiscount"), showSectionSubtotals: flag("showSectionSubtotals"),
    showVatBreakdown: flag("showVatBreakdown"), showPartnerLogo: flag("showPartnerLogo"),
  };
}

/** Stored JSON may predate the current types. Never forward unknown snapshot properties to actions or renderers. */
export function projectCustomerSnapshot(source: CustomerProposalDto): CustomerProposalDto {
  const branding = fields(source.branding, ["companyName", "legalName", "contactName", "phone", "email", "website", "fiscalInformation", "address", "logoUrl"]);
  const settings = fields(source.settings, [
    "locale", "showTerms", "senderDisplayName", "title", "introduction", "deliveryTerms", "paymentTerms", "warrantyTerms",
    "validityText", "installationNotes", "exclusions", "customerNote", "footerNote", "showProductImages", "showSku", "showProductName",
    "showDescription", "showHeadingGreeting", "showUnitPrice", "showLineDiscount", "showSectionSubtotals", "showVatBreakdown", "showPartnerLogo",
  ]);
  return deepFreeze({
    ...fields(source, ["schemaVersion", "estimateNumber", "generatedForDate", "validUntilDate", "customerName", "projectName", "currencyCode", "vatMode", "vatRatePercent"]),
    settings,
    branding: { ...branding, logoUrl: normalizePortalImageUrl(branding.logoUrl) },
    totals: fields(source.totals, ["subtotal", "discounts", "charges", "totalExcludingVat", "vat", "total"]),
    charges: source.charges.map((charge) => fields(charge, ["description", "amount"])),
    sections: source.sections.map((section) => ({
      ...fields(section, ["name", "subtotal"]),
      lines: section.lines.map((line) => ({
        ...fields(line, ["position", "lineType", "description", "sku", "productName", "quantity", "unitLabel", "unitPrice", "lineDiscountPercent", "lineTotal"]),
        imageUrl: normalizeProposalProductImageUrl(line.imageUrl),
      })),
    })),
  });
}

function fields<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) {
    const value = source[key];
    if (value === null || typeof value === "number" || typeof value === "string" || typeof value === "boolean") result[key] = value;
  }
  return result;
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  return JSON.stringify(value);
}
function normalizeId(value: string): string { const normalized = value.trim(); if (!normalized) throw new NotFoundError("Estimate was not found."); return normalized; }
function normalizeProposalProductImageUrl(value: string | null): string | null {
  return normalizeProductImageUrl(value) ?? normalizePortalImageUrl(value);
}

function normalizePortalImageUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value); const hosts = new Set(["www.nsd.md", "nsd.md"]);
    if (process.env.NEXT_PUBLIC_SUPABASE_URL) hosts.add(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname);
    const sensitiveQuery = [...url.searchParams.keys()].some((key) => /token|signature|apikey|authorization/i.test(key));
    return url.protocol === "https:" && !url.username && !url.password && !sensitiveQuery && hosts.has(url.hostname) ? url.toString() : null;
  } catch { return null; }
}
function addUtcDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach((item) => deepFreeze(item));
    Object.freeze(value);
  }
  return value;
}
