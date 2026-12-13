import type { CompanyAccessService, PermissionService } from "../../access-control/services";
import { InvalidStateError, NotFoundError } from "../../access-control/services";
import { MembershipStatus } from "../../access-control/types";
import type { CatalogService } from "../../catalog/services";
import type { CartService } from "../../orders/services";
import type { PricingInventoryService } from "../../pricing-inventory/services";
import { EstimateVersionConflictError, type EstimateLifecycleRepository, type EstimateRepository, type ProposalDeliveryRepository, type RefreshedProductPrice } from "../repositories";
import type {
  Estimate,
  EstimateAggregate,
  EstimateCartConversionSummary,
  EstimateCartSelection,
  EstimateOrderConversionLineDto,
  EstimateOrderConversionPreviewDto,
  EstimateSentChannel,
  EstimateRejectionReason,
  EstimateVersion,
  EstimateVersionStatus,
  EstimateWorkflowDto,
  ProposalDelivery,
  ProposalDeliverySummaryDto,
  ProposalTemplate,
} from "../types";
import { convertMoney, resolveCurrencyRate } from "./commercial-calculation";
import { deriveEstimateDraftReadiness, deriveEstimateReadiness } from "./draft-readiness";
import { deriveEstimateGuidedState } from "./guided-state";
import { isProposalEmailConfigured } from "./proposal-email.provider";
import type { DefaultProposalService } from "./proposal.service";
import { proposalDeliveryDefaults } from "./proposal-presentation";

const VIEW_PERMISSION = "estimates.view";
const MANAGE_PERMISSION = "estimates.manage";
const TEMPLATE_PERMISSION = "proposal_templates.manage";
const CONVERT_PERMISSION = "estimates.convert_to_cart";
const SEND_PERMISSION = "proposal.send";
const ORDERS_PERMISSION = "orders.manage";

export class EstimateLifecycleService {
  constructor(
    private readonly lifecycleRepository: EstimateLifecycleRepository,
    private readonly deliveryRepository: ProposalDeliveryRepository,
    private readonly estimateRepository: EstimateRepository,
    private readonly proposalService: DefaultProposalService,
    private readonly cartService: CartService,
    private readonly companyAccessService: CompanyAccessService,
    private readonly permissionService: PermissionService,
    private readonly catalogService: CatalogService,
    private readonly pricingInventoryService: PricingInventoryService,
  ) {}

