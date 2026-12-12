import type { CompanyAccessService, PermissionService } from "../../access-control/services";
import type { ProductReferenceService } from "../../catalog/services";
import type { ProductReferenceDto } from "../../catalog/types";
import type { PartnerDocumentListItem } from "../../documents/types";
import { resolveRollingPeriod, type EffectiveRollingPeriod } from "../../commerce-period";
import {
  projectProductCommercialSnapshot,
  type ProductCommercialViewDto,
} from "../../pricing-inventory/services";
import {
  InvalidStateError,
  NotFoundError,
  resolveCommercialVisibility,
} from "../../access-control/services";
import { MembershipStatus } from "../../access-control/types";
import type { OrderProvider } from "../../integration/contracts";
import type { SalesOrderHistoryDTO } from "../../integration/dto";
import { evaluateFreshness, type FreshnessView } from "../../integration/freshness";
import type {
  PartnerOrderHistoryFilter,
  PartnerOrderHistoryListRow,
  MyPurchasedProductRecord,
  PurchasedProductPage,
  PurchasedProductQuery,
  PurchasedProductSort,
  PartnerOrderHistoryRepository,
  PartnerOrderRepository,
  OrderDateChangeRequestRepository,
} from "../repositories";
import { OrderDateChangeRepositoryError } from "../repositories/order-date-change.repository";
import type {
  OrderDateChangeRequest,
  OrderDateChangeRequestStatus,
  PartnerOrderHistory,
  PartnerOrderHistoryEvent,
  PartnerOrderHistoryItem,
  PartnerOrderHistorySyncMode,
  PartnerOrderHistorySyncState,
  OrderHistoryBootstrapState,
} from "../types";
import { PartnerOrderIntegrationStatus } from "../types";
import { classifyOrderHistorySyncError, OrderHistorySyncError } from "./order-history.errors";
import { emptyPurchaseCurrent, type PurchaseCurrentDto, type PurchaseCurrentService } from "./purchase-current";
import {
  projectPartnerOrderReconciliationState,
  type PartnerOrderReconciliationStateDto,
} from "./order-reconciliation-state";

const ORDERS_VIEW_PERMISSION = "orders.view";
const ORDERS_MANAGE_PERMISSION = "orders.manage";
const PAGE_SIZE = 100;
const MAX_PAGES = 200;
const INCREMENTAL_OVERLAP_MS = 72 * 60 * 60 * 1000;
const EXISTENCE_BATCH_SIZE = 25;
const LIST_PAGE_SIZE = 25;
const PLANNED_SHIPMENT_PAGE_SIZE = 20;

const STATE_LABELS = {
  open: "Подтверждён",
  preorder: "Готовится к отгрузке",
  test: "Требует уточнения",
  completed: "Отгружен",
} as const;

export type PartnerOrderHistoryListInput = {
  filter?: string | null;
  search?: string | null;
  from?: string | null;
  to?: string | null;
  page?: number | string | null;
};

export type PartnerOrderHistorySummaryDto = {
  canRepeat?: boolean;
  companyName?: string;
  projectName?: string | null;
  documentCount?: number;
  id: string;
  primaryLabel: string;
  statusLabel: string;
  statusCode: "processing" | "unknown" | import("../types").PartnerOrderHistoryStateCode;
  posted: boolean;
  documentDate: string;
  deliveryDate: string | null;
  documentTotal?: string;
  positionCount: number;
  totalUnitCount: number;
  lastSynchronizedAt: string;
  freshness: FreshnessView;
};

export type PartnerOrderHistoryDetailDto = PartnerOrderHistorySummaryDto & {
  portalSubmissionState?: PartnerOrderReconciliationStateDto["state"];
  companyName: string;
  originType: import("../types").PartnerOrderOrigin;
  originLabel: string | null;
  lines: Array<{
    lineId?: string;
    current?: PurchaseCurrentDto;
    currencyCode?: string | null;
    model?: string | null;
    vat?: string;
    portalVat?: string;
    product: ProductReferenceDto | null;
    productName: string;
    sku: string | null;
    quantity: number;
    unitPrice?: string;
    lineTotal?: string;
  }>;
  timeline: Array<{ eventType: PartnerOrderHistoryEvent["eventType"]; label: string; occurredAt: string }>;
  portalSnapshot: {
    total?: string;
    lines: Array<{
      product: ProductReferenceDto | null;
      productName: string;
      sku: string;
      quantity: number;
      unitPrice?: string;
      lineTotal?: string;
    }>;
  } | null;
  documents: PartnerDocumentListItem[];
};

export type PlannedShipmentIndicator = "scheduled" | "soon" | "today" | "overdue";

export type PlannedShipmentDto = PartnerOrderHistorySummaryDto & {
  daysRemaining: number;
  dateIndicator: PlannedShipmentIndicator;
  dateIndicatorLabel: string;
  dateChangeRequest: {
    id: string;
    requestedDate: string;
    status: OrderDateChangeRequestStatus;
    statusLabel: string;
    awaitingOneC: boolean;
    reviewComment: string | null;
  } | null;
};

export type { PurchasedProductSort };
export type MyPurchasedProductsInput = Partial<Omit<PurchasedProductQuery, "companyId">> & {
  sort?: PurchasedProductSort;
};

export type MyPurchasedProductDto = MyPurchasedProductRecord & {
  imageUrl: string | null;
  commercialView: ProductCommercialViewDto | null;
  current: PurchaseCurrentDto;
};

export type PreviouslyPurchasedProductDto = {
  id: string;
  sku: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categorySlug: string | null;
  commercialView: ProductCommercialViewDto;
  purchaseCount: number;
  totalQuantity: number;
  lastPurchasedAt: string;
  lastQuantity: number;
  repeatPurchaseDue: boolean;
};

export type PartnerOrderHistorySyncResult = {
  syncId: string;
  pagesFetched: number;
  rowsPerPage: number[];
  rawReceived: number;
  received: number;
  duplicatesIgnored: number;
  linesFetched: number;
  rejected: number;
  inserted: number;
  updated: number;
  hidden: number;
  enrichmentWarnings: number;
  lineWarnings: number;
  newOrders: number;
  changedOrders: number;
  unchangedOrders: number;
  existenceRefsChecked: number;
  oneCRequestCount: number;
  oneCDurationMs: number;
  dbWrites: number;
  totalDurationMs: number;
};

