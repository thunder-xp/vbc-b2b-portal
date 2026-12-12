import { createHash } from "node:crypto";
import Decimal from "decimal.js";

import type { CompanyAccessService, PermissionService } from "../../access-control/services";
import { DomainConflictError, InvalidStateError, NotFoundError } from "../../access-control/services";
import { MembershipStatus } from "../../access-control/types";
import {
  toLiveCommerceSelectionProduct,
  type LiveCommerceSelectionAddDetail,
  type LiveCommerceSelectionProduct,
} from "../../catalog/services/live-commerce-selection";
import { isStale } from "../../integration/freshness";
import type { ProductCommercialViewDto, PricingInventoryService } from "../../pricing-inventory/services";
import type { CartRepository, PartnerOrderHistoryRepository } from "../repositories";
import { OrderRepositoryError } from "../repositories/order.repository";
import { classifyPurchaseCurrent } from "./purchase-current";
import type { OrderReorderSourceLine } from "../types";

export type QuickReorderLineStatus =
  | "available"
  | "price_changed"
  | "missing_price"
  | "temporarily_unavailable"
  | "unavailable"
  | "review_required";

export type QuickReorderPreviewLineDto = {
  confirmationToken: string;
  lineId: string;
  productId: string | null;
  imageUrl: string | null;
  sku: string;
  productName: string;
  historicalQuantity: number;
  historicalUnitPrice?: { amount: number; currencyCode: string | null; formatted: string };
  currentUnitPrice?: { amount: number; currencyCode: string | null; formatted: string | null } | null;
  currentRetailPrice: { amount: number; currencyCode: string | null; formatted: string | null } | null;
  priceDifference?: QuickReorderPriceDifferenceDto;
  availableStock: number | null;
  expectedArrival: { date: string | null; quantity: number | null; formattedDate: string | null } | null;
  status: QuickReorderLineStatus;
  statusLabel: string;
  canSelect: boolean;
  selectedByDefault: boolean;
  replacementHref: string | null;
};

export type QuickReorderPreviewDto = {
  orderId: string;
  orderLabel: string;
  commercialMode: "full" | "retail_only" | "hidden";
  lines: QuickReorderPreviewLineDto[];
  commercialSummary: {
    unchanged: number;
    increased: number;
    decreased: number;
    unavailable: number;
  };
};

export type QuickReorderPriceDifferenceDto = {
  kind: "unchanged" | "increased" | "decreased" | "unavailable";
  label: string;
  absoluteDifference: number | null;
  percentageDifference: number | null;
  formattedAbsoluteDifference: string | null;
  formattedPercentageDifference: string | null;
};

export type RepeatOrderSummaryDto = {
  id: string;
  orderLabel: string;
  documentDate: string;
  productCount: number;
  unitCount: number;
};

export type RepeatOrderSelectionStatus =
  | "READY"
  | "PRICE_UNAVAILABLE"
  | "PRODUCT_INACTIVE"
  | "UNAVAILABLE";

export type RepeatOrderSelectionLineDto = {
  lineId: string;
  productId: string | null;
  productName: string;
  sku: string;
  imageUrl: string | null;
  historicalQuantity: number;
  status: RepeatOrderSelectionStatus;
  currentPrice: string | null;
  currentStock: number | null;
  product: LiveCommerceSelectionProduct | null;
};

export type RepeatOrderSelectionPreviewDto = {
  orderId: string;
  orderLabel: string;
  lines: RepeatOrderSelectionLineDto[];
  readyCount: number;
  attentionCount: number;
};

export type RepeatOrderSelectionBatchDto = {
  items: LiveCommerceSelectionAddDetail[];
  readyCount: number;
  attentionCount: number;
};

export type QuickReorderSelectionInput = { lineId: string; quantity: number };
export type QuickReorderConversionItemDto = {
  requiresAttention: boolean;
  lineId: string;
  productName: string;
  sku: string;
  result: "added" | "updated" | "missing_price" | "unavailable" | "inactive" | "skipped" | "price_changed";
};
export type QuickReorderConversionResultDto = {
  totalUnitCount?: number;
  attention: number;
  cartId: string | null;
  repeated: boolean;
  added: number;
  updated: number;
  changedPrice: number;
  missingPrice: number;
  unavailable: number;
  inactive: number;
  skipped: number;
  items: QuickReorderConversionItemDto[];
};