  async getWorkflow(userId: string, estimateId: string): Promise<EstimateWorkflowDto> {
    const companyId = await this.resolveCompany(userId, VIEW_PERMISSION);
    const normalizedEstimateId = normalizeId(estimateId);
    const [aggregate, versions] = await Promise.all([
      this.estimateRepository.findAggregateById(normalizedEstimateId),
      this.lifecycleRepository.listVersions(normalizedEstimateId),
    ]);
    if (!aggregate || aggregate.estimate.companyId !== companyId) throw new NotFoundError("Смета не найдена.");
    const estimate = aggregate.estimate;
    const versionIds = versions.map((version) => version.id);
    const guidedVersion = versions.find((version) => version.id === estimate.acceptedVersionId) ?? versions[0] ?? null;
    const [documents, deliveries, permissionContext, cartConversions] = await Promise.all([
      this.lifecycleRepository.listLatestDocuments(versionIds),
      this.deliveryRepository.listByVersionIds(versionIds),
      this.permissionService.getEffectivePermissionContext(userId, companyId),
      estimate.lifecycleStatus === "accepted" && guidedVersion && estimate.acceptedVersionId === guidedVersion.id
        ? this.lifecycleRepository.listVersionCartConversions(estimate.id, guidedVersion.id)
        : Promise.resolve([]),
    ]);
    const deliveriesByVersion = summarizeDeliveries(deliveries);
    const permissionCodes = new Set(permissionContext.effectivePermissionCodes);
    const permissions = {
      canManage: permissionCodes.has(MANAGE_PERMISSION),
      canSend: permissionCodes.has(SEND_PERMISSION),
      canConvert: permissionCodes.has(CONVERT_PERMISSION),
      canManageOrders: permissionCodes.has(ORDERS_PERMISSION),
    };
    const guidedDeliveries = guidedVersion ? deliveriesByVersion.get(guidedVersion.id) ?? [] : [];
    const guidedState = deriveEstimateGuidedState({
      lifecycleStatus: estimate.lifecycleStatus ?? "draft",
      estimateStatus: normalizeEstimateStatus(estimate.status),
      lifecycleOrderId: estimate.lifecycleOrderId ?? null,
      versionId: guidedVersion?.id ?? null,
      versionStatus: guidedVersion?.status ?? null,
      acceptedVersionId: estimate.acceptedVersionId ?? null,
      readyDocumentId: guidedVersion ? documents.get(guidedVersion.id)?.id ?? null : null,
      currentVersion: Boolean(guidedVersion && (
        guidedVersion.estimateRevision === estimate.revision
        || (guidedVersion.status === "sent" && guidedVersion.estimateRevision + 1 === estimate.revision)
      )),
      hasDeliveryHistory: guidedDeliveries.length > 0,
      latestDelivery: guidedDeliveries[0] ? {
        status: guidedDeliveries[0].status,
        openedAt: guidedDeliveries[0].openedAt,
        response: guidedDeliveries[0].response,
      } : null,
      productRequirements: guidedVersion ? versionProductLines(guidedVersion).map((line) => ({ productId: line.productId, quantity: line.quantity })) : [],
      cartConversions,
      companyId,
      userId,
      permissions,
    });
    const readiness = readinessFromAggregate(aggregate);
    const draftReadiness = deriveEstimateDraftReadiness({
      applicable: (estimate.lifecycleStatus ?? "draft") === "draft" && estimate.status === "draft",
      dirty: false,
      estimateRevision: estimate.revision,
      canManage: permissions.canManage,
      lines: aggregate.items.map((item) => ({
        id: item.id,
        position: item.position,
        quantity: item.quantity,
        sellingUnitPrice: item.sellingUnitPrice,
      })),
      currencyCode: estimate.currencyCode,
      totalAmount: estimate.totalAmount,
      hasIncompletePricing: estimate.hasIncompletePricing,
      latestProposal: guidedVersion ? {
        estimateRevision: guidedVersion.estimateRevision,
        status: guidedVersion.status,
        pdfStatus: documents.get(guidedVersion.id)?.status ?? null,
      } : null,
    });
    return {
      estimateId: estimate.id,
      customer: aggregate.finalCustomer ?? null,
      estimateStatus: normalizeEstimateStatus(estimate.status),
      lifecycleStatus: estimate.lifecycleStatus ?? "draft",
      lifecycleExpiresAt: estimate.lifecycleExpiresAt ?? null,
      lifecycleRejectionReason: estimate.lifecycleRejectionReason ?? null,
      lifecycleOrderId: estimate.lifecycleOrderId ?? null,
      acceptedVersionId: estimate.acceptedVersionId ?? null,
      emailDeliveryAvailable: isProposalEmailConfigured(),
      guidedState,
      draftReadiness,
      permissions,
      versions: versions.map((version) => {
        const document = documents.get(version.id);
        return {
          id: version.id,
          estimateNumber: version.estimateNumber,
          versionNumber: version.versionNumber,
          estimateRevision: version.estimateRevision,
          label: `${version.estimateNumber} / версия ${version.versionNumber}`,
          status: version.status,
          statusLabel: versionStatusLabel(version.status),
          total: formatMoney(version.totalAmount, version.currencyCode),
          currencyCode: version.currencyCode,
          note: version.note,
          createdAt: version.createdAt,
          createdByName: version.createdByName ?? "Пользователь компании",
          sentAt: version.sentAt,
          acceptedAt: version.acceptedAt,
          rejectedAt: version.rejectedAt,
          pdfDocumentId: document?.id ?? null,
          pdfStatus: document?.status ?? null,
          deliveries: deliveriesByVersion.get(version.id) ?? [],
          deliveryDefaults: proposalDeliveryDefaults(version.customerProposalSnapshot),
        };
      }),
      readiness,
    };
  }