export interface PartnerOrderHistoryService {
  listMyPurchasedProducts?(userId: string, input?: MyPurchasedProductsInput): Promise<PurchasedProductPage<MyPurchasedProductDto>>;
  listPreviouslyPurchasedProducts?(userId: string, input?: {
    categoryIds?: string[];
    limit?: number;
    offset?: number;
    search?: string | null;
  }): Promise<{ allCount: number; categories: Array<{ id: string; external1cId: string | null; parentId: null; name: string; slug: string; productCount: number }>; items: PreviouslyPurchasedProductDto[]; totalCount: number }>;
  listPlannedShipments(userId: string, input?: { page?: number | string | null }): Promise<{
    shipments: PlannedShipmentDto[];
    page: number;
    totalPages: number;
    total: number;
  }>;
  list(userId: string, input: PartnerOrderHistoryListInput): Promise<{
    orders: PartnerOrderHistorySummaryDto[];
    from: string;
    to: string;
    filter: PartnerOrderHistoryFilter;
    search: string;
    page: number;
    totalPages: number;
    total: number;
    syncState: PartnerOrderHistorySyncState | null;
    bootstrapState: OrderHistoryBootstrapState | null;
  }>;
  get(userId: string, orderId: string): Promise<PartnerOrderHistoryDetailDto>;
  syncOwnCompany(userId: string, mode: PartnerOrderHistorySyncMode): Promise<PartnerOrderHistorySyncResult>;
  syncCompany(companyId: string, counterpartyRef: string, mode: PartnerOrderHistorySyncMode): Promise<PartnerOrderHistorySyncResult>;
  createDateChangeRequest(userId: string, orderHistoryId: string, requestedDate: string, comment: string): Promise<OrderDateChangeRequest>;
  cancelDateChangeRequest(userId: string, requestId: string): Promise<OrderDateChangeRequest>;
}

export class DefaultPartnerOrderHistoryService implements PartnerOrderHistoryService {
  constructor(
    private readonly historyRepository: PartnerOrderHistoryRepository,
    private readonly portalOrderRepository: PartnerOrderRepository,
    private readonly companyAccessService: CompanyAccessService,
    private readonly permissionService: PermissionService,
    private readonly orderProvider?: OrderProvider,
    private readonly dateChangeRepository?: OrderDateChangeRequestRepository,
    private readonly productReferenceService?: ProductReferenceService,
    private readonly purchaseCurrentService?: PurchaseCurrentService,
  ) {}

  async listPreviouslyPurchasedProducts(
    userId: string,
    input: { categoryIds?: string[]; limit?: number; offset?: number; period?: EffectiveRollingPeriod; search?: string | null } = {},
  ): Promise<{ allCount: number; categories: Array<{ id: string; external1cId: string | null; parentId: null; name: string; slug: string; productCount: number }>; items: PreviouslyPurchasedProductDto[]; totalCount: number }> {
    const context = await this.resolveContext(userId, ORDERS_VIEW_PERMISSION);
    if (!this.historyRepository.listPreviouslyPurchasedProducts) {
      throw new InvalidStateError("Previously purchased products are unavailable.");
    }
    const result = await this.historyRepository.listPreviouslyPurchasedProducts(purchaseQuery(context.company.id, input));
    return {
      allCount: result.allCount,
      items: result.items.map((record) => {
        const commercial = projectProductCommercialSnapshot(
          record.product.commercialSnapshot,
          { canViewPartnerPrice: true, canViewRetailPrice: true },
        );
        return {
          id: record.product.id,
          sku: record.product.sku,
          name: record.product.name,
          slug: record.product.slug,
          imageUrl: record.product.imageUrl,
          categoryId: record.product.category?.id ?? null,
          categoryName: record.product.category?.name ?? null,
          categorySlug: record.product.category?.slug ?? null,
          commercialView: commercial,
          purchaseCount: record.purchaseCount,
          totalQuantity: record.totalQuantity,
          lastPurchasedAt: record.lastPurchasedAt,
          lastQuantity: record.lastQuantity,
          repeatPurchaseDue: record.repeatPurchaseDue,
        };
      }),
      categories: result.categories,
      totalCount: result.totalCount,
    };
  }

  async listMyPurchasedProducts(
    userId: string, input: MyPurchasedProductsInput = {},
  ): Promise<PurchasedProductPage<MyPurchasedProductDto>> {
    const context = await this.resolveContext(userId, ORDERS_VIEW_PERMISSION);
    const companyId = context.company.id;
    await this.permissionService.ensurePermission(userId, companyId, "catalog.view");
    if (!this.historyRepository.listMyPurchasedProducts || !this.purchaseCurrentService) {
      throw new InvalidStateError("Purchased products are unavailable.");
    }
    const result = await this.historyRepository.listMyPurchasedProducts({
      ...purchaseQuery(companyId, input),
      sort: input.sort === "name" || input.sort === "frequent" ? input.sort : "recent",
    });
    const currentByProduct = result.items.length ? await this.purchaseCurrentService.getForProducts(
      userId, companyId,
      result.items.flatMap((item) => item.id ? [item.id] : []),
      result.items.map((item) => item.lineId),
    ) : new Map<string, PurchaseCurrentDto>();
    return {
      ...result,
      items: result.items.map((item) => {
        const current = currentByProduct.get(item.lineId)
          ?? (item.id ? currentByProduct.get(item.id) : undefined)
          ?? emptyPurchaseCurrent();
        return {
          ...item,
          current,
          imageUrl: current.imageUrl,
          commercialView: current.commercialView ?? null,
        };
      }),
    };
  }

  async list(userId: string, input: PartnerOrderHistoryListInput) {
    const context = await this.resolveContext(userId, ORDERS_VIEW_PERMISSION);
    const filter = parseFilter(input.filter);
    const search = normalizeSearch(input.search);
    const page = parsePage(input.page);
    const from = normalizeHistoryDate(input.from);
    const to = normalizeHistoryDate(input.to);
    if (from && to && from > to) throw new InvalidStateError("Invalid order date range.");
    const [result, permissions, syncState, bootstrapState] = await Promise.all([
      this.historyRepository.listVisible({
        companyId: context.company.id,
        filter,
        search: search || null,
        from: from || null,
        to: to || null,
        offset: (page - 1) * LIST_PAGE_SIZE,
        limit: LIST_PAGE_SIZE,
      }),
      this.permissionService.getEffectivePermissionContext(userId, context.company.id),
      this.historyRepository.getSyncState(context.company.id),
      this.historyRepository.getBootstrapState?.(context.company.id) ?? Promise.resolve(null),
    ]);
    const { canViewPartnerPrice } = resolveCommercialVisibility(permissions);
    const canManage = [ORDERS_MANAGE_PERMISSION, "cart.manage", "catalog.view"]
      .every((code) => permissions.effectivePermissionCodes.includes(code));
    return {
      orders: result.items.map((order) => ({
        ...toSummary(order, canViewPartnerPrice),
        canRepeat: canManage && order.oneCPosted && !order.portalFallback && order.positionCount > 0,
        companyName: context.company.displayName,
        projectName: order.projectName ?? null,
        documentCount: order.documentCount ?? 0,
      })),
      filter,
      search,
      from,
      to,
      page,
      totalPages: Math.max(1, Math.ceil(result.total / LIST_PAGE_SIZE)),
      total: result.total,
      syncState,
      bootstrapState,
      freshness: evaluateFreshness(syncState?.finishedAt ?? syncState?.lastIncrementalSyncAt ?? syncState?.lastSuccessfulFullSyncAt, "activeOrder", "Заказы"),
    };
  }

