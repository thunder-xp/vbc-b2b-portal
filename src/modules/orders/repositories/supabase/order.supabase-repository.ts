import { createClient } from "@/src/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { CartStatus, PartnerOrderIntegrationStatus, PartnerOrderStatus, type Cart, type CartItem, type PartnerOrder, type PartnerOrderItem } from "../../types";
import { OrderRepositoryError, type CartReconciliationLock, type CartRepository, type PartnerOrderRepository, type ProjectCartChange } from "../order.repository";

const CART_COLUMNS = "id, company_id, created_by, status, intent_version, created_at, updated_at";
const CART_ITEM_COLUMNS = "id, cart_id, product_id, quantity, created_at, updated_at, cart_item_sources(product_name_snapshot, sku_snapshot, slug_snapshot, image_url_snapshot)";
const ORDER_COLUMNS = "id, company_id, submitted_by, cart_id, submission_key, submission_attempt_id, request_fingerprint, status, integration_status, one_c_order_status, requested_delivery_date, external_1c_ref, external_1c_number, external_1c_date, authoritative_presence, last_authority_verified_at, last_authority_result, payload_snapshot, safe_error_code, safe_error_message, document_total, currency_code, contract_number, confirmed_at, last_reconciled_at, reconciliation_attempt_count, reconciliation_last_attempt_at, reconciliation_correlation_id, submitted_at, created_at, updated_at";
const ORDER_ITEM_COLUMNS = "id, order_id, product_id, external_product_ref, product_name, sku, quantity, partner_unit_price, currency_code, line_total, source_unit_price, source_currency_code, applied_exchange_rate, exchange_rate_id, exchange_rate_purpose, exchange_rate_source_type, exchange_rate_effective_at, exchange_rate_published_at, effective_price_evidence, available_stock, nearest_arrival_date, nearest_arrival_quantity, snapshot_at";

type Row = Record<string, unknown>;

const workspaceSchema = z.object({
  active_cart_id: z.string().uuid().nullable(),
  carts: z.array(z.object({
    id: z.string().uuid(),
    name: z.string().nullable(),
    is_default: z.boolean(),
    position_count: z.number().int().nonnegative(),
    total_unit_count: z.number().int().nonnegative(),
    submitting: z.boolean(),
  })),
});

export class SupabaseCartRepository implements CartRepository {
  async listStandardQuantities(cartId: string, ids: string[]) {
    const { data, error } = await (await createClient()).from("cart_items")
      .select("product_id, quantity").eq("cart_id", cartId)
      .eq("commercial_source", "STANDARD").in("product_id", ids);
    if (error || !data) throw new OrderRepositoryError();
    return z.array(z.object({ product_id: z.string(), quantity: z.number().int().positive() })).parse(data);
  }

  async getWorkspace(companyId: string) {
    const { data, error } = await (await createClient()).rpc("get_partner_cart_workspace", {
      target_company_id: companyId,
    });
    const result = workspaceSchema.safeParse(data);
    if (error || !result.success) throw new OrderRepositoryError(error?.code);
    return {
      activeCartId: result.data.active_cart_id,
      carts: result.data.carts.map((cart) => ({
        id: cart.id, name: cart.name, isDefault: cart.is_default,
        positionCount: cart.position_count, totalUnitCount: cart.total_unit_count, submitting: cart.submitting,
      })),
    };
  }

  async changeProject(companyId: string, change: ProjectCartChange) {
    const { error } = await (await createClient()).rpc("manage_partner_project_cart", {
      target_company_id: companyId,
      target_operation: change.operation,
      target_cart_id: "cartId" in change ? change.cartId : null,
      target_name: "name" in change ? change.name : null,
      confirm_non_empty: change.operation === "archive" && change.confirmNonEmpty,
    });
    if (error) throw new OrderRepositoryError(error.code, error.message);
  }