  async createVersion(userId: string, estimateId: string, expectedRevision: number, requestKey: string, note?: string, changeReason?: string): Promise<EstimateVersion> {
    const startedAt = performance.now();
    const preview = await this.proposalService.preparePreview(userId, estimateId, MANAGE_PERMISSION);
    const previewPreparedAt = performance.now();
    assertReady(readinessFromProposal(preview.proposal).checks);
    const command = {
      estimateId: normalizeId(estimateId), expectedRevision: normalizeRevision(expectedRevision), requestKey: normalizeUuid(requestKey),
      note: normalizeOptional(note, 1000), changeReason: normalizeOptional(changeReason, 1000),
      customerProposalSnapshot: preview.proposal,
    };
    const result = await this.lifecycleRepository.createVersion({
      ...command,
      requestFingerprint: createHash("sha256").update(JSON.stringify(command)).digest("hex"),
    });
    if (result.status === "conflict") throw new EstimateVersionConflictError(result.currentRevision);
    const created = result.version;
    console.info({ event: "estimate_version_created", estimateId, versionId: created.id, versionNumber: created.versionNumber, lineCount: preview.proposal.sections.reduce((sum, section) => sum + section.lines.length, 0), durationMs: Math.round(performance.now() - startedAt), stageMs: { snapshotPreparation: Math.round(previewPreparedAt - startedAt), versionRpc: Math.round(performance.now() - previewPreparedAt) }, deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA ?? null });
    return created;
  }

  async markReady(userId: string, estimateId: string, expectedRevision: number): Promise<Estimate> {
    await this.resolveCompany(userId, MANAGE_PERMISSION);
    const readiness = await this.readiness(userId, estimateId);
    assertReady(readiness.checks);
    return this.lifecycleRepository.markReady(normalizeId(estimateId), normalizeRevision(expectedRevision));
  }

  async transitionVersion(userId: string, versionId: string, status: "sent" | "accepted" | "rejected", channel?: EstimateSentChannel | null, note?: string, rejectionReason?: EstimateRejectionReason | null): Promise<EstimateVersion> {
    const companyId = await this.resolveCompany(userId, MANAGE_PERMISSION);
    const version = await this.lifecycleRepository.findVersion(normalizeId(versionId));
    if (!version || version.companyId !== companyId) throw new NotFoundError("Версия сметы не найдена.");
    if (status === "sent" && channel && !(["email", "messenger", "printed", "other"] as const).includes(channel)) throw new InvalidStateError("Выберите способ отправки.");
    if (status === "rejected" && !rejectionReason) throw new InvalidStateError("Выберите причину отклонения.");
    const result = await this.lifecycleRepository.transitionVersion({
      versionId: version.id,
      status,
      channel: channel ?? null,
      note: normalizeOptional(note, 1000),
      ...(status === "rejected" ? { rejectionReason } : {}),
    });
    console.info({ event: `estimate_version_${status}`, estimateId: version.estimateId, versionId: version.id });
    return result;
  }

  async createDraftFromVersion(userId: string, versionId: string): Promise<Estimate> {
    const companyId = await this.resolveCompany(userId, MANAGE_PERMISSION);
    const version = await this.lifecycleRepository.findVersion(normalizeId(versionId));
    if (!version || version.companyId !== companyId) throw new NotFoundError("Версия сметы не найдена.");
    const prices = await this.refreshVersionProductPrices(userId, version);
    return this.lifecycleRepository.restoreDraft(version.id, prices);
  }