  async listPlannedShipments(userId: string, input: { page?: number | string | null } = {}) {
    const context = await this.resolveContext(userId, ORDERS_VIEW_PERMISSION);
    const canViewPartnerPrice = await this.canViewPartnerPrice(
      userId,
      context.company.id,
    );
    if (!this.historyRepository.listPlannedShipments) throw new InvalidStateError("Planned shipments are unavailable.");
    const page = parsePage(input.page);
    const result = await this.historyRepository.listPlannedShipments({
      companyId: context.company.id,
      page,
      pageSize: PLANNED_SHIPMENT_PAGE_SIZE,
    });
    const requests = this.dateChangeRepository
      ? await this.dateChangeRepository.listLatestByOrderIds(result.items.map((order) => order.id))
      : new Map();
    return {
      shipments: result.items.map((order) => {
        const summary = toSummary(order, canViewPartnerPrice);
        const indicator = getPlannedShipmentIndicator(order.oneCDeliveryDate!);
        const request = requests.get(order.id);
        return { ...summary, ...indicator, dateChangeRequest: request ? {
          id: request.id,
          requestedDate: request.requestedDate,
          status: request.status,
          statusLabel: dateChangeStatusLabel(request.status),
          awaitingOneC: request.status === "approved" && !request.synchronizedAt && request.requestedDate !== order.oneCDeliveryDate,
          reviewComment: request.reviewComment,
        } : null };
      }),
      page,
      totalPages: Math.max(1, Math.ceil(result.total / PLANNED_SHIPMENT_PAGE_SIZE)),
      total: result.total,
    };
  }

  async createDateChangeRequest(userId: string, orderHistoryId: string, requestedDate: string, comment: string) {
    const context = await this.resolveContext(userId, ORDERS_MANAGE_PERMISSION);
    if (!this.dateChangeRepository) throw new InvalidStateError("Date-change requests are unavailable.");
    const order = await this.historyRepository.findVisibleById(requirePortalUuid(orderHistoryId));
    if (!order || order.companyId !== context.company.id || order.oneCDeletionMark || !order.partnerVisible || order.oneCStateCode === "completed" || !order.oneCDeliveryDate) throw new NotFoundError("Order was not found.");
    const date = normalizeRequestedDate(requestedDate);
    if (date === order.oneCDeliveryDate) throw new InvalidStateError("Choose a date different from the current shipment date.");
    const normalizedComment = comment.trim();
    if (normalizedComment.length > 1000) throw new InvalidStateError("Comment is too long.");
    try {
      return await this.dateChangeRepository.create({ orderHistoryId: order.id, requestedDate: date, comment: normalizedComment || null });
    } catch (error) {
      if (error instanceof OrderDateChangeRepositoryError && error.code === "23505") {
        throw new InvalidStateError("A pending date-change request already exists.");
      }
      throw error;
    }
  }

  async cancelDateChangeRequest(userId: string, requestId: string) {
    await this.resolveContext(userId, ORDERS_MANAGE_PERMISSION);
    if (!this.dateChangeRepository) throw new InvalidStateError("Date-change requests are unavailable.");
    return this.dateChangeRepository.cancel(requirePortalUuid(requestId));
  }

  async get(userId: string, orderId: string): Promise<PartnerOrderHistoryDetailDto> {
    const normalizedOrderId = requirePortalUuid(orderId);
    const [context, aggregate] = await Promise.all([
      this.resolveContext(userId, ORDERS_VIEW_PERMISSION),
      this.historyRepository.getDetailAggregate?.(normalizedOrderId),
    ]);
    if (aggregate) {
      if (aggregate.order.companyId !== context.company.id || !aggregate.order.partnerVisible
        || aggregate.order.oneCDeletionMark) throw new NotFoundError("Order was not found.");
      const current = await this.purchaseCurrentService?.getForProducts(
        userId, context.company.id, aggregate.productReferences.map((item) => item.productId),
        aggregate.items.map((item) => item.id), false,
      );
      const referenceByProduct = new Map(
        aggregate.productReferences.map((reference) => [reference.productId, reference]),
      );
      const lineInputs = aggregate.items.map((item) => ({
        ...toDetailLine(item, aggregate.canViewPartnerPrice, aggregate.order.currencyCode, aggregate.submissionVat?.[item.id]),
        current: current?.get(item.id) ?? emptyPurchaseCurrent(),
        productId: item.productId,
      }));
      const snapshot = aggregate.portalSnapshot;
      const snapshotCurrency = snapshot?.currencyCode
        ?? snapshot?.items.find((item) => item.currencyCode)?.currencyCode
        ?? null;
      const snapshotTotal = snapshot?.documentTotal ?? null;
      return {
        ...toSummary(aggregate.order, aggregate.canViewPartnerPrice),
        canRepeat: lineInputs.some((line) => line.current.canRepeat),
        companyName: aggregate.companyName,
        originType: aggregate.order.originType,
        originLabel: aggregate.order.originType === "partner_platform"
          ? null
          : "Заказ из истории Novotech",
        lines: lineInputs.map(({ productId, ...line }) => ({
          ...line,
          product: productId ? referenceByProduct.get(productId) ?? null : null,
        })),
        timeline: aggregate.events.map(toTimelineEvent),
        portalSnapshot: snapshot ? {
          ...(aggregate.canViewPartnerPrice && snapshotTotal !== null && snapshotCurrency
            ? { total: formatMoney(snapshotTotal, snapshotCurrency) }
            : {}),
          lines: snapshot.items.map((item) => ({
            product: referenceByProduct.get(item.productId) ?? null,
            productName: item.productName,
            sku: item.sku,
            quantity: item.quantity,
            ...(aggregate.canViewPartnerPrice
              && item.currencyCode
              && item.partnerUnitPrice !== null
              && item.lineTotal !== null
              ? {
                  unitPrice: formatMoney(item.partnerUnitPrice, item.currencyCode),
                  lineTotal: formatMoney(item.lineTotal, item.currencyCode),
                }
              : {}),
          })),
        } : null,
        documents: aggregate.documents,
      };
    }

    const canViewPartnerPrice = await this.canViewPartnerPrice(
      userId,
      context.company.id,
    );
    const order = await this.historyRepository.findVisibleById(normalizedOrderId);
    if (!order || order.companyId !== context.company.id || order.oneCDeletionMark || !order.partnerVisible) {
      const receipt = await this.loadPortalOrderAttempt(
        userId,
        normalizedOrderId,
        context.company.id,
        context.company.displayName,
        canViewPartnerPrice,
      );
      if (receipt) return receipt;
      throw new NotFoundError("Order was not found.");
    }
    const [items, events, portalSnapshot] = await Promise.all([
      this.historyRepository.listItemsByOrderIds([order.id]),
      this.historyRepository.listEvents(order.id),
      this.loadPortalSnapshot(order, canViewPartnerPrice),
    ]);
    const lineInputs = items.map((item) => ({
      ...toDetailLine(item, canViewPartnerPrice, order.currencyCode),
      productId: item.productId,
    }));
    const referenceByProduct = await this.resolveProductReferences(userId, [
      ...lineInputs.map((line) => line.productId),
      ...(portalSnapshot?.lines.map((line) => line.productId) ?? []),
    ]);
    return {
      ...toSummary(order, canViewPartnerPrice),
      companyName: context.company.displayName,
      originType: order.originType,
      originLabel: order.originType === "partner_platform" ? null : "Заказ из истории Novotech",
      lines: lineInputs.map(({ productId, ...line }) => ({
        ...line,
        product: productId ? referenceByProduct.get(productId) ?? null : null,
      })),
      timeline: events.map(toTimelineEvent),
      portalSnapshot: portalSnapshot ? {
        ...portalSnapshot,
        lines: portalSnapshot.lines.map(({ productId, ...line }) => ({
          ...line,
          product: referenceByProduct.get(productId) ?? null,
        })),
      } : null,
      documents: [],
    };
  }