  async transferItem(companyId: string, itemId: string, targetCartId: string, mode: "move" | "copy") {
    const { error } = await (await createClient()).rpc("transfer_partner_cart_item", {
      target_company_id: companyId, target_item_id: itemId, target_cart_id: targetCartId, target_mode: mode,
    });
    if (error) throw new OrderRepositoryError(error.code, error.message);
  }

  async getActiveItemCount(companyId: string): Promise<number> {
    const { data, error } = await (await createClient()).rpc(
      "get_active_cart_unit_count",
      { target_company_id: companyId },
    );
    if (error) throw new OrderRepositoryError(error.code, error.message);
    return Number(data ?? 0);
  }

  async findActive(companyId: string, userId: string): Promise<Cart | null> {
    const { data, error } = await (await createClient()).from("carts").select(CART_COLUMNS)
      .eq("company_id", companyId).eq("created_by", userId).in("status", ["active", "submitting"]).maybeSingle();
    if (error) throw new OrderRepositoryError();
    return data ? mapCart(data as Row) : null;
  }

  async findReconciliationLock(cartId: string): Promise<CartReconciliationLock | null> {
    const { data, error } = await (await createClient()).from("partner_orders")
      .select("id, created_at, reconciliation_attempt_count, reconciliation_last_attempt_at, reconciliation_correlation_id")
      .eq("cart_id", cartId)
      .eq("status", PartnerOrderStatus.Unknown)
      .eq("integration_status", PartnerOrderIntegrationStatus.ReconciliationRequired)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new OrderRepositoryError(error.code, error.message);
    return data ? mapReconciliationLock(data as Row) : null;
  }

  async findReconciliationLockForItem(itemId: string): Promise<CartReconciliationLock | null> {
    const client = await createClient();
    const { data, error } = await client.from("cart_items").select("cart_id").eq("id", itemId).maybeSingle();
    if (error) throw new OrderRepositoryError(error.code, error.message);
    const cartId = data && typeof data.cart_id === "string" ? data.cart_id : null;
    return cartId ? this.findReconciliationLock(cartId) : null;
  }

  async listItems(cartId: string): Promise<CartItem[]> {
    const { data, error } = await (await createClient()).from("cart_items").select(CART_ITEM_COLUMNS)
      .eq("cart_id", cartId).order("created_at");
    if (error) throw new OrderRepositoryError();
    return ((data ?? []) as Row[]).map(mapCartItem);
  }

  async addItem(companyId: string, productId: string, quantity: number, expectedCartId: string | null): Promise<CartItem> {
    const { data, error } = await (await createClient()).rpc("add_partner_cart_item_checked", {
      expected_cart_id: expectedCartId,
      target_company_id: companyId, target_product_id: productId, added_quantity: quantity,
    });
    if (error || !data) throw new OrderRepositoryError(error?.code ?? null, error?.message ?? null);
    return mapCartItem(data as Row);
  }

  async addItems(companyId: string, items: Array<{ productId: string; quantity: number }>, expectedCartId: string | null) {
    const { data, error } = await (await createClient()).rpc("add_partner_cart_items_checked", {
      expected_cart_id: expectedCartId,
      target_company_id: companyId,
      target_items: items.map((item) => ({ product_id: item.productId, quantity: item.quantity })),
    });
    if (error || typeof data !== "object" || data === null || Array.isArray(data)) {
      throw new OrderRepositoryError(error?.code ?? null, error?.message ?? null);
    }
    return {
      cartId: typeof data.cart_id === "string" ? data.cart_id : "",
      added: Number(data.added ?? 0),
      updated: Number(data.updated ?? 0),
    };
  }

  async updateItemQuantity(itemId: string, quantity: number): Promise<CartItem> {
    const { data, error } = await (await createClient()).rpc("set_partner_cart_item_quantity", {
      target_item_id: itemId, target_quantity: quantity,
    });
    if (error || !data) throw new OrderRepositoryError(error?.code ?? null, error?.message ?? null);
    return mapCartItem(data as Row);
  }