  async duplicateEstimate(userId: string, estimateId: string): Promise<Estimate> {
    const companyId = await this.resolveCompany(userId, MANAGE_PERMISSION);
    const estimate = await this.estimateRepository.findById(normalizeId(estimateId));
    if (!estimate || estimate.companyId !== companyId) throw new NotFoundError("Смета не найдена.");
    const startedAt = performance.now();
    const result = await this.lifecycleRepository.duplicate(estimate.id);
    console.info({ event: "estimate_duplicated", sourceEstimateId: estimate.id, estimateId: result.id, durationMs: Math.round(performance.now() - startedAt) });
    return result;
  }

  async saveAsTemplate(userId: string, estimateId: string, name: string, includeServiceLines = false): Promise<ProposalTemplate> {
    await this.resolveCompany(userId, TEMPLATE_PERMISSION);
    const normalizedName = normalizeRequired(name, 120, "Укажите название шаблона.");
    return this.lifecycleRepository.createTemplate({ estimateId: normalizeId(estimateId), name: normalizedName, includeServiceLines });
  }

  async createEstimateFromCart(userId: string, name: string, requestKey: string, cartId?: string): Promise<Estimate> {
    const companyId = await this.resolveCompany(userId, MANAGE_PERMISSION);
    const source = await this.cartService.getEstimateSource(userId, cartId);
    if (source.companyId !== companyId || (cartId !== undefined && cartId !== source.cartId)) {
      throw new NotFoundError("Корзина недоступна.");
    }
    const currencyCode = source.lines.find((line) => line.currencyCode)?.currencyCode ?? "USD";
    const needsConversion = source.lines.some((line) => line.currencyCode && line.currencyCode !== currencyCode);
    const rate = needsConversion
      ? await (
          this.pricingInventoryService.getAuthoritativeUsdMdlRateSnapshot?.(
            userId,
          )
          ?? this.pricingInventoryService.getApprovedUsdMdlRateSnapshot?.(userId)
          ?? null
        )
      : null;
    if (needsConversion && !rate) throw new InvalidStateError("Нет опубликованного курса для пересчёта цен.");
    const lines = source.lines.map((line, index) => {
      const exchangeRate = !line.currencyCode || !line.partnerPrice ? null : line.currencyCode === currencyCode ? 1 : resolveCurrencyRate(line.currencyCode, currencyCode, rate!.mdlPerUsdRate);
      return {
        productId: line.productId, position: index + 1, sku: line.sku, productName: line.productName,
        quantity: line.quantity, partnerPrice: line.partnerPrice, currencyCode: line.currencyCode,
        snapshotAt: line.priceUpdatedAt,
        convertedPrice: line.partnerPrice !== null && exchangeRate !== null ? convertMoney(line.partnerPrice, exchangeRate) : null,
        exchangeRate,
        exchangeRateDate: exchangeRate === 1 ? line.priceUpdatedAt?.slice(0, 10) ?? null : rate?.effectiveDate ?? null,
      };
    });
    return this.lifecycleRepository.createFromCart({
      cartId: source.cartId,
      name: normalizeRequired(name, 200, "Укажите название сметы."),
      currencyCode,
      requestKey: normalizeUuid(requestKey),
      lines,
    });
  }