  private async loadPortalOrderAttempt(
    userId: string,
    orderId: string,
    companyId: string,
    companyName: string,
    canViewPartnerPrice: boolean,
  ): Promise<PartnerOrderHistoryDetailDto | null> {
    const order = await this.portalOrderRepository.findById(orderId);
    if (!order || order.companyId !== companyId) {
      return null;
    }

    const portalSubmissionState = projectPartnerOrderReconciliationState(order).state;
    const confirmed = portalSubmissionState === "confirmed_created";
    if (
      (confirmed && (
        order.authoritativePresence === "confirmed_missing_from_1c"
        || !order.external1cNumber
        || !order.external1cDate
      ))
      || (!confirmed && portalSubmissionState === "failed"
        && order.integrationStatus !== PartnerOrderIntegrationStatus.ConfirmedNotCreated)
    ) return null;

    const items = await this.portalOrderRepository.listItems(order.id);
    const synchronizedAt = order.confirmedAt ?? order.submittedAt ?? order.updatedAt;
    const formattedTotal = canViewPartnerPrice
      && order.documentTotal !== null
      && order.currencyCode
      ? formatMoney(order.documentTotal, order.currencyCode)
      : undefined;
    const productIds = items.map((item) => item.productId);
    const [references, current] = await Promise.all([
      this.resolveProductReferences(userId, productIds),
      this.purchaseCurrentService?.getForProducts(userId, companyId, productIds, [], false),
    ]);
    const taxes = canViewPartnerPrice ? portalVatByLine(order.payloadSnapshot, items) : undefined;
    const lines = items.map((item) => ({
      product: references.get(item.productId) ?? null,
      current: current?.get(item.productId) ?? emptyPurchaseCurrent(),
      productName: item.productName,
      model: item.productName,
      sku: item.sku,
      quantity: item.quantity,
      ...(canViewPartnerPrice
        ? {
            currencyCode: item.currencyCode,
            vat: taxes?.get(item.id),
            unitPrice: formatMoney(item.partnerUnitPrice, item.currencyCode),
            lineTotal: formatMoney(item.lineTotal, item.currencyCode),
          }
        : {}),
    }));

    return {
      id: order.id,
      canRepeat: false,
      primaryLabel: order.external1cNumber
        ? `№ ${order.external1cNumber}`
        : "Заказ партнёра",
      statusLabel: confirmed ? "Обрабатывается" : "Статус уточняется",
      statusCode: confirmed ? "processing" : "unknown",
      posted: false,
      documentDate: order.external1cDate ?? order.createdAt,
      deliveryDate: order.requestedDeliveryDate,
      ...(formattedTotal ? { documentTotal: formattedTotal } : {}),
      positionCount: items.length,
      totalUnitCount: items.reduce((total, item) => total + item.quantity, 0),
      lastSynchronizedAt: synchronizedAt,
      freshness: evaluateFreshness(
        synchronizedAt,
        "activeOrder",
        "Подтверждено",
      ),
      companyName,
      originType: "partner_platform",
      originLabel: null,
      portalSubmissionState,
      lines,
      timeline: confirmed ? [{
        eventType: "received_by_one_c",
        label: "Заказ получен 1С",
        occurredAt: synchronizedAt,
      }] : [],
      portalSnapshot: confirmed ? {
        ...(formattedTotal ? { total: formattedTotal } : {}),
        lines,
      } : null,
      documents: [],
    };
  }

  async syncOwnCompany(userId: string, mode: PartnerOrderHistorySyncMode): Promise<PartnerOrderHistorySyncResult> {
    const context = await this.resolveContext(userId, ORDERS_MANAGE_PERMISSION);
    const counterpartyRef = context.company.external1cId?.trim();
    if (!counterpartyRef) throw new OrderHistorySyncError("ORDER_HISTORY_COMPANY_MAPPING_MISSING");
    return this.syncCompany(context.company.id, counterpartyRef, mode);
  }