const STATUS_LABELS: Record<QuickReorderLineStatus, string> = {
  available: "Доступно",
  price_changed: "Цена изменилась",
  missing_price: "Нет текущей цены",
  temporarily_unavailable: "Товар временно отсутствует",
  unavailable: "Товар больше недоступен",
  review_required: "Требуется проверка",
};

export class QuickReorderService {
  constructor(
    private readonly historyRepository: PartnerOrderHistoryRepository,
    private readonly companyAccessService: CompanyAccessService,
    private readonly permissionService: PermissionService,
    private readonly pricingInventoryService: PricingInventoryService,
    private readonly cartRepository?: CartRepository,
  ) {}

  async listRecentRepeatableOrders(userId: string, limit = 3): Promise<RepeatOrderSummaryDto[]> {
    const companyId = await this.resolveCompany(userId, ["orders.view", "catalog.view"]);
    if (!this.historyRepository.listRecentRepeatableOrders) {
      throw new InvalidStateError("Repeat order selection is unavailable.");
    }
    const boundedLimit = Number.isInteger(limit) && limit >= 1 && limit <= 5 ? limit : 3;
    const records = await measureQuickReorderStage("selection_summaries", () =>
      this.historyRepository.listRecentRepeatableOrders!({ companyId, limit: boundedLimit }),
    );
    return records.map((record) => ({
      id: record.id,
      orderLabel: record.orderNumber ? `№ ${record.orderNumber}` : "Заказ из истории",
      documentDate: record.documentDate,
      productCount: record.positionCount,
      unitCount: record.totalUnitCount,
    }));
  }

  async previewForSelection(userId: string, orderId: string): Promise<RepeatOrderSelectionPreviewDto> {
    return this.loadRepeatOrderSelection(userId, orderId, false);
  }

  async prepareSelection(userId: string, input: {
    orderId: string;
    lines: QuickReorderSelectionInput[];
  }): Promise<RepeatOrderSelectionBatchDto> {
    const selected = normalizeSelection(input.lines);
    if (selected.length > 50) throw new InvalidStateError("Select no more than 50 order lines.");
    const preview = await this.loadRepeatOrderSelection(userId, input.orderId, true);
    const byLineId = new Map(preview.lines.map((line) => [line.lineId, line]));
    if (selected.some((line) => !byLineId.has(line.lineId))) {
      throw new NotFoundError("Order line was not found.");
    }
    const items = selected.flatMap(({ lineId, quantity }) => {
      const line = byLineId.get(lineId)!;
      return line.product ? [{ product: line.product, quantity }] : [];
    });
    return {
      items,
      readyCount: items.length,
      attentionCount: selected.length - items.length,
    };
  }

  async preview(userId: string, orderId: string, lineIds?: string[]): Promise<QuickReorderPreviewDto> {
    const companyId = await this.resolveCompany(userId, ["orders.view", "catalog.view", "cart.manage", "orders.manage"]);
    const source = await measureQuickReorderStage("preview_source", () =>
      this.historyRepository.getReorderSource(requirePortalUuid(orderId)),
    );
    if (!source || source.companyId !== companyId) throw new NotFoundError("Order was not found.");

    const requested = lineIds && new Set(lineIds.map(requirePortalUuid));
    const selected = requested ? source.lines.filter((line) => requested.has(line.lineId)) : source.lines;
    if (lineIds && (!lineIds.length || selected.length !== lineIds.length)) throw new NotFoundError("Order line was not found.");
    const productIds = [...new Set(selected.flatMap((line) =>
      line.productId && line.currentIsActive && line.currentIsVisible && validOrderIdentity(line) ? [line.productId] : [],
    ))];
    const pricing = this.pricingInventoryService;
    if (!pricing.getAuthoritativeOrderPricing) throw new InvalidStateError("Current order pricing is unavailable.");
    // Stock and published prices use PostgREST IN filters. Bound each URL,
    // including whole-document previews larger than a single selection.
    const batchSize = 100;
    const commercialByProduct = new Map<string, ProductCommercialViewDto>();
    const commercialMode = await measureQuickReorderStage("preview_commercial", async () => {
      const first = await pricing.getAuthoritativeOrderPricing!(userId, productIds.slice(0, batchSize));
      for (const view of first.views) commercialByProduct.set(view.productId, view);
      for (let offset = batchSize; offset < productIds.length; offset += batchSize) {
        const batch = await pricing.getAuthoritativeOrderPricing!(userId, productIds.slice(offset, offset + batchSize));
        if (batch.commercialMode !== first.commercialMode) throw new DomainConflictError("REORDER_PREVIEW_CHANGED");
        for (const view of batch.views) commercialByProduct.set(view.productId, view);
      }
      return first.commercialMode;
    });
    const lines = selected.map((line) => toPreviewLine(
      line, commercialByProduct.get(line.productId ?? ""), commercialMode,
    ));
    return {
      orderId: source.orderId,
      orderLabel: source.orderNumber ? `№ ${source.orderNumber}` : "Заказ из истории",
      commercialMode,
      lines,
      // The 1C order history snapshot does not certify VAT basis or unit.
      commercialSummary: { unchanged: 0, increased: 0, decreased: 0, unavailable: lines.length },
    };
  }