  async getOrderConversionPreview(userId: string, estimateId: string, versionId: string | null, expectedRevision: number): Promise<EstimateOrderConversionPreviewDto> {
    const source = await this.cartAdmissionSource(userId, estimateId, versionId, expectedRevision);
    const productLines = source.version ? versionProductLines(source.version) : aggregateProductLines(source.aggregate!);
    const resolvedProducts = await this.cartService.previewEstimateProducts(userId, productLines.filter((line) => line.quantity >= 1 && line.quantity <= 9999));
    const resolvedByLineId = new Map(resolvedProducts.map((line) => [line.lineId, line]));
    const sourceItems = source.version
      ? source.version.snapshot.items
      : source.aggregate!.items.map(aggregateItemSnapshot);
    const lines = sourceItems.map((item, index): EstimateOrderConversionLineDto => {
      const lineId = textValue(item.id) ?? `snapshot-line-${index + 1}`;
      const lineType = textValue(item.line_type);
      const quantity = numberValue(item.quantity) ?? 0;
      const unit = textValue(item.unit) ?? "pcs";
      const snapshotName = textValue(item.product_name_snapshot) ?? textValue(item.description) ?? `#${index + 1}`;
      if (lineType === "product") {
        const resolved = resolvedByLineId.get(lineId);
        if (!resolved) return excludedLine(lineId, "PRODUCT_INVALID", snapshotName, quantity, unit, item);
        return {
          lineId,
          classification: resolved.classification,
          sku: resolved.sku,
          name: resolved.productName,
          quantity,
          unit,
          estimateUnitPrice: resolved.snapshotPartnerPrice,
          estimateCurrencyCode: resolved.snapshotCurrencyCode ?? null,
          currentUnitPrice: resolved.currentPrice,
          currentCurrencyCode: resolved.currentCurrencyCode,
          priceChanged: resolved.priceChanged,
          stockStatus: resolved.stockStatus,
          availableQuantity: resolved.availableQuantity,
          expectedArrivalDate: resolved.expectedArrivalDate,
        };
      }
      const classification = lineType === "service"
        ? "NON_ORDERABLE_WORK" as const
        : lineType === "external"
          ? "EXTERNAL_NOMENCLATURE" as const
          : lineType === "custom"
            ? "CUSTOM_LINE" as const
            : "PRODUCT_INVALID" as const;
      return excludedLine(lineId, classification, snapshotName, quantity, unit, item);
    });
    const orderable = lines.filter((line) => line.classification === "ORDERABLE");
    const projectName = source.version ? textValue(source.version.snapshot.estimate.project_name) : source.estimate.projectName;
    const name = source.version ? textValue(source.version.snapshot.estimate.name) : source.estimate.name;
    return {
      suggestedCartName: Array.from((projectName || name || source.estimate.estimateNumber).trim()).slice(0, 80).join(""),
      estimateId: source.estimate.id,
      versionId: source.version?.id ?? null,
      estimateRevision: source.estimate.revision,
      estimateNumber: source.version?.estimateNumber ?? source.estimate.estimateNumber,
      customerName: source.version ? textValue(source.version.snapshot.estimate.customer_name) ?? source.estimate.customerName : source.estimate.customerName,
      projectName: source.version ? textValue(source.version.snapshot.estimate.project_name) ?? source.estimate.projectName : source.estimate.projectName,
      currencyCode: source.version?.currencyCode ?? source.estimate.currencyCode,
      orderableLineCount: orderable.length,
      orderableUnitCount: orderable.reduce((sum, line) => sum + line.quantity, 0),
      excludedLineCount: lines.length - orderable.length,
      serviceLineCount: lines.filter((line) => line.classification === "NON_ORDERABLE_WORK").length,
      externalLineCount: lines.filter((line) => line.classification === "EXTERNAL_NOMENCLATURE").length,
      unavailableLineCount: lines.filter((line) => line.classification === "PRODUCT_UNAVAILABLE" || line.classification === "PRICE_UNAVAILABLE").length,
      invalidLineCount: lines.filter((line) => ["PRODUCT_INVALID", "CUSTOM_LINE"].includes(line.classification)).length,
      changedPriceCount: orderable.filter((line) => line.priceChanged).length,
      stockIssueCount: orderable.filter((line) => line.stockStatus !== "FULLY_AVAILABLE").length,
      lines,
    };
  }