  async syncCompany(companyId: string, counterpartyRef: string, mode: PartnerOrderHistorySyncMode): Promise<PartnerOrderHistorySyncResult> {
    if (!this.orderProvider) throw new InvalidStateError("Order history synchronization provider is unavailable.");
    const orderProvider = this.orderProvider;
    const context = { company: { id: companyId } };
    const current = this.historyRepository.getSyncStateForAutomation
      ? await this.historyRepository.getSyncStateForAutomation(context.company.id)
      : await this.historyRepository.getSyncState(context.company.id);
    const effectiveMode: PartnerOrderHistorySyncMode = current?.lastSuccessfulFullSyncAt ? mode : "full";
    if (effectiveMode === "incremental") {
      if (!current) throw new InvalidStateError("Order history synchronization state is unavailable.");
      return this.syncIncrementalCompany(companyId, counterpartyRef, current);
    }

    const syncId = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    const lockResult = await this.historyRepository.startSync({ companyId: context.company.id, counterpartyRef, syncId, mode: effectiveMode });
    if (lockResult === "locked") throw new OrderHistorySyncError("ORDER_HISTORY_LOCKED");
    console.info({
      event: lockResult === "stale_lock_recovered" ? "stale_lock_recovered" : "partner_order_history_sync_started",
      syncId,
      companyId: context.company.id,
      counterpartyRef,
      mode: effectiveMode,
      startedAt,
    });
    let cursor: string | null = null;
    let page = 0;
    let received = 0;
    let inserted = 0;
    let updated = 0;
    let hidden = 0;
    let lastSourceVersion: string | null = null;
    let rawReceived = 0;
    let duplicatesIgnored = 0;
    let linesFetched = 0;
    let rejected = 0;
    let enrichmentWarnings = 0;
    let lineWarnings = 0;
    let lastCommittedPage = 0;
    const rowsPerPage: number[] = [];
    const seenOrders = new Map<string, SalesOrderHistoryDTO>();
    const deferredDeletedOrders: SalesOrderHistoryDTO[] = [];

    try {
      do {
        if (page >= MAX_PAGES) throw new Error("1C order history exceeded the safe page limit.");
        console.info({ event: "partner_order_history_sync_page_started", syncId, page: page + 1, cursor, top: PAGE_SIZE });
        const result = await orderProvider.fetchSalesOrderHistory({
          partnerCompanyReference: { providerCode: "one-c", externalId: counterpartyRef, externalType: "counterparty" },
          page: { limit: PAGE_SIZE, cursor },
          historySyncContext: { syncId, page: page + 1 },
        });
        rawReceived += result.rawRowCount;
        linesFetched += result.lineRowCount;
        rejected += result.rejectedRowCount;
        enrichmentWarnings += result.enrichmentWarningCount;
        lineWarnings += result.lineWarningCount;
        const failedLineReferences = new Set(result.lineReadFailedReferences.map((reference) => reference.toLowerCase()));
        rowsPerPage.push(result.rawRowCount);
        const uniquePageOrders: SalesOrderHistoryDTO[] = [];
        for (const order of result.items) {
          const reference = order.reference.externalId.toLowerCase();
          const existing = seenOrders.get(reference);
          if (existing) {
            duplicatesIgnored += 1;
            if (!sameHistoryRecord(existing, order)) {
              throw new Error("1C returned conflicting versions of the same order during an unordered scan.");
            }
            continue;
          }
          seenOrders.set(reference, order);
          uniquePageOrders.push(order);
        }
        duplicatesIgnored += result.duplicateRowCount;
        if (result.rawRowCount > 0 && uniquePageOrders.length === 0) {
          throw new Error("1C order history pagination repeated a page without new order references.");
        }
        const visibleOrders = uniquePageOrders.filter((order) =>
          !order.deletionMark && !failedLineReferences.has(order.reference.externalId.toLowerCase()));
        deferredDeletedOrders.push(...uniquePageOrders.filter((order) => order.deletionMark));
        const batch = visibleOrders.length > 0
          ? await this.historyRepository.upsertBatch({
              companyId: context.company.id,
              syncId,
              syncedAt: startedAt,
              orders: visibleOrders,
            })
          : { inserted: 0, updated: 0, hidden: 0 };
        lastCommittedPage = page + 1;
        console.info({
          event: "partner_order_history_sync_page_persisted",
          syncId,
          page: page + 1,
          cursor,
          rowsReceived: result.rawRowCount,
          uniqueRowsReceived: uniquePageOrders.length,
          duplicatesIgnored: result.duplicateRowCount + (result.items.length - uniquePageOrders.length),
          lineRowsReceived: result.lineRowCount,
          inserted: batch.inserted,
          updated: batch.updated,
          hidden: batch.hidden,
          enrichmentWarnings: result.enrichmentWarningCount,
          lineWarnings: result.lineWarningCount,
          quarantinedOrders: failedLineReferences.size,
          committed: visibleOrders.length > 0,
          nextCursor: result.nextCursor,
        });
        received += uniquePageOrders.length;
        inserted += batch.inserted;
        updated += batch.updated;
        hidden += batch.hidden;
        lastSourceVersion = result.items.at(-1)?.sourceVersion ?? lastSourceVersion;
        cursor = result.nextCursor;
        page += 1;
      } while (cursor !== null);

      if (deferredDeletedOrders.length > 0) {
        const deletionBatch = await this.historyRepository.upsertBatch({
          companyId: context.company.id,
          syncId,
          syncedAt: startedAt,
          orders: deferredDeletedOrders,
        });
        inserted += deletionBatch.inserted;
        updated += deletionBatch.updated;
        hidden += deletionBatch.hidden;
      }

      await this.historyRepository.completeSync({
        companyId: context.company.id,
        syncId,
        mode: effectiveMode,
        lastSourceVersion,
        received,
        inserted,
        updated,
        hidden,
        incrementalDateWatermark: null,
        metrics: {
          cursorStart: null,
          cursorEnd: null,
          overlapStart: null,
          headersReceived: received,
          newOrders: inserted,
          changedOrders: updated,
          unchangedOrders: 0,
          lineRequests: received - deferredDeletedOrders.length,
          existenceRefsChecked: 0,
          existsCount: 0,
          deletedCount: hidden,
          absentCount: 0,
          unknownCount: 0,
          oneCRequestCount: page + received - deferredDeletedOrders.length,
          oneCDurationMs: Date.now() - Date.parse(startedAt),
          dbWrites: inserted + updated + hidden,
          totalDurationMs: Date.now() - Date.parse(startedAt),
        },
      });
      console.info({ event: "partner_order_history_sync_completed", syncId, pages: page, rowsPerPage, rawReceived, received, duplicatesIgnored, linesFetched, rejected, inserted, updated, hidden, enrichmentWarnings, lineWarnings });
      const totalDurationMs = Date.now() - Date.parse(startedAt);
      return { syncId, pagesFetched: page, rowsPerPage, rawReceived, received, duplicatesIgnored, linesFetched, rejected, inserted, updated, hidden, enrichmentWarnings, lineWarnings, newOrders: inserted, changedOrders: updated, unchangedOrders: 0, existenceRefsChecked: 0, oneCRequestCount: page + received - deferredDeletedOrders.length, oneCDurationMs: totalDurationMs, dbWrites: inserted + updated + hidden, totalDurationMs };
    } catch (error) {
      const syncError = classifyOrderHistorySyncError(error, lastCommittedPage > 0);
      console.error({
        event: "partner_order_history_sync_failed",
        syncId,
        companyId: context.company.id,
        counterpartyRef,
        page: page + 1,
        cursor,
        top: PAGE_SIZE,
        received,
        inserted,
        updated,
        hidden,
        rawReceived,
        uniqueReceived: received,
        duplicatesIgnored,
        linesFetched,
        rejected,
        enrichmentWarnings,
        lineWarnings,
        lastCommittedPage,
        deletionRowsDeferred: deferredDeletedOrders.length,
        safeErrorCode: syncError.code,
        correlationId: syncError.correlationId,
        errorType: error?.constructor?.name ?? typeof error,
        errorName: error instanceof Error ? error.name : null,
      });
      await this.historyRepository.failSync({
        companyId: context.company.id,
        syncId,
        safeError: `Не удалось обновить историю заказов. Код события: ${syncError.correlationId}.`,
      });
      throw syncError;
    }
  }