  async removeItem(itemId: string): Promise<void> {
    const { error } = await (await createClient()).rpc("remove_partner_cart_item", { target_item_id: itemId });
    if (error) throw new OrderRepositoryError();
  }

  async mergeEstimateProducts(input: Parameters<CartRepository["mergeEstimateProducts"]>[0]) {
    const targetItems = input.items.map((item) => ({
        line_id: item.lineId,
        product_id: item.productId,
        requested_quantity: item.quantity,
        current_price: item.currentPrice,
        currency_code: item.currencyCode,
        available_quantity: item.availableQuantity,
        stock_status: item.stockStatus,
      }));
    const client = await createClient();
    const { data, error } = await client.rpc("transfer_estimate_to_project_cart", {
      target_estimate_id: input.estimateId,
      target_version_id: input.versionId,
      expected_estimate_revision: input.expectedRevision,
      target_request_key: input.requestKey,
      target_cart_id: input.cartId,
      new_cart_name: input.newCartName ?? null,
      target_items: targetItems,
    });
    if (error || !isRecord(data)) throw new OrderRepositoryError(error?.code ?? null, error?.message ?? null);
    return {
      cartId: text(data.cartId),
      addedProducts: Number(data.addedProducts ?? 0),
      totalLines: Number(data.totalLines ?? 0),
      catalogLines: Number(data.catalogLines ?? 0),
      fullyAvailable: Number(data.fullyAvailable ?? 0),
      partiallyAvailable: Number(data.partiallyAvailable ?? 0),
      unavailable: Number(data.unavailable ?? 0),
      stockUnknown: Number(data.stockUnknown ?? 0),
      externalLines: Number(data.externalLines ?? 0),
      changedPrice: Number(data.changedPrice ?? 0),
      demandCaptured: Number(data.demandCaptured ?? 0),
      correlationId: text(data.correlationId),
      repeated: data.repeated === true,
    };
  }

  async mergeOrderReorderItems(input: Parameters<CartRepository["mergeOrderReorderItems"]>[0]) {
    const { data, error } = await (await createClient()).rpc("merge_order_reorder_items_into_cart_checked", {
      target_order_id: input.orderId,
      expected_cart_id: input.expectedCartId,
      target_request_key: input.requestKey,
      target_request_fingerprint: input.requestFingerprint,
      target_items: input.items.map((item) => ({ line_id: item.lineId, product_id: item.productId, quantity: item.quantity })),
      target_summary: input.summary,
    });
    if (error || !isRecord(data)) throw new OrderRepositoryError(error?.code ?? null, error?.message ?? null);
    return {
      cartId: text(data.cart_id),
      repeated: data.repeated === true,
      addedProductIds: textArray(data.added_product_ids),
      updatedProductIds: textArray(data.updated_product_ids),
      ...(typeof data.total_unit_count === "number" && Number.isSafeInteger(data.total_unit_count) && data.total_unit_count >= 0
        ? { totalUnitCount: data.total_unit_count } : {}),
    };
  }

}

function textArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export class SupabasePartnerOrderRepository implements PartnerOrderRepository {
  constructor(
    private readonly clientFactory: () => SupabaseClient | Promise<SupabaseClient> = createClient,
  ) {}

  private async client(): Promise<SupabaseClient> {
    return this.clientFactory();
  }

  async findBySubmissionKey(submissionKey: string): Promise<PartnerOrder | null> {
    const { data, error } = await (await this.client()).from("partner_orders").select(ORDER_COLUMNS)
      .eq("submission_key", submissionKey).maybeSingle();
    if (error) {
      console.error({
        event: "partner_order_repository_failed",
        operation: "find_order_by_submission_key",
        table: "partner_orders",
        submissionKey,
        errorCode: error.code,
        errorMessage: error.message,
      });
      throw new OrderRepositoryError(error.code, error.message);
    }
    return data ? mapOrder(data as Row) : null;
  }

  async listByCompanyId(companyId: string): Promise<PartnerOrder[]> {
    const { data, error } = await (await this.client()).from("partner_orders").select(ORDER_COLUMNS)
      .eq("company_id", companyId).order("created_at", { ascending: false });
    if (error) throw new OrderRepositoryError();
    return ((data ?? []) as Row[]).map(mapOrder);
  }

  async listConfirmedByCompanyId(companyId: string): Promise<PartnerOrder[]> {
    const { data, error } = await (await this.client()).from("partner_orders").select(ORDER_COLUMNS)
      .eq("company_id", companyId)
      .eq("status", PartnerOrderStatus.Submitted)
      .eq("integration_status", PartnerOrderIntegrationStatus.Confirmed)
      .neq("authoritative_presence", "confirmed_missing_from_1c")
      .order("created_at", { ascending: false });
    if (error) throw new OrderRepositoryError();
    return ((data ?? []) as Row[]).map(mapOrder);
  }

  async findById(orderId: string): Promise<PartnerOrder | null> {
    const { data, error } = await (await this.client()).from("partner_orders").select(ORDER_COLUMNS)
      .eq("id", orderId).maybeSingle();
    if (error) throw new OrderRepositoryError();
    return data ? mapOrder(data as Row) : null;
  }

  async listItems(orderId: string): Promise<PartnerOrderItem[]> {
    const { data, error } = await (await this.client()).from("partner_order_items").select(ORDER_ITEM_COLUMNS)
      .eq("order_id", orderId).order("snapshot_at");
    if (error) throw new OrderRepositoryError();
    return ((data ?? []) as Row[]).map(mapOrderItem);
  }

  async listItemsByOrderIds(orderIds: string[]): Promise<PartnerOrderItem[]> {
    if (orderIds.length === 0) return [];
    const { data, error } = await (await this.client()).from("partner_order_items").select(ORDER_ITEM_COLUMNS)
      .in("order_id", orderIds).order("snapshot_at");
    if (error) throw new OrderRepositoryError();
    return ((data ?? []) as Row[]).map(mapOrderItem);
  }

  async beginSubmission(input: Parameters<PartnerOrderRepository["beginSubmission"]>[0]): Promise<PartnerOrder> {
    const { data, error } = await (await this.client()).rpc("begin_partner_order_submission_v5", {
      target_cart_id: input.cartId,
      target_expected_intent_version: input.expectedIntentVersion,
      target_submission_key: input.submissionKey,
      target_attempt_id: input.submissionAttemptId,
      target_delivery_date: input.requestedDeliveryDate,
      target_payment_method: input.paymentMethod,
      target_payment_date: input.paymentDate,
      target_fulfillment_method: input.fulfillmentMethod,
      target_carrier_id: input.carrierId,
      target_request_fingerprint: input.requestFingerprint,
      target_payload: input.payloadSnapshot,
      target_items: input.items.map((item) => ({
        cart_item_id: item.cartItemId,
        product_id: item.productId,
        external_product_ref: item.externalProductRef,
        external_characteristic_ref: item.externalCharacteristicRef,
        external_unit_ref: item.externalUnitRef,
        external_vat_rate_ref: item.externalVatRateRef,
        product_name: item.productName,
        sku: item.sku,
        quantity: item.quantity,
        partner_unit_price: item.partnerUnitPrice,
        currency_code: item.currencyCode,
        line_total: item.lineTotal,
        source_unit_price: item.sourceUnitPrice,
        effective_price_evidence: item.effectivePriceEvidence ?? null,
        source_currency_code: item.sourceCurrencyCode,
        applied_exchange_rate: item.appliedExchangeRate,
        exchange_rate_id: item.exchangeRateId,
        exchange_rate_purpose: item.exchangeRatePurpose,
        exchange_rate_source_type: item.exchangeRateSourceType,
        exchange_rate_effective_at: item.exchangeRateEffectiveAt,
        exchange_rate_published_at: item.exchangeRatePublishedAt,
        available_stock: item.availableStock,
        nearest_arrival_date: item.nearestArrivalDate,
        nearest_arrival_quantity: item.nearestArrivalQuantity,
      })),
    });
    if (error || !data) {
      console.error({
        event: "partner_order_repository_failed",
        operation: "begin_partner_order_submission_v5",
        table: "partner_orders",
        cartId: input.cartId,
        submissionKey: input.submissionKey,
        errorCode: error?.code ?? null,
        errorMessage: error?.message ?? "RPC returned no order.",
      });
      throw new OrderRepositoryError(error?.code ?? null, error?.message ?? "RPC returned no order.");
    }
    return mapOrder(data as Row);
  }

  async completeSubmission(input: Parameters<PartnerOrderRepository["completeSubmission"]>[0]): Promise<PartnerOrder> {
    const { data, error } = await (await this.client()).rpc("complete_partner_order_submission_v3", {
      target_order_id: input.orderId,
      one_c_ref: input.external1cRef,
      one_c_number: input.external1cNumber,
      one_c_date: input.external1cDate,
      one_c_status: input.oneCOrderStatus,
      confirmed_document_total: input.documentTotal,
      confirmed_currency_code: input.currencyCode,
      confirmed_contract_number: input.contractNumber,
      target_read_back_result: input.readBackResult,
    });
    if (error || !data) throw new OrderRepositoryError();
    return mapOrder(data as Row);
  }

  async failSubmission(input: Parameters<PartnerOrderRepository["failSubmission"]>[0]): Promise<PartnerOrder> {
    const { data, error } = await (await this.client()).rpc("fail_partner_order_submission", {
      target_order_id: input.orderId,
      target_status: input.status,
      error_code: input.errorCode,
      error_message: input.errorMessage,
      error_details: input.errorDetails ?? null,
      error_hint: input.errorHint ?? null,
    });
    if (error || !data) throw new OrderRepositoryError();
    return mapOrder(data as Row);
  }

  async confirmNotCreated(
    input: Parameters<PartnerOrderRepository["confirmNotCreated"]>[0],
  ): Promise<PartnerOrder> {
    const { data, error } = await (await this.client()).rpc(
      "reconcile_partner_order_submission",
      { target_order_id: input.orderId, target_result: "confirmed_not_created" },
    );
    if (error || !data) {
      throw new OrderRepositoryError(error?.code ?? null, error?.message ?? null);
    }
    return mapOrder(data as Row);
  }

  async markManualReviewRequired(orderId: string): Promise<PartnerOrder> {
    const { data, error } = await (await this.client()).rpc("reconcile_partner_order_submission", {
      target_order_id: orderId,
      target_result: "manual_review_required",
    });
    if (error || !data) throw new OrderRepositoryError(error?.code ?? null, error?.message ?? null);
    return mapOrder(data as Row);
  }
}

