import type { SalesOrderHistoryDTO } from "../../integration/dto";
import type { ProductReferenceDto } from "../../catalog/types";
import type { CatalogPartnerPageRecord } from "../../catalog/repositories/catalog.repository";
import type { PartnerDocumentListItem } from "../../documents/types";
import type { EffectiveRollingPeriod } from "../../commerce-period";
import type {
  PartnerOrderHistory,
  PartnerOrderHistoryEvent,
  PartnerOrderHistoryItem,
  PartnerOrderHistoryStateCode,
  PartnerOrderHistorySyncMode,
  PartnerOrderHistorySyncState,
  OrderHistoryBootstrapState,
  OrderReorderSource,
} from "../types";

export type PartnerOrderHistoryFilter = "all" | "processing" | PartnerOrderHistoryStateCode;

export type OrderHistoryBatchResult = {
  inserted: number;
  updated: number;
  hidden: number;
};

export type OrderHistorySyncLockResult = "acquired" | "locked" | "stale_lock_recovered";
export type OrderHistorySyncCompany = { companyId: string; counterpartyRef: string };
export type ActiveOrderRefreshCandidate = { order: PartnerOrderHistory; counterpartyRef: string };
export type OrderHistoryKnownHeader = Pick<PartnerOrderHistory,
  "external1cOrderRef" | "oneCSourceVersion" | "partnerVisible" | "hiddenReason" | "oneCDeletionMark" | "currencyCode"
>;
export type OrderHistoryExistenceCandidate = OrderHistoryKnownHeader & {
  sourceKind: "history" | "portal_order";
  portalOrderId: string | null;
};
export type OrderHistoryExistenceResult = {
  external1cOrderRef: string;
  status: "exists" | "deletion_marked" | "absent" | "unknown";
};
export type OrderHistorySyncMetrics = {
  cursorStart: string | null;
  cursorEnd: string | null;
  overlapStart: string | null;
  headersReceived: number;
  newOrders: number;
  changedOrders: number;
  unchangedOrders: number;
  lineRequests: number;
  existenceRefsChecked: number;
  existsCount: number;
  deletedCount: number;
  absentCount: number;
  unknownCount: number;
  oneCRequestCount: number;
  oneCDurationMs: number;
  dbWrites: number;
  totalDurationMs: number;
};
export type PartnerOrderHistoryListRow = Pick<PartnerOrderHistory,
  "id" | "external1cOrderNumber" | "oneCPosted" | "oneCStateCode" | "oneCDocumentDate"
  | "oneCDeliveryDate" | "oneCLastSyncedAt" | "currencyCode" | "positionCount" | "totalUnitCount"
> & {
  documentTotal: number | null;
  portalFallback?: boolean;
  documentCount?: number;
  projectName?: string | null;
};

export type PreviouslyPurchasedProductRecord = {
  product: CatalogPartnerPageRecord;
  purchaseCount: number;
  totalQuantity: number;
  lastPurchasedAt: string;
  lastQuantity: number;
  repeatPurchaseDue: boolean;
};

export type PreviouslyPurchasedProductPage = {
  allCount: number;
  items: PreviouslyPurchasedProductRecord[];
  totalCount: number;
  categories: Array<{ id: string; external1cId: string | null; parentId: null; name: string; slug: string; productCount: number }>;
};

export type PurchasedProductSort = "recent" | "frequent" | "name";
export type PurchasedProductQuery = {
  categoryIds: string[];
  companyId: string;
  limit: number;
  offset: number;
  period: EffectiveRollingPeriod;
  search: string | null;
};

export type MyPurchasedProductRecord = {
  id: string | null;
  orderId: string;
  lineId: string;
  name: string | null;
  sku: string | null;
  slug: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categorySlug: string | null;
  purchaseCount: number;
  totalQuantity: number;
  lastPurchasedAt: string;
  lastQuantity: number;
};

export type PurchasedProductPage<T> = Omit<PreviouslyPurchasedProductPage, "items"> & { items: T[] };

export type RepeatOrderSummaryRecord = {
  id: string;
  orderNumber: string | null;
  documentDate: string;
  positionCount: number;
  totalUnitCount: number;
};