  async addEquipmentToCart(userId: string, estimateId: string, versionId: string | null, expectedRevision: number, requestKey: string, selection?: EstimateCartSelection): Promise<EstimateCartConversionSummary> {
    const source = await this.cartAdmissionSource(userId, estimateId, versionId, expectedRevision);
    const products = source.version ? versionProductLines(source.version) : aggregateProductLines(source.aggregate!);
    const selected = selection?.lineIds;
    if (selection !== undefined && (!Array.isArray(selected) || selected.length < 1 || selected.length > 500)) {
      throw new InvalidStateError("Выберите товарные позиции.");
    }
    const ids = selected && new Set(selected);
    const lines = ids ? products.filter((line) => ids.has(line.lineId)) : products;
    if (selected && lines.length !== selected.length) throw new InvalidStateError("Проверьте выбранные позиции.");
    if (!lines.length) throw new InvalidStateError("В смете нет товарных позиций для заказа.");
    const result = await this.cartService.mergeEstimateProducts(userId, {
      estimateId: source.estimate.id, versionId: source.version?.id ?? null, expectedRevision: source.estimate.revision,
      cartId: selection?.cartId ?? null, newCartName: selection?.newCartName,
      requestKey: normalizeUuid(requestKey), lines,
    });
    console.info({ event: "estimate_equipment_added_to_cart", estimateId: source.estimate.id, versionId: source.version?.id ?? null, ...result });
    return result;
  }

  private async cartAdmissionSource(userId: string, estimateId: string, versionId: string | null, expectedRevision: number) {
    const companyId = await this.resolveCompany(userId, CONVERT_PERMISSION);
    const normalizedEstimateId = normalizeId(estimateId);
    const revision = normalizeRevision(expectedRevision);
    const [estimateRecord, aggregate, version] = versionId
      ? await Promise.all([
          this.estimateRepository.findById(normalizedEstimateId),
          Promise.resolve(null),
          this.lifecycleRepository.findVersion(normalizeId(versionId)),
        ])
      : await Promise.all([
          Promise.resolve(null),
          this.estimateRepository.findAggregateById(normalizedEstimateId),
          Promise.resolve(null),
        ]);
    const estimate = estimateRecord ?? aggregate?.estimate ?? null;
    if (!estimate || estimate.companyId !== companyId || (version && (version.companyId !== companyId || version.estimateId !== estimate.id)) || (versionId && !version)) {
      throw new NotFoundError("Смета не найдена.");
    }
    if (estimate.revision !== revision) {
      throw new InvalidStateError("КП изменилось. Обновите страницу и проверьте состав заказа ещё раз.");
    }
    return { aggregate, estimate, version };
  }

  private async readiness(userId: string, estimateId: string) {
    const aggregate = await this.estimateRepository.findAggregateById(normalizeId(estimateId));
    if (!aggregate) throw new NotFoundError("Смета не найдена.");
    void userId;
    return readinessFromAggregate(aggregate);
  }

  private async refreshVersionProductPrices(userId: string, version: EstimateVersion): Promise<RefreshedProductPrice[]> {
    const productLines = versionProductLines(version);
    const ids = [...new Set(productLines.map((line) => line.productId))];
    if (!ids.length) return [];
    const [products, views] = await Promise.all([
      this.catalogService.getProductsByIds(userId, ids),
      this.pricingInventoryService.getAuthoritativeProductCommercialViews
        ? this.pricingInventoryService.getAuthoritativeProductCommercialViews(
            userId,
            ids,
          )
        : this.pricingInventoryService.getProductCommercialViews(userId, ids),
    ]);
    const activeIds = new Set(products.map((product) => product.id));
    const viewById = new Map(views.map((view) => [view.productId, view]));
    const needsConversion = views.some((view) => view.partnerPrice?.currencyCode && view.partnerPrice.currencyCode !== version.currencyCode);
    const rate = needsConversion
      ? await (
          this.pricingInventoryService.getAuthoritativeUsdMdlRateSnapshot?.(
            userId,
          )
          ?? this.pricingInventoryService.getApprovedUsdMdlRateSnapshot?.(userId)
          ?? null
        )
      : null;
    return ids.filter((id) => activeIds.has(id)).map((productId) => {
      const price = viewById.get(productId)?.partnerPrice ?? null;
      const exchangeRate = !price?.currencyCode ? null : price.currencyCode === version.currencyCode ? 1 : rate ? resolveCurrencyRate(price.currencyCode, version.currencyCode, rate.mdlPerUsdRate) : null;
      return {
        productId, amount: price?.amount ?? null, currencyCode: price?.currencyCode ?? null,
        snapshotAt: price?.lastUpdatedAt ?? null,
        convertedPrice: price && exchangeRate ? convertMoney(price.amount, exchangeRate) : null,
        exchangeRate,
        exchangeRateDate: exchangeRate === 1 ? price?.lastUpdatedAt?.slice(0, 10) ?? null : rate?.effectiveDate ?? null,
      };
    });
  }