function mapCart(row: Row): Cart {
  return {
    id: text(row.id),
    companyId: text(row.company_id),
    createdBy: text(row.created_by),
    status: row.status as CartStatus,
    intentVersion: Number(row.intent_version),
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
  };
}
function mapCartItem(row: Row): CartItem {
  const sources = Array.isArray(row.cart_item_sources) ? row.cart_item_sources as Row[] : [];
  const source = sources.find((item) => typeof item.product_name_snapshot === "string" && typeof item.sku_snapshot === "string" && typeof item.slug_snapshot === "string");
  return {
    id: text(row.id), cartId: text(row.cart_id), productId: text(row.product_id), quantity: Number(row.quantity), createdAt: text(row.created_at), updatedAt: text(row.updated_at),
    retainedProduct: source ? {
      name: text(source.product_name_snapshot),
      sku: text(source.sku_snapshot),
      slug: text(source.slug_snapshot),
      imageUrl: nullableText(source.image_url_snapshot),
    } : null,
  };
}
function mapReconciliationLock(row: Row): CartReconciliationLock {
  return {
    orderId: text(row.id),
    correlationId: nullableText(row.reconciliation_correlation_id),
    startedAt: text(row.created_at),
    lastAttemptAt: nullableText(row.reconciliation_last_attempt_at),
    attemptCount: Number(row.reconciliation_attempt_count ?? 0),
  };
}
function mapOrder(row: Row): PartnerOrder {
  return {
    id: text(row.id), companyId: text(row.company_id), submittedBy: text(row.submitted_by), cartId: nullableText(row.cart_id),
    submissionKey: text(row.submission_key), submissionAttemptId: text(row.submission_attempt_id), status: row.status as PartnerOrderStatus,
    requestFingerprint: nullableText(row.request_fingerprint),
    integrationStatus: row.integration_status as PartnerOrderIntegrationStatus, oneCOrderStatus: nullableText(row.one_c_order_status),
    requestedDeliveryDate: text(row.requested_delivery_date), external1cRef: nullableText(row.external_1c_ref),
    external1cNumber: nullableText(row.external_1c_number), external1cDate: nullableText(row.external_1c_date),
    authoritativePresence: (nullableText(row.authoritative_presence) ?? "unknown") as PartnerOrder["authoritativePresence"],
    lastAuthorityVerifiedAt: nullableText(row.last_authority_verified_at),
    lastAuthorityResult: nullableText(row.last_authority_result) as PartnerOrder["lastAuthorityResult"],
    payloadSnapshot: isRecord(row.payload_snapshot) ? row.payload_snapshot : {}, safeErrorCode: nullableText(row.safe_error_code),
    safeErrorMessage: nullableText(row.safe_error_message), documentTotal: nullableNumber(row.document_total), currencyCode: nullableText(row.currency_code),
    contractNumber: nullableText(row.contract_number), confirmedAt: nullableText(row.confirmed_at), lastReconciledAt: nullableText(row.last_reconciled_at),
    reconciliationAttemptCount: Number(row.reconciliation_attempt_count ?? 0),
    reconciliationLastAttemptAt: nullableText(row.reconciliation_last_attempt_at),
    reconciliationCorrelationId: nullableText(row.reconciliation_correlation_id),
    submittedAt: nullableText(row.submitted_at), createdAt: text(row.created_at), updatedAt: text(row.updated_at),
  };
}
function mapOrderItem(row: Row): PartnerOrderItem {
  return {
    id: text(row.id), orderId: text(row.order_id), productId: text(row.product_id), externalProductRef: text(row.external_product_ref),
    productName: text(row.product_name), sku: text(row.sku), quantity: Number(row.quantity), partnerUnitPrice: Number(row.partner_unit_price),
    currencyCode: text(row.currency_code), lineTotal: Number(row.line_total), availableStock: nullableNumber(row.available_stock),
    sourceUnitPrice: nullableNumber(row.source_unit_price), sourceCurrencyCode: nullableText(row.source_currency_code),
    effectivePriceEvidence: isRecord(row.effective_price_evidence)
      ? row.effective_price_evidence as import("../../../pricing-inventory/types/effective-price").EffectivePriceEvidence
      : null,
    appliedExchangeRate: nullableNumber(row.applied_exchange_rate), exchangeRateId: nullableText(row.exchange_rate_id),
    exchangeRatePurpose: nullableText(row.exchange_rate_purpose), exchangeRateEffectiveAt: nullableText(row.exchange_rate_effective_at),
    exchangeRateSourceType: nullableText(row.exchange_rate_source_type),
    exchangeRatePublishedAt: nullableText(row.exchange_rate_published_at),
    nearestArrivalDate: nullableText(row.nearest_arrival_date), nearestArrivalQuantity: nullableNumber(row.nearest_arrival_quantity), snapshotAt: text(row.snapshot_at),
  };
}
function text(value: unknown): string { return typeof value === "string" ? value : ""; }
function nullableText(value: unknown): string | null { return typeof value === "string" ? value : null; }
function nullableNumber(value: unknown): number | null { return value === null || value === undefined ? null : Number(value); }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