  private async syncIncrementalCompany(
    companyId: string,
    counterpartyRef: string,
    current: PartnerOrderHistorySyncState,
  ): Promise<PartnerOrderHistorySyncResult> {
    if (!this.orderProvider?.fetchSalesOrderHistoryByReferences
      || !this.orderProvider.verifySalesOrderHistoryReferences
      || !this.historyRepository.listKnownHeaders
      || !this.historyRepository.listExistenceVerificationCandidates
      || !this.historyRepository.applyExistenceResults) {
      throw new InvalidStateError("Incremental order history synchronization is unavailable.");
    }
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const syncId = crypto.randomUUID();
    const cursorStart = current.incrementalDateWatermark ?? current.lastSuccessfulFullSyncAt ?? startedAt;
    const overlapStart = new Date(Math.max(0, Date.parse(cursorStart) - INCREMENTAL_OVERLAP_MS)).toISOString();
    const lockResult = await this.historyRepository.startSync({ companyId, counterpartyRef, syncId, mode: "incremental" });
    if (lockResult === "locked") throw new OrderHistorySyncError("ORDER_HISTORY_LOCKED");

    let cursor: string | null = null;
    let page = 0;
    let headersReceived = 0;
    let newOrders = 0;
    let changedOrders = 0;
    let unchangedOrders = 0;
    let inserted = 0;
    let updated = 0;
    let hidden = 0;
    let restored = 0;
    let linesFetched = 0;
    let lineRequests = 0;
    let rejected = 0;
    let enrichmentWarnings = 0;
    let lineWarnings = 0;
    let oneCRequestCount = 0;
    let oneCDurationMs = 0;
    let dbWrites = 0;
    let watermark = cursorStart;
    const rowsPerPage: number[] = [];
    const seen = new Map<string, string | null>();

    try {
      do {
        if (page >= MAX_PAGES) throw new Error("1C incremental order history exceeded the safe page limit.");
        const sourceStarted = performance.now();
        const headers = await this.orderProvider.fetchSalesOrderHistory({
          partnerCompanyReference: { providerCode: "one-c", externalId: counterpartyRef, externalType: "counterparty" },
          page: { limit: PAGE_SIZE, cursor },
          historySyncContext: { syncId, page: page + 1 },
          historyReadMode: "incremental_headers",
          historyDateFrom: overlapStart,
        });
        oneCDurationMs += performance.now() - sourceStarted;
        oneCRequestCount += headers.requestCount ?? 1;
        headersReceived += headers.items.length;
        rejected += headers.rejectedRowCount;
        rowsPerPage.push(headers.rawRowCount);
        const pageHeaders: SalesOrderHistoryDTO[] = [];
        for (const header of headers.items) {
          const ref = header.reference.externalId.toLowerCase();
          const previousVersion = seen.get(ref);
          if (seen.has(ref)) {
            if (previousVersion !== header.sourceVersion) throw new Error("1C incremental scan returned conflicting DataVersion values.");
            continue;
          }
          seen.set(ref, header.sourceVersion);
          pageHeaders.push(header);
          if (!watermark || Date.parse(header.documentDate) > Date.parse(watermark)) watermark = header.documentDate;
        }
        const known = await this.historyRepository.listKnownHeaders(companyId, pageHeaders.map((header) => header.reference.externalId));
        const knownByRef = new Map(known.map((header) => [header.external1cOrderRef.toLowerCase(), header]));
        const detailReferences: SalesOrderHistoryDTO[] = [];
        const deletionResults: import("../repositories").OrderHistoryExistenceResult[] = [];
        for (const header of pageHeaders) {
          const local = knownByRef.get(header.reference.externalId.toLowerCase());
          if (header.deletionMark) {
            if (local) deletionResults.push({ external1cOrderRef: header.reference.externalId, status: "deletion_marked" });
            continue;
          }
          if (!local) {
            newOrders += 1;
            detailReferences.push(header);
          } else if (local.oneCSourceVersion !== header.sourceVersion || !local.partnerVisible || local.oneCDeletionMark) {
            changedOrders += 1;
            detailReferences.push(header);
          } else {
            unchangedOrders += 1;
          }
        }
        if (detailReferences.length) {
          const detailStarted = performance.now();
          const details = await this.orderProvider.fetchSalesOrderHistoryByReferences({
            partnerCompanyReference: { providerCode: "one-c", externalId: counterpartyRef, externalType: "counterparty" },
            orderReferences: detailReferences.map((header) => header.reference),
            historySyncContext: { syncId, page: page + 1 },
          });
          oneCDurationMs += performance.now() - detailStarted;
          oneCRequestCount += details.requestCount ?? detailReferences.length;
          lineRequests += detailReferences.length;
          linesFetched += details.lineRowCount;
          lineWarnings += details.lineWarningCount;
          enrichmentWarnings += details.enrichmentWarningCount;
          if (details.lineReadFailedReferences.length) throw new Error("1C changed order lines were not read completely.");
          const normalized = details.items.map((order) => ({
            ...order,
            currencyCode: order.currencyCode ?? knownByRef.get(order.reference.externalId.toLowerCase())?.currencyCode ?? null,
          }));
          const batch = await this.historyRepository.upsertBatch({ companyId, syncId, syncedAt: startedAt, orders: normalized });
          inserted += batch.inserted;
          updated += batch.updated;
          hidden += batch.hidden;
          dbWrites += batch.inserted + batch.updated + batch.hidden;
        }
        if (deletionResults.length) {
          const result = await this.historyRepository.applyExistenceResults({ companyId, syncId, verifiedAt: startedAt, results: deletionResults });
          hidden += result.hidden;
          restored += result.restored;
          dbWrites += result.updated;
        }
        cursor = headers.nextCursor;
        page += 1;
      } while (cursor !== null);

      const candidates = await this.historyRepository.listExistenceVerificationCandidates({ companyId, limit: EXISTENCE_BATCH_SIZE });
      let existsCount = 0;
      let deletedCount = 0;
      let absentCount = 0;
      let unknownCount = 0;
      if (candidates.length) {
        const verify = await this.orderProvider.verifySalesOrderHistoryReferences({
          partnerCompanyReference: { providerCode: "one-c", externalId: counterpartyRef, externalType: "counterparty" },
          orderReferences: candidates.map((order) => ({ providerCode: "one-c", externalId: order.external1cOrderRef, externalType: "customer-order" })),
          historySyncContext: { syncId, page: page + 1 },
        });
        oneCRequestCount += verify.requestCount;
        oneCDurationMs += verify.requestDurationMs;
        const candidateByRef = new Map(candidates.map((order) => [order.external1cOrderRef.toLowerCase(), order]));
        const changed = verify.results.filter((result) => result.status === "exists" && result.header)
          .filter((result) => {
            const local = candidateByRef.get(result.reference.externalId.toLowerCase());
            return local && (local.oneCSourceVersion !== result.header?.sourceVersion || !local.partnerVisible || local.oneCDeletionMark);
          });
        if (changed.length) {
          const detailStarted = performance.now();
          const details = await this.orderProvider.fetchSalesOrderHistoryByReferences({
            partnerCompanyReference: { providerCode: "one-c", externalId: counterpartyRef, externalType: "counterparty" },
            orderReferences: changed.map((result) => result.reference),
            historySyncContext: { syncId, page: page + 1 },
          });
          oneCDurationMs += performance.now() - detailStarted;
          oneCRequestCount += details.requestCount ?? changed.length;
          lineRequests += changed.length;
          linesFetched += details.lineRowCount;
          const normalized = details.items.map((order) => ({
            ...order,
            currencyCode: order.currencyCode ?? candidateByRef.get(order.reference.externalId.toLowerCase())?.currencyCode ?? null,
          }));
          const batch = await this.historyRepository.upsertBatch({ companyId, syncId, syncedAt: startedAt, orders: normalized });
          inserted += batch.inserted;
          updated += batch.updated;
          hidden += batch.hidden;
          dbWrites += batch.inserted + batch.updated + batch.hidden;
        }
        const existenceResults = verify.results.map((result) => ({
          external1cOrderRef: result.reference.externalId,
          status: result.status,
        }));
        for (const result of existenceResults) {
          if (result.status === "exists") existsCount += 1;
          else if (result.status === "deletion_marked") deletedCount += 1;
          else if (result.status === "absent") absentCount += 1;
          else unknownCount += 1;
        }
        const applied = await this.historyRepository.applyExistenceResults({ companyId, syncId, verifiedAt: startedAt, results: existenceResults });
        hidden += applied.hidden;
        restored += applied.restored;
        dbWrites += applied.updated;
      }

      const totalDurationMs = Date.now() - startedAtMs;
      const metrics = {
        cursorStart,
        cursorEnd: watermark,
        overlapStart,
        headersReceived,
        newOrders,
        changedOrders,
        unchangedOrders,
        lineRequests,
        existenceRefsChecked: candidates.length,
        existsCount,
        deletedCount,
        absentCount,
        unknownCount,
        oneCRequestCount,
        oneCDurationMs,
        dbWrites,
        totalDurationMs,
      };
      await this.historyRepository.completeSync({
        companyId,
        syncId,
        mode: "incremental",
        lastSourceVersion: null,
        received: headersReceived,
        inserted,
        updated,
        hidden,
        incrementalDateWatermark: watermark,
        metrics,
      });
      console.info({ event: "partner_order_history_incremental_completed", syncId, companyId, restored, ...metrics });
      return {
        syncId,
        pagesFetched: page,
        rowsPerPage,
        rawReceived: headersReceived,
        received: headersReceived,
        duplicatesIgnored: headersReceived - seen.size,
        linesFetched,
        rejected,
        inserted,
        updated,
        hidden,
        enrichmentWarnings,
        lineWarnings,
        newOrders,
        changedOrders,
        unchangedOrders,
        existenceRefsChecked: candidates.length,
        oneCRequestCount,
        oneCDurationMs,
        dbWrites,
        totalDurationMs,
      };
    } catch (error) {
      const syncError = classifyOrderHistorySyncError(error, dbWrites > 0);
      await this.historyRepository.failSync({
        companyId,
        syncId,
        safeError: `Не удалось обновить историю заказов. Код события: ${syncError.correlationId}.`,
      });
      throw syncError;
    }
  }