  private async resolveCompany(userId: string, permission: string): Promise<string> {
    const memberships = await this.companyAccessService.getOwnMemberships(userId);
    const membership = memberships.find((item) => item.status === MembershipStatus.Active);
    const context = await this.companyAccessService.getActiveCompanyContext(userId, membership?.companyId ?? "");
    await this.permissionService.ensurePermission(userId, context.company.id, permission);
    return context.company.id;
  }
}

function summarizeDeliveries(deliveries: ProposalDelivery[]): Map<string, ProposalDeliverySummaryDto[]> {
  const result = new Map<string, ProposalDeliverySummaryDto[]>();
  for (const delivery of deliveries) {
    const rows = result.get(delivery.versionId) ?? [];
    rows.push({
      id: delivery.id,
      recipient: delivery.recipientEmail,
      status: delivery.status,
      statusLabel: deliveryStatusLabel(delivery.status),
      sentAt: delivery.sentAt,
      openedAt: delivery.firstOpenedAt,
      expiresAt: delivery.tokenExpiresAt,
      response: delivery.response,
      failureReason: delivery.status === "failed" ? delivery.safeError : null,
    });
    result.set(delivery.versionId, rows);
  }
  return result;
}

function deliveryStatusLabel(status: ProposalDelivery["status"]) {
  return ({ queued: "В очереди", sending: "Отправляется", sent: "Отправлено", delivered: "Доставлено", failed: "Ошибка отправки", revoked: "Ссылка отозвана", responded: "Клиент ответил" } as const)[status];
}

function readinessFromAggregate(aggregate: NonNullable<Awaited<ReturnType<EstimateRepository["findAggregateById"]>>>) {
  return deriveEstimateReadiness({
    lines: aggregate.items.map((item) => ({ id: item.id, position: item.position, quantity: item.quantity, sellingUnitPrice: item.sellingUnitPrice })),
    currencyCode: aggregate.estimate.currencyCode,
    totalAmount: aggregate.estimate.totalAmount,
    hasIncompletePricing: aggregate.estimate.hasIncompletePricing,
  });
}

function readinessFromProposal(proposal: import("../types").CustomerProposalDto) {
  const lines = proposal.sections.flatMap((section) => section.lines).map((line, index) => ({
    id: `proposal-line-${index + 1}`,
    position: index + 1,
    quantity: line.quantity,
    sellingUnitPrice: Number.isFinite(line.unitPrice) && Number.isFinite(line.lineTotal) ? line.unitPrice : null,
  }));
  return deriveEstimateReadiness({
    lines,
    currencyCode: proposal.currencyCode,
    totalAmount: proposal.totals.total,
    hasIncompletePricing: lines.some((line) => line.sellingUnitPrice === null),
  });
}

function versionProductLines(version: EstimateVersion): Array<{
  lineId: string;
  productId: string;
  quantity: number;
  snapshotPartnerPrice: number | null;
  snapshotCurrencyCode: string | null;
  skuSnapshot: string | null;
  productNameSnapshot: string | null;
}> {
  return version.snapshot.items.flatMap((item) => item.line_type === "product"
    && typeof item.id === "string"
    && typeof item.product_id === "string"
    && Number.isInteger(Number(item.quantity))
    ? [{
      lineId: item.id,
      productId: item.product_id,
      quantity: Number(item.quantity),
      snapshotPartnerPrice: nullableNumber(item.source_unit_price),
      snapshotCurrencyCode: textValue(item.source_currency_code),
      skuSnapshot: textValue(item.sku_snapshot),
      productNameSnapshot: textValue(item.product_name_snapshot),
    }]
    : []);
}