  async addSelectedToCart(userId: string, input: {
    orderId: string;
    requestKey: string;
    expectedCartId: string | null;
    lines: Array<QuickReorderSelectionInput & { confirmationToken: string }>;
  }): Promise<QuickReorderConversionResultDto> {
    if (!this.cartRepository) throw new InvalidStateError("Quick reorder is unavailable.");
    const requestKey = requirePortalUuid(input.requestKey);
    const expectedCartId = input.expectedCartId === null ? null : requirePortalUuid(input.expectedCartId);
    if (!input.lines.length || input.lines.length > 200) throw new InvalidStateError("Select between 1 and 200 order lines.");
    const selected = normalizeSelection(input.lines);
    const preview = await this.preview(userId, input.orderId, selected.map((item) => item.lineId));
    const byId = new Map(preview.lines.map((line) => [line.lineId, line]));
    const issues: QuickReorderConversionItemDto[] = [];
    const totals = new Map<string, number>();
    const validItems = selected.flatMap(({ lineId, quantity }, index) => {
      const line = byId.get(lineId)!;
      if (line.confirmationToken !== input.lines[index].confirmationToken) {
        throw new DomainConflictError("REORDER_PREVIEW_CHANGED");
      }
      if (!line.canSelect || !line.productId) {
        issues.push({ lineId, productName: line.productName, sku: line.sku, result: "unavailable", requiresAttention: false });
        return [];
      }
      totals.set(line.productId, (totals.get(line.productId) ?? 0) + quantity);
      return [{ lineId, productId: line.productId, quantity }];
    });
    const summary = {
      changedPrice: 0,
      missingPrice: preview.lines.filter((line) => line.canSelect && line.status === "missing_price").length,
      unavailable: issues.length,
      inactive: 0,
      skipped: 0,
    };
    if (!validItems.length) {
      return { cartId: null, repeated: false, added: 0, updated: 0, attention: 0, ...summary, items: issues };
    }
    const mutation = await measureQuickReorderStage("conversion_transaction", () => this.cartRepository!.mergeOrderReorderItems({
      orderId: preview.orderId,
      expectedCartId,
      requestKey,
      requestFingerprint: createRequestFingerprint(preview.orderId, validItems),
      items: validItems,
      summary,
    })).catch((error) => {
      if (error instanceof OrderRepositoryError && error.code === "PT409") {
        const code = error.databaseMessage;
        throw new DomainConflictError(code === "REORDER_QUANTITY_LIMIT" || code === "REORDER_PREVIEW_CHANGED"
          ? code : "CART_CONTEXT_CHANGED");
      }
      throw error;
    });
    const added = new Set(mutation.addedProductIds);
    const updated = new Set(mutation.updatedProductIds);
    const successfulItems = validItems.map(({ lineId, productId }): QuickReorderConversionItemDto => {
      const line = byId.get(lineId)!;
      if (!added.has(productId) && !updated.has(productId)) throw new InvalidStateError("Unexpected reorder result.");
      return {
        lineId, productName: line.productName, sku: line.sku,
        result: added.has(productId) ? "added" : "updated",
        requiresAttention: line.status !== "available" || line.availableStock === null
          || totals.get(productId)! > line.availableStock,
      };
    });
    return {
      cartId: mutation.cartId,
      repeated: mutation.repeated,
      ...(mutation.totalUnitCount !== undefined ? { totalUnitCount: mutation.totalUnitCount } : {}),
      added: added.size,
      updated: updated.size,
      attention: successfulItems.filter((item) => item.requiresAttention).length,
      ...summary,
      items: [...successfulItems, ...issues],
    };
  }