  private async loadPortalSnapshot(
    order: PartnerOrderHistory,
    canViewPartnerPrice: boolean,
  ) {
    if (!order.portalOrderId) return null;
    const portalOrder = await this.portalOrderRepository.findById(order.portalOrderId);
    if (!portalOrder || portalOrder.companyId !== order.companyId) return null;
    const items = await this.portalOrderRepository.listItems(portalOrder.id);
    const currency = portalOrder.currencyCode ?? items[0]?.currencyCode ?? null;
    if (!currency) return null;
    const total = portalOrder.documentTotal;
    return {
      ...(canViewPartnerPrice && total !== null ? { total: formatMoney(total, currency) } : {}),
      lines: items.map((item) => ({
        productId: item.productId,
        productName: item.productName,
        sku: item.sku,
        quantity: item.quantity,
        ...(canViewPartnerPrice
          ? {
              unitPrice: formatMoney(item.partnerUnitPrice, item.currencyCode),
              lineTotal: formatMoney(item.lineTotal, item.currencyCode),
            }
          : {}),
      })),
    };
  }

  private async resolveProductReferences(
    userId: string,
    productIds: Array<string | null>,
  ): Promise<Map<string, ProductReferenceDto>> {
    const ids = [...new Set(productIds.filter((id): id is string => Boolean(id)))];
    const references = this.productReferenceService && ids.length
      ? await this.productReferenceService.getProductReferencesByIds(userId, ids)
      : [];
    console.info({
      event: "order_product_reference_enrichment_completed",
      productReferences: ids.length,
      mappedImages: references.filter((item) => item.thumbnail).length,
      fallbackImages: references.filter((item) => !item.thumbnail).length,
      unmappedLines: ids.length - references.length,
    });
    return new Map(references.map((reference) => [reference.productId, reference]));
  }

  private async resolveContext(userId: string, permission: string) {
    const memberships = await this.companyAccessService.getOwnMemberships(userId);
    const membership = memberships.find((item) => item.status === MembershipStatus.Active);
    const context = await this.companyAccessService.getActiveCompanyContext(userId, membership?.companyId ?? "");
    await this.permissionService.ensurePermission(userId, context.company.id, permission);
    return context;
  }

  private async canViewPartnerPrice(
    userId: string,
    companyId: string,
  ): Promise<boolean> {
    const context = await this.permissionService.getEffectivePermissionContext(
      userId,
      companyId,
    );
    return resolveCommercialVisibility(context).canViewPartnerPrice;
  }
}

function purchaseQuery(companyId: string, input: MyPurchasedProductsInput): PurchasedProductQuery {
  return {
    categoryIds: normalizeUuidList(input.categoryIds),
    companyId,
    limit: boundedInteger(input.limit, 20, 1, 24),
    offset: boundedInteger(input.offset, 0, 0, 5000),
    period: resolveRollingPeriod(input.period),
    search: normalizeProductSearch(input.search),
  };
}

function normalizeHistoryDate(value: string | null | undefined): string {
  if (!value) return "";
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new InvalidStateError("Invalid order date.");
  }
  return value;
}

function toSummary(
  order: PartnerOrderHistoryListRow,
  canViewPartnerPrice: boolean,
): PartnerOrderHistorySummaryDto {
  return {
    id: order.id,
    primaryLabel: (order.oneCPosted || order.portalFallback) && order.external1cOrderNumber
      ? `№ ${order.external1cOrderNumber}`
      : order.portalFallback ? "Заказ принят" : "Заказ обрабатывается",
    statusLabel: order.oneCPosted
      ? order.oneCStateCode ? STATE_LABELS[order.oneCStateCode] : "Статус уточняется"
      : "Обрабатывается",
    statusCode: order.oneCPosted ? order.oneCStateCode ?? "unknown" : "processing",
    posted: order.oneCPosted,
    documentDate: order.oneCDocumentDate,
    deliveryDate: order.oneCDeliveryDate,
    ...(canViewPartnerPrice && order.documentTotal !== null
      ? {
          documentTotal: order.currencyCode
            ? formatMoney(order.documentTotal, order.currencyCode)
            : `${formatNumber(order.documentTotal)} · валюта уточняется`,
        }
      : {}),
    positionCount: order.positionCount,
    totalUnitCount: order.totalUnitCount,
    lastSynchronizedAt: order.oneCLastSyncedAt,
    freshness: evaluateFreshness(order.oneCLastSyncedAt, "activeOrder", order.portalFallback ? "Подтверждено" : "Обновлено"),
  };
}