function aggregateProductLines(aggregate: EstimateAggregate): Array<{
  lineId: string;
  productId: string;
  quantity: number;
  snapshotPartnerPrice: number | null;
  snapshotCurrencyCode: string | null;
  skuSnapshot: string | null;
  productNameSnapshot: string | null;
}> {
  return aggregate.items.flatMap((item) => item.lineType === "product"
    && item.productId
    && Number.isInteger(item.quantity)
    ? [{
      lineId: item.id,
      productId: item.productId,
      quantity: item.quantity,
      snapshotPartnerPrice: item.sourceUnitPrice,
      snapshotCurrencyCode: item.sourceCurrencyCode,
      skuSnapshot: item.skuSnapshot,
      productNameSnapshot: item.productNameSnapshot,
    }]
    : []);
}

function aggregateItemSnapshot(item: EstimateAggregate["items"][number]): Record<string, unknown> {
  return {
    id: item.id,
    line_type: item.lineType,
    product_id: item.productId,
    quantity: item.quantity,
    unit: item.unit,
    source_unit_price: item.sourceUnitPrice,
    source_currency_code: item.sourceCurrencyCode,
    sku_snapshot: item.skuSnapshot,
    product_name_snapshot: item.productNameSnapshot,
    description: item.description,
  };
}

function excludedLine(
  lineId: string,
  classification: EstimateOrderConversionLineDto["classification"],
  name: string,
  quantity: number,
  unit: string,
  item: Record<string, unknown>,
): EstimateOrderConversionLineDto {
  return {
    lineId,
    classification,
    sku: textValue(item.sku_snapshot),
    name,
    quantity,
    unit,
    estimateUnitPrice: nullableNumber(item.source_unit_price),
    estimateCurrencyCode: textValue(item.source_currency_code),
    currentUnitPrice: null,
    currentCurrencyCode: null,
    priceChanged: false,
    stockStatus: null,
    availableQuantity: null,
    expectedArrivalDate: null,
  };
}

function textValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function nullableNumber(value: unknown): number | null { const number = Number(value); return value === null || value === undefined || !Number.isFinite(number) ? null : number; }
function normalizeEstimateStatus(status: Estimate["status"]): "draft" | "ready" | "archived" { return status === "archived" ? "archived" : status === "draft" ? "draft" : "ready"; }
function versionStatusLabel(status: EstimateVersionStatus): string { return ({ prepared: "Подготовлено", sent: "Отправлено", accepted: "Принято", rejected: "Отклонено", archived: "Архив" } as const)[status]; }
function formatMoney(amount: number, currency: string): string { return new Intl.NumberFormat("ru-RU", { style: "currency", currency }).format(amount); }
function assertReady(checks: Array<{ label: string; passed: boolean }>) { const failed = checks.filter((check) => !check.passed); if (failed.length) throw new InvalidStateError(`Смета ещё не готова: ${failed.map((check) => check.label).join("; ")}.`); }
function normalizeRevision(value: number): number { if (!Number.isInteger(value) || value < 1) throw new InvalidStateError("Версия данных сметы устарела."); return value; }
function normalizeId(value: string): string { const normalized = value.trim(); if (!normalized) throw new NotFoundError("Запись не найдена."); return normalized; }
function normalizeUuid(value: string): string { const normalized = value.trim().toLowerCase(); if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(normalized)) throw new InvalidStateError("Ключ операции некорректен."); return normalized; }
function normalizeRequired(value: string, max: number, message: string): string { const normalized = value.trim(); if (!normalized || normalized.length > max) throw new InvalidStateError(message); return normalized; }
function normalizeOptional(value: string | undefined, max: number): string | null { const normalized = value?.trim(); if (!normalized) return null; if (normalized.length > max) throw new InvalidStateError("Текст слишком длинный."); return normalized; }
import { createHash } from "node:crypto";