  private async loadRepeatOrderSelection(
    userId: string,
    orderId: string,
    authoritative: boolean,
  ): Promise<RepeatOrderSelectionPreviewDto> {
    const companyId = await this.resolveCompany(userId, ["orders.view", "catalog.view"]);
    if (!this.historyRepository.getRepeatOrderSelectionSource) {
      throw new InvalidStateError("Repeat order selection is unavailable.");
    }
    const source = await measureQuickReorderStage("selection_source", () =>
      this.historyRepository.getRepeatOrderSelectionSource!(requirePortalUuid(orderId)),
    );
    if (!source || source.companyId !== companyId) throw new NotFoundError("Order was not found.");
    const productIds = [...new Set(source.lines.flatMap((line) => line.productId ? [line.productId] : []))];
    const commercialViews = await measureQuickReorderStage("selection_commercial", () =>
      authoritative && this.pricingInventoryService.getAuthoritativeProductCommercialViews
        ? this.pricingInventoryService.getAuthoritativeProductCommercialViews(userId, productIds)
        : this.pricingInventoryService.getProductCommercialViews(userId, productIds),
    );
    const commercialByProduct = new Map(commercialViews.map((view) => [view.productId, view]));
    const lines = source.lines.map((line) => toRepeatSelectionLine(
      line,
      commercialByProduct.get(line.productId ?? ""),
    ));
    const readyCount = lines.filter((line) => line.status === "READY").length;
    return {
      orderId: source.orderId,
      orderLabel: source.orderNumber ? `№ ${source.orderNumber}` : "Заказ из истории",
      lines,
      readyCount,
      attentionCount: lines.length - readyCount,
    };
  }

  private async resolveCompany(userId: string, permissions: string[]): Promise<string> {
    const memberships = await this.companyAccessService.getOwnMemberships(userId);
    const membership = memberships.find((item) => item.status === MembershipStatus.Active);
    const context = await this.companyAccessService.getActiveCompanyContext(userId, membership?.companyId ?? "");
    await Promise.all(permissions.map((permission) =>
      this.permissionService.ensurePermission(userId, context.company.id, permission),
    ));
    return context.company.id;
  }
}

function toRepeatSelectionLine(
  line: OrderReorderSourceLine,
  commercial: ProductCommercialViewDto | undefined,
): RepeatOrderSelectionLineDto {
  const currentPrice = commercial?.isDemoData ? null : commercial?.partnerPrice ?? null;
  const validIdentity = isValidOneCReference(line.currentExternalProductRef);
  const priceCurrent = Boolean(currentPrice) && !isStale(currentPrice?.lastUpdatedAt, "price");
  const stockAvailable = (commercial?.stock?.exactAvailableQuantity ?? 0) > 0;
  const status: RepeatOrderSelectionStatus = !line.productExists
    ? "UNAVAILABLE"
    : !line.currentIsActive
      ? "PRODUCT_INACTIVE"
      : !line.currentIsVisible || !validIdentity
        ? "UNAVAILABLE"
        : !priceCurrent
          ? "PRICE_UNAVAILABLE"
          : !stockAvailable
            ? "UNAVAILABLE"
            : "READY";
  const product = line.productExists
    && line.currentIsActive
    && line.currentIsVisible
    && validIdentity
    && line.productId
    && line.currentSlug
    && line.currentName
    && line.currentSku
    ? toLiveCommerceSelectionProduct({
        id: line.productId,
        sku: line.currentSku,
        name: line.currentName,
        slug: line.currentSlug,
        imageUrl: line.currentImageUrl,
        commercialView: commercial,
      })
    : null;
  return {
    lineId: line.lineId,
    productId: line.productId,
    productName: line.currentName ?? line.historicalProductName ?? "Товар из истории",
    sku: line.currentSku ?? line.historicalSku ?? "Без артикула",
    imageUrl: line.currentImageUrl,
    historicalQuantity: normalizeHistoricalQuantity(line.historicalQuantity),
    status,
    currentPrice: currentPrice?.formattedAmount ?? null,
    currentStock: commercial?.stock?.exactAvailableQuantity ?? null,
    product,
  };
}

