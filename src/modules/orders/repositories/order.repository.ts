import type { Cart, CartItem, PartnerOrder, PartnerOrderItem, PartnerOrderStatus } from "../types";
import type { CheckoutFulfillmentMethod, CheckoutPaymentMethod } from "./checkout-configuration.repository";

export type OrderItemSnapshotInput = {
  cartItemId: string;
  effectivePriceEvidence?: import("../../pricing-inventory/types/effective-price").EffectivePriceEvidence | null;
  productId: string;
  externalProductRef: string;
  externalCharacteristicRef: string;
  externalUnitRef: string;
  externalVatRateRef: string;
  productName: string;
  sku: string;
  quantity: number;
  partnerUnitPrice: number;
  currencyCode: string;
  lineTotal: number;
  sourceUnitPrice: number;
  sourceCurrencyCode: "USD" | "MDL";
  appliedExchangeRate: number | null;
  exchangeRateId: string | null;
  exchangeRatePurpose: "retail_price_usd_to_mdl" | "partner_price_usd_to_mdl" | null;
  exchangeRateSourceType: "one_c_automatic" | null;
  exchangeRateEffectiveAt: string | null;
  exchangeRatePublishedAt: string | null;
  availableStock: number | null;
  nearestArrivalDate: string | null;
  nearestArrivalQuantity: number | null;
};

export type CartReconciliationLock = {
  orderId: string;
  correlationId: string | null;
  startedAt: string;
  lastAttemptAt: string | null;
  attemptCount: number;
};

export type EstimateCartTransferResult = {
  cartId: string;
  addedProducts?: number;
  totalLines: number;
  catalogLines: number;
  fullyAvailable: number;
  partiallyAvailable: number;
  unavailable: number;
  stockUnknown: number;
  externalLines: number;
  changedPrice: number;
  demandCaptured: number;
  correlationId: string;
  repeated: boolean;
};

export type CartWorkspace = {
  activeCartId: string | null;
  carts: Array<{
    id: string;
    name: string | null;
    isDefault: boolean;
    positionCount: number;
    totalUnitCount: number;
    submitting: boolean;
  }>;
};

export type ProjectCartChange =
  | { operation: "create"; name: string }
  | { operation: "select"; cartId: string }
  | { operation: "rename"; cartId: string; name: string }
  | { operation: "archive"; cartId: string; confirmNonEmpty: boolean };

export interface CartRepository {
  getWorkspace(companyId: string): Promise<CartWorkspace>;
  changeProject(companyId: string, change: ProjectCartChange): Promise<void>;
  transferItem(companyId: string, itemId: string, targetCartId: string, mode: "move" | "copy"): Promise<void>;
  getActiveItemCount(companyId: string): Promise<number>;
  findActive(companyId: string, userId: string): Promise<Cart | null>;
  findReconciliationLock(cartId: string): Promise<CartReconciliationLock | null>;
  findReconciliationLockForItem(itemId: string): Promise<CartReconciliationLock | null>;
  listItems(cartId: string): Promise<CartItem[]>;
  addItem(companyId: string, productId: string, quantity: number, expectedCartId: string | null): Promise<CartItem>;
  addItems(companyId: string, items: Array<{ productId: string; quantity: number }>, expectedCartId: string | null): Promise<{ cartId: string; added: number; updated: number }>;
  updateItemQuantity(itemId: string, quantity: number): Promise<CartItem>;
  removeItem(itemId: string): Promise<void>;
  mergeEstimateProducts(input: {
    companyId: string;
    cartId: string | null;
    newCartName?: string;
    estimateId: string;
    versionId: string | null;
    expectedRevision: number;
    requestKey: string;
    items: Array<{
      lineId: string;
      productId: string;
      quantity: number;
      currentPrice: number | null;
      currencyCode: string | null;
      availableQuantity: number | null;
      stockStatus: "FULLY_AVAILABLE" | "PARTIAL_STOCK" | "OUT_OF_STOCK" | "STOCK_UNKNOWN" | "NOT_STOCKED";
    }>;
  }): Promise<EstimateCartTransferResult>;
  mergeOrderReorderItems(input: {
    orderId: string;
    expectedCartId: string | null;
    requestKey: string;
    requestFingerprint: string;
    items: Array<{ lineId: string; productId: string; quantity: number }>;
    summary: Record<string, number>;
  }): Promise<{
    cartId: string;
    repeated: boolean;
    addedProductIds: string[];
    updatedProductIds: string[];
    totalUnitCount?: number;
  }>;
}

export interface PartnerOrderRepository {
  findBySubmissionKey(submissionKey: string): Promise<PartnerOrder | null>;
  listByCompanyId(companyId: string): Promise<PartnerOrder[]>;
  listConfirmedByCompanyId?(companyId: string): Promise<PartnerOrder[]>;
  findById(orderId: string): Promise<PartnerOrder | null>;
  listItems(orderId: string): Promise<PartnerOrderItem[]>;
  listItemsByOrderIds(orderIds: string[]): Promise<PartnerOrderItem[]>;
  beginSubmission(input: {
    cartId: string;
    expectedIntentVersion: number;
    submissionKey: string;
    submissionAttemptId: string;
    requestedDeliveryDate: string;
    paymentMethod: CheckoutPaymentMethod;
    paymentDate: string;
    fulfillmentMethod: CheckoutFulfillmentMethod;
    carrierId: string | null;
    requestFingerprint: string;
    payloadSnapshot: Record<string, unknown>;
    items: OrderItemSnapshotInput[];
  }): Promise<PartnerOrder>;
  completeSubmission(input: {
    orderId: string;
    external1cRef: string;
    external1cNumber: string;
    external1cDate: string;
    oneCOrderStatus: string;
    documentTotal: number;
    currencyCode: string;
    contractNumber: string | null;
    readBackResult: Record<string, unknown>;
  }): Promise<PartnerOrder>;
  failSubmission(input: {
    orderId: string;
    status: PartnerOrderStatus.Failed | PartnerOrderStatus.Unknown;
    errorCode: string;
    errorMessage: string;
    errorDetails?: string | null;
    errorHint?: string | null;
  }): Promise<PartnerOrder>;
  confirmNotCreated(input: {
    orderId: string;
    submissionKey: string;
  }): Promise<PartnerOrder>;
  markManualReviewRequired(orderId: string): Promise<PartnerOrder>;
}

export type ClaimedOrderReconciliation = {
  orderId: string;
  correlationId: string;
  attemptNumber: number;
};

export type OrderReconciliationAttemptResult =
  | "confirmed"
  | "confirmed_not_created"
  | "manual_review_required"
  | "retry_scheduled";

export interface OrderReconciliationRepository {
  claim(limit: number, leaseSeconds: number): Promise<ClaimedOrderReconciliation[]>;
  finish(input: {
    orderId: string;
    correlationId: string;
    result: OrderReconciliationAttemptResult;
    safeErrorCode?: string | null;
    retryAfterSeconds?: number | null;
  }): Promise<boolean>;
}

export class OrderRepositoryError extends Error {
  constructor(
    readonly code: string | null = null,
    readonly databaseMessage: string | null = null,
  ) {
    super("Order persistence failed.");
    this.name = "OrderRepositoryError";
  }
}