export type PartnerOrderHistoryDetailAggregate = {
  order: PartnerOrderHistory;
  companyName: string;
  canViewPartnerPrice: boolean;
  submissionVat?: Record<string, { amount: number; rate: number }>;
  items: PartnerOrderHistoryItem[];
  events: PartnerOrderHistoryEvent[];
  portalSnapshot: {
    documentTotal: number | null;
    currencyCode: string | null;
    items: Array<{
      productId: string;
      productName: string;
      sku: string;
      quantity: number;
      partnerUnitPrice: number | null;
      lineTotal: number | null;
      currencyCode: string | null;
    }>;
  } | null;
  productReferences: ProductReferenceDto[];
  documents: PartnerDocumentListItem[];
};

export interface PartnerOrderHistoryRepository {
  listRecentRepeatableOrders?(input: {
    companyId: string;
    limit: number;
  }): Promise<RepeatOrderSummaryRecord[]>;
  getRepeatOrderSelectionSource?(orderId: string): Promise<OrderReorderSource | null>;
  listPreviouslyPurchasedProducts?(input: PurchasedProductQuery): Promise<PreviouslyPurchasedProductPage>;
  listMyPurchasedProducts?(
    input: PurchasedProductQuery & { sort: PurchasedProductSort },
  ): Promise<PurchasedProductPage<MyPurchasedProductRecord>>;
  getReorderSource(orderId: string): Promise<OrderReorderSource | null>;
  getDetailAggregate?(
    orderId: string,
  ): Promise<PartnerOrderHistoryDetailAggregate | null>;
  listPlannedShipments?(input: {
    companyId: string;
    page: number;
    pageSize: number;
  }): Promise<{ items: PartnerOrderHistory[]; total: number }>;
  listVisible(input: {
    companyId: string;
    filter: PartnerOrderHistoryFilter;
    search: string | null;
    from: string | null;
    to: string | null;
    offset: number;
    limit: number;
  }): Promise<{ items: PartnerOrderHistoryListRow[]; total: number }>;
  findVisibleById(orderId: string): Promise<PartnerOrderHistory | null>;
  listItemsByOrderIds(orderIds: string[]): Promise<PartnerOrderHistoryItem[]>;
  listEvents(orderId: string): Promise<PartnerOrderHistoryEvent[]>;
  getSyncState(companyId: string): Promise<PartnerOrderHistorySyncState | null>;
  getSyncStateForAutomation?(companyId: string): Promise<PartnerOrderHistorySyncState | null>;
  getBootstrapState?(companyId: string): Promise<OrderHistoryBootstrapState>;
  startSync(input: {
    companyId: string;
    counterpartyRef: string;
    syncId: string;
    mode: PartnerOrderHistorySyncMode;
  }): Promise<OrderHistorySyncLockResult>;
  listSyncCompanies?(limit: number): Promise<OrderHistorySyncCompany[]>;
  listActiveRefreshCandidates?(input: { olderThan: string; limit: number }): Promise<ActiveOrderRefreshCandidate[]>;
  listKnownHeaders?(companyId: string, orderRefs: string[]): Promise<OrderHistoryKnownHeader[]>;
  listExistenceVerificationCandidates?(input: { companyId: string; limit: number }): Promise<OrderHistoryExistenceCandidate[]>;
  applyExistenceResults?(input: {
    companyId: string;
    syncId: string;
    verifiedAt: string;
    results: OrderHistoryExistenceResult[];
  }): Promise<{ updated: number; hidden: number; restored: number }>;
  touchSynchronizedOrders?(input: { companyId: string; orderRefs: string[]; syncedAt: string }): Promise<number>;
  upsertBatch(input: {
    companyId: string;
    syncId: string;
    syncedAt: string;
    orders: SalesOrderHistoryDTO[];
  }): Promise<OrderHistoryBatchResult>;
  completeSync(input: {
    companyId: string;
    syncId: string;
    mode: PartnerOrderHistorySyncMode;
    lastSourceVersion: string | null;
    received: number;
    inserted: number;
    updated: number;
    hidden: number;
    incrementalDateWatermark: string | null;
    metrics: OrderHistorySyncMetrics;
  }): Promise<void>;
  failSync(input: { companyId: string; syncId: string; safeError: string }): Promise<void>;
}

export class OrderHistoryRepositoryError extends Error {
  constructor() {
    super("Order history persistence failed.");
    this.name = "OrderHistoryRepositoryError";
  }
}