function normalizeHistoricalQuantity(quantity: number): number {
  return Math.min(9999, Math.max(1, Math.trunc(quantity) || 1));
}

function normalizeSelection(lines: QuickReorderSelectionInput[]): QuickReorderSelectionInput[] {
  const result = new Map<string, number>();
  for (const line of lines) {
    const lineId = requirePortalUuid(line.lineId);
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 9999) throw new InvalidStateError("Quantity must be between 1 and 9999.");
    if (result.has(lineId)) throw new InvalidStateError("An order line was selected more than once.");
    result.set(lineId, line.quantity);
  }
  return [...result].map(([lineId, quantity]) => ({ lineId, quantity }));
}

function createRequestFingerprint(orderId: string, items: Array<{ lineId: string; productId: string; quantity: number }>): string {
  const canonical = items.slice().sort((left, right) => left.lineId.localeCompare(right.lineId))
    .map((item) => `${item.lineId}:${item.productId}:${item.quantity}`).join("|");
  return createHash("sha256").update(`${orderId}|${canonical}`).digest("hex");
}

async function measureQuickReorderStage<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  if (process.env.PERFORMANCE_DIAGNOSTICS_ENABLED !== "true") return operation();
  const startedAt = performance.now();
  try {
    return await operation();
  } finally {
    console.info(JSON.stringify({
      event: "quick_reorder_performance",
      stage,
      durationMs: Math.round((performance.now() - startedAt) * 100) / 100,
      deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA ?? "local",
    }));
  }
}

function validOrderIdentity(line: OrderReorderSourceLine) {
  return isValidOneCReference(line.currentExternalProductRef)
    && line.historicalExternalProductRef.trim().toLowerCase() === line.currentExternalProductRef?.trim().toLowerCase();
}

function toPreviewLine(
  line: OrderReorderSourceLine,
  commercial: ProductCommercialViewDto | undefined,
  mode: QuickReorderPreviewDto["commercialMode"],
): QuickReorderPreviewLineDto {
  const full = mode === "full";
  const current = classifyPurchaseCurrent({
    productExists: Boolean(line.productExists && line.productId),
    productActive: line.currentIsActive,
    productVisible: line.currentIsVisible,
    validIdentity: validOrderIdentity(line),
    canViewPartnerPrice: full,
    commercial: full || !commercial ? commercial : { ...commercial, partnerPrice: null, partnerCheckoutPriceMdl: null },
  });
  const currentPrice = current.price ? commercial?.partnerCheckoutPriceMdl : null;
  const retail = mode !== "hidden" && current.canRepeat ? commercial?.retailPrice : null;
  const arrival = current.canRepeat ? commercial?.stock?.expectedArrival : null;
  const status = current.status === "inactive" ? "unavailable"
    : current.status === "requires_review" ? "review_required" : current.status;
  // This is a change detector only. All identities, prices and permissions
  // are re-resolved from server-owned sources on confirmation.
  const confirmationToken = createHash("sha256").update(JSON.stringify([
    line.lineId, line.productId, mode, current.canRepeat, status, current.stock,
    currentPrice?.amount, currentPrice?.currencyCode, retail?.amount, retail?.currencyCode,
    arrival?.expectedDate, arrival?.expectedQuantity,
  ])).digest("hex");
  return {
    lineId: line.lineId,
    confirmationToken,
    productId: current.canRepeat ? line.productId : null,
    imageUrl: current.canRepeat ? line.currentImageUrl : null,
    sku: (current.canRepeat ? line.currentSku : null) ?? line.historicalSku ?? "—",
    productName: (current.canRepeat ? line.currentName : null) ?? line.historicalProductName ?? "—",
    historicalQuantity: line.historicalQuantity,
    ...(full ? {
      historicalUnitPrice: {
        amount: line.historicalUnitPrice,
        currencyCode: line.historicalCurrencyCode,
        formatted: formatMoney(line.historicalUnitPrice, line.historicalCurrencyCode),
      },
      currentUnitPrice: currentPrice ? {
        amount: currentPrice.amount,
        currencyCode: currentPrice.currencyCode,
        formatted: current.price,
      } : null,
    } : {}),
    currentRetailPrice: retail ? {
      amount: retail.amount, currencyCode: retail.currencyCode, formatted: retail.formattedAmount,
    } : null,
    availableStock: current.stock,
    expectedArrival: arrival ? {
      date: arrival.expectedDate, quantity: arrival.expectedQuantity, formattedDate: arrival.formattedExpectedDate ?? null,
    } : null,
    status,
    statusLabel: STATUS_LABELS[status],
    canSelect: current.canRepeat,
    selectedByDefault: current.canRepeat && Number.isInteger(line.historicalQuantity)
      && line.historicalQuantity >= 1 && line.historicalQuantity <= 9999,
    replacementHref: line.currentIsVisible && line.currentCategoryId
      ? `/cabinet/catalog?category=${encodeURIComponent(line.currentCategoryId)}` : "/cabinet/catalog",
  };
}