function formatSubmissionVat(amount: number, rate: number, currency: string, total: number) {
  if (!Number.isFinite(amount) || amount < 0 || amount > total || !Number.isFinite(rate) || rate < 0) return;
  return `${formatMoney(amount, currency)} (${rate}%)`;
}

function portalVatByLine(
  snapshot: Record<string, unknown> | undefined,
  lines: import("../types").PartnerOrderItem[],
) {
  const result = new Map<string, string>();
  if (snapshot?.vatIncluded !== true || !Array.isArray(snapshot.items)) return result;
  const matching = new Map<string, string | null>();
  const identity = (ref: string, sku: string, quantity: number, amount: number, currency: string, total: number) =>
    JSON.stringify([ref.toLowerCase(), sku, quantity, amount, currency, total]);
  for (const line of lines) {
    const key = identity(line.externalProductRef, line.sku, line.quantity, line.partnerUnitPrice, line.currencyCode, line.lineTotal);
    matching.set(key, matching.has(key) ? null : line.id);
  }
  const seen = new Set<string>();
  for (const item of snapshot.items) {
    if (typeof item?.productReference?.externalId !== "string" || !item.price) continue;
    const key = identity(item.productReference.externalId, item.sku, item.quantity, item.price.amount, item.price.currency, item.lineTotal);
    const line = matching.get(key);
    if (!line) continue;
    const vat = formatSubmissionVat(item.vatAmount, item.vatRatePercent, item.price.currency, item.lineTotal);
    if (seen.has(key)) result.delete(line);
    else if (vat) result.set(line, vat);
    seen.add(key);
  }
  return result;
}

function toDetailLine(
  item: PartnerOrderHistoryItem,
  canViewPartnerPrice: boolean,
  documentCurrency: string | null,
  tax?: { amount: number; rate: number },
) {
  const currencyCode = item.currencyCode ?? documentCurrency;
  return {
    lineId: item.id,
    model: item.productName,
    productName: item.productName ?? "Товар из истории 1С",
    sku: item.sku,
    quantity: item.quantity,
    ...(canViewPartnerPrice
      ? {
          currencyCode,
          portalVat: currencyCode && tax ? formatSubmissionVat(tax.amount, tax.rate, currencyCode, item.lineTotal) : undefined,
          unitPrice: currencyCode
            ? formatMoney(item.unitPrice, currencyCode)
            : formatNumber(item.unitPrice),
          lineTotal: currencyCode
            ? formatMoney(item.lineTotal, currencyCode)
            : formatNumber(item.lineTotal),
        }
      : {}),
  };
}

function toTimelineEvent(event: PartnerOrderHistoryEvent) {
  const labels: Record<PartnerOrderHistoryEvent["eventType"], string> = {
    imported: "Импортирован из истории 1С",
    received_by_one_c: "Заказ получен 1С",
    posted: "Документ проведён",
    became_unposted: "Документ снят с проведения",
    state_changed: "Состояние заказа изменено",
    delivery_date_changed: "Дата отгрузки изменена",
    sync_restored: "Синхронизация восстановлена",
    restored_from_1c: "Документ восстановлен из 1С",
    date_change_requested: "Запрошен перенос даты",
    date_change_approved: "Перенос даты одобрен",
    date_change_rejected: "Перенос даты отклонён",
    date_change_cancelled: "Запрос на перенос отменён",
    date_change_reflected: "Одобренная дата отражена в 1С",
  };
  return { eventType: event.eventType, label: labels[event.eventType], occurredAt: event.occurredAt };
}

function parseFilter(value: string | null | undefined): PartnerOrderHistoryFilter {
  return value === "processing" || value === "open" || value === "preorder" || value === "test" || value === "completed"
    ? value
    : "all";
}

function sameHistoryRecord(left: SalesOrderHistoryDTO, right: SalesOrderHistoryDTO): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function normalizeSearch(value: string | null | undefined): string {
  return (value ?? "").trim().slice(0, 100);
}

function normalizeProductSearch(value: string | null | undefined): string | null {
  const normalized = normalizeSearch(value);
  return normalized || null;
}

function normalizeOptionalUuid(value: string | null | undefined): string | null {
  const normalized = (value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(normalized)
    ? normalized
    : null;
}

function normalizeUuidList(values: string[] | undefined): string[] {
  return [...new Set((values ?? []).map(normalizeOptionalUuid).filter((value): value is string => Boolean(value)))].slice(0, 50);
}

function parsePage(value: number | string | null | undefined): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

function boundedInteger(
  value: number | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  return Number.isSafeInteger(value) && value! >= minimum && value! <= maximum
    ? value!
    : fallback;
}

function requirePortalUuid(value: string): string {
  const normalized = value.trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) {
    throw new NotFoundError("Order was not found.");
  }
  return normalized.toLowerCase();
}

function formatMoney(amount: number, currency: string): string {
  return new Intl.NumberFormat("ru-RU", { style: "currency", currency }).format(amount);
}

function formatNumber(amount: number): string {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(amount);
}

export function getPlannedShipmentIndicator(deliveryDate: string, now = new Date()): Pick<PlannedShipmentDto, "daysRemaining" | "dateIndicator" | "dateIndicatorLabel"> {
  const currentDate = dateInTimeZone(now, "Europe/Chisinau");
  const daysRemaining = Math.round((Date.parse(`${deliveryDate}T00:00:00Z`) - Date.parse(`${currentDate}T00:00:00Z`)) / 86_400_000);
  if (daysRemaining < 0) return { daysRemaining, dateIndicator: "overdue", dateIndicatorLabel: "Дата прошла" };
  if (daysRemaining === 0) return { daysRemaining, dateIndicator: "today", dateIndicatorLabel: "Сегодня" };
  if (daysRemaining <= 3) return { daysRemaining, dateIndicator: "soon", dateIndicatorLabel: "Скоро отгрузка" };
  return { daysRemaining, dateIndicator: "scheduled", dateIndicatorLabel: "Запланировано" };
}

function dateInTimeZone(value: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function normalizeRequestedDate(value: string): string {
  const normalized = value.trim();
  const today = dateInTimeZone(new Date(), "Europe/Chisinau");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized) || !Number.isFinite(Date.parse(`${normalized}T00:00:00Z`)) || normalized <= today) throw new InvalidStateError("Choose a future date.");
  return normalized;
}

function dateChangeStatusLabel(status: OrderDateChangeRequestStatus) { return ({ pending: "На рассмотрении", approved: "Одобрено", rejected: "Отклонено", cancelled: "Отменено" } as const)[status]; }