export function compareQuickReorderPrices(
  historicalAmount: number,
  historicalCurrency: string | null,
  currentAmount: number | null,
  currentCurrency: string | null,
): QuickReorderPriceDifferenceDto {
  return comparePrices(historicalAmount, historicalCurrency, currentAmount, currentCurrency);
}

function comparePrices(
  historicalAmount: number,
  historicalCurrency: string | null,
  currentAmount: number | null,
  currentCurrency: string | null,
): QuickReorderPriceDifferenceDto {
  const historicalCode = historicalCurrency?.trim().toUpperCase() ?? "";
  const currentCode = currentCurrency?.trim().toUpperCase() ?? "";
  if (!Number.isFinite(historicalAmount) || historicalAmount <= 0 || currentAmount === null || !Number.isFinite(currentAmount)
    || currentAmount <= 0 || !historicalCode || !currentCode || historicalCode !== currentCode) {
    return {
      kind: "unavailable",
      label: currentAmount === null ? "Текущая цена недоступна" : "Сравнение цены недоступно",
      absoluteDifference: null,
      percentageDifference: null,
      formattedAbsoluteDifference: null,
      formattedPercentageDifference: null,
    };
  }
  const historical = new Decimal(historicalAmount);
  const difference = new Decimal(currentAmount).minus(historical);
  const absolute = difference.abs().toDecimalPlaces(4).toNumber();
  const percentage = difference.dividedBy(historical).times(100).toDecimalPlaces(2).toNumber();
  const kind = difference.isZero() ? "unchanged" : difference.isPositive() ? "increased" : "decreased";
  return {
    kind,
    label: kind === "unchanged" ? "Цена не изменилась" : kind === "increased" ? "Цена выросла" : "Цена снизилась",
    absoluteDifference: difference.toDecimalPlaces(4).toNumber(),
    percentageDifference: percentage,
    formattedAbsoluteDifference: kind === "unchanged" ? formatMoney(0, currentCode) : `${difference.isPositive() ? "+" : "−"}${formatMoney(absolute, currentCode)}`,
    formattedPercentageDifference: `${percentage > 0 ? "+" : ""}${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(percentage)}%`,
  };
}

function isValidOneCReference(value: string | null): boolean {
  const normalized = value?.trim() ?? "";
  return normalized !== "00000000-0000-0000-0000-000000000000"
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(normalized);
}

function requirePortalUuid(value: string): string {
  const normalized = value.trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)) {
    throw new NotFoundError("Order was not found.");
  }
  return normalized.toLowerCase();
}

function formatMoney(amount: number, currencyCode: string | null): string {
  if (!currencyCode) return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(amount)} · валюта уточняется`;
  try {
    return new Intl.NumberFormat("ru-RU", { style: "currency", currency: currencyCode, maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(amount)} ${currencyCode}`;
  }
}
