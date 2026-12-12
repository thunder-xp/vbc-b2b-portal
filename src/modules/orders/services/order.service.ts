import { createHash } from "node:crypto";
import Decimal from "decimal.js";

import type { CompanyAccessService, PermissionService } from "../../access-control/services";
import { NotFoundError } from "../../access-control/services";
import { MembershipStatus } from "../../access-control/types";
import type { CatalogService } from "../../catalog/services";
import type { OrderProvider, PartnerProvider } from "../../integration/contracts";
import type { ExternalReferenceDTO, SalesOrderDTO } from "../../integration/dto";
import { IntegrationProviderUnavailableError, IntegrationTimeoutError } from "../../integration/errors";
import { isStale } from "../../integration/freshness";
import { includedLineVat } from "../../integration/mapping/sales-order-vat";
import type { PricingInventoryService } from "../../pricing-inventory/services";
import type {
  CheckoutConfigurationRepository,
  CheckoutFulfillmentMethod,
  CheckoutPaymentMethod,
} from "../repositories";
import { OrderRepositoryError, type CartRepository, type OrderItemSnapshotInput, type PartnerOrderRepository } from "../repositories/order.repository";
import { EffectiveCommercialPriceChangedError } from "../../pricing-inventory/types/effective-price";
import { CartStatus, PartnerOrderIntegrationStatus, PartnerOrderStatus, type PartnerOrder, type PartnerOrderItem } from "../types";
import {
  OrderReconciliationRequiredError,
  OrderSubmissionInProgressError,
  RecoverableOrderSubmissionError,
  type RecoverableOrderSubmissionCode,
} from "./order-submission.errors";
import {
  projectPartnerOrderReconciliationState,
  type PartnerOrderReconciliationStateDto,
} from "./order-reconciliation-state";
import {
  OrderPriceDataMissingError,
  OrderPriceRefreshFailedError,
  type OrderPriceRefreshService,
} from "./order-price-refresh.service";
import {
  evaluateCheckoutReadiness,
  type CheckoutSelection,
} from "./checkout-configuration.service";

export type PartnerOrderSummaryDto = {
  id: string;
  status: PartnerOrderStatus;
  external1cNumber: string | null;
  requestedDeliveryDate: string;
  submittedAt: string | null;
  createdAt: string;
  confirmedAt: string | null;
  integrationStatus: PartnerOrderIntegrationStatus;
  oneCOrderStatus: string | null;
  documentTotal?: string | null;
  currencyCode?: string | null;
  positionCount: number;
  totalUnitCount: number;
};

export type PartnerOrderDetailDto = PartnerOrderSummaryDto & {
  companyName: string;
  contractNumber: string | null;
  lastSynchronizedAt: string;
  lines: Array<{
    productName: string;
    sku: string;
    quantity: number;
    unitPrice?: string;
    lineTotal?: string;
  }>;
};

export interface PartnerOrderService {
  submit(userId: string, input: {
    cartId: string;
    expectedIntentVersion: number;
    submissionKey: string;
    expectedCommercialRateId?: string | null;
    requestedDeliveryDate: string;
    paymentMethod?: CheckoutPaymentMethod;
    paymentDate?: string;
    fulfillmentMethod?: CheckoutFulfillmentMethod;
    carrierId?: string | null;
    pricingMode?: "rate_999_default" | "rate_113_online";
    notificationLocale?: "ru" | "ro";
  }): Promise<PartnerOrder>;
  listOwnCompanyOrders(userId: string): Promise<PartnerOrderSummaryDto[]>;
  getOrder(userId: string, orderId: string): Promise<PartnerOrderDetailDto>;
  getReconciliationState(userId: string, orderId: string): Promise<PartnerOrderReconciliationStateDto>;
  reconcileInternal(orderId: string): Promise<PartnerOrder>;
}

export type PartnerOrderServiceOptions = {
  useLegacyMinimalOrderPayload?: boolean;
};

export interface CommercialRateCheckoutGuardPort {
  ensureFresh(): Promise<{ retailRateId: string; checkedAt: string; refreshed: boolean }>;
}

const ORDERS_PERMISSION = "orders.manage";
const ZERO_CHARACTERISTIC_REF = "00000000-0000-0000-0000-000000000000";
const DEFAULT_UNIT_REF = "a4f770f7-5a4e-435f-a55f-28cb995d36c9";
const REST_AUTHOR_REF = "272a1ac4-0194-11eb-8975-000c29cf9dd4";
const ORDER_STATE_REF = "acf7b2a1-1a78-11e5-8b0f-00155d010501";
const SALES_STRUCTURAL_UNIT_REF = "6d5affb3-94b3-4377-a8c2-8d07f0450d95";
const RESERVATION_STRUCTURAL_UNIT_REF = "86197770-0aac-431a-aad6-8e7099029bbb";
const PRODUCT_REFERENCE_BRANCH = "DefaultPartnerOrderService.submit:current_catalog_product_reference";

export class DefaultPartnerOrderService implements PartnerOrderService {
  constructor(
    private readonly cartRepository: CartRepository,
    private readonly orderRepository: PartnerOrderRepository,
    private readonly companyAccessService: CompanyAccessService,
    private readonly permissionService: PermissionService,
    private readonly catalogService: CatalogService,
    private readonly pricingInventoryService: PricingInventoryService,
    _partnerProvider: PartnerProvider,
    private readonly orderProvider: OrderProvider,
    private readonly options: PartnerOrderServiceOptions = {},
    private readonly priceRefreshService?: OrderPriceRefreshService,
    private readonly checkoutConfigurationRepository?: CheckoutConfigurationRepository,
    private readonly commercialRateCheckoutGuard?: CommercialRateCheckoutGuardPort,
  ) {}

  async submit(userId: string, input: {
    cartId: string;
    expectedIntentVersion: number;
    submissionKey: string;
    expectedCommercialRateId?: string | null;
    requestedDeliveryDate: string;
    paymentMethod?: CheckoutPaymentMethod;
    paymentDate?: string;
    fulfillmentMethod?: CheckoutFulfillmentMethod;
    carrierId?: string | null;
    pricingMode?: "rate_999_default" | "rate_113_online";
    notificationLocale?: "ru" | "ro";
  }): Promise<PartnerOrder> {
    const preflightStartedAt = Date.now();
    const submittedCartId = requireUuid(input.cartId, "Cart");
    const expectedIntentVersion = requireIntentVersion(input.expectedIntentVersion);
    const submissionKey = requireUuid(input.submissionKey, "Submission key");
    const deliveryDate = normalizeDeliveryDate(input.requestedDeliveryDate);
    const checkoutSelection = normalizeCheckoutSelection(input);
    const pricingMode = input.pricingMode === "rate_113_online"
      ? "rate_113_online" as const
      : "rate_999_default" as const;
    if (pricingMode === "rate_113_online" && checkoutSelection.paymentMethod !== "cashless") {
      throw new RecoverableOrderSubmissionError("Online pricing requires cashless checkout.", "ORDER_PAYMENT_CONFIGURATION_INVALID");
    }
    console.info(submissionEvent("partner_order_submission_started", "submission_started", {
      submissionKey, orderId: null, cartId: null, companyId: null,
    }));
    const context = await diagnosticStep(
      "active_company_resolution",
      () => this.resolveContext(userId),
      { submissionKey },
    );
    const company = context.company;
    const existing = await this.orderRepository.findBySubmissionKey(submissionKey);
    if (existing) {
      assertSubmissionOwner(existing, company.id, userId, submittedCartId);
      const existingPricingMode = existing.payloadSnapshot.pricingMode === "rate_113_online"
        ? "rate_113_online"
        : "rate_999_default";
      if (existingPricingMode !== pricingMode) {
        throw new RecoverableOrderSubmissionError(
          "This checkout key was already used with another pricing mode.",
          "ORDER_PAYLOAD_VALIDATION_FAILED",
        );
      }
      if (existing.status === PartnerOrderStatus.Submitted) return existing;
      logRejectedTransition(existing.cartId, null, submissionKey, existing, "existing_submission_attempt");
      if (existing.status === PartnerOrderStatus.Unknown || existing.external1cRef || existing.external1cNumber) {
        throw new OrderReconciliationRequiredError();
      }
      if (existing.status === PartnerOrderStatus.Processing) throw new OrderSubmissionInProgressError();
      throw new RecoverableOrderSubmissionError();
    }

    console.info({
      event: "partner_order_submission_diagnostic",
      stage: "active_company_resolution",
      submissionKey,
      companyId: company.id,
      companyName: company.displayName,
    });
    if (!isOneCGuid(company.external1cId)) {
      failOrderSubmission(
        "counterparty_mapping",
        new RecoverableOrderSubmissionError(
          "The partner company is not fully linked to 1C.",
          "ORDER_COMPANY_MAPPING_MISSING",
        ),
        {
          submissionKey,
          companyId: company.id,
          companyName: company.displayName,
          counterpartyRef: company.external1cId,
          priceTypeRef: company.external1cPriceTypeId,
        },
      );
    }
    if (checkoutSelection.paymentMethod === "cashless" && !isOneCGuid(company.external1cContractId)) {
      failOrderSubmission(
        "contract_mapping",
        new RecoverableOrderSubmissionError(
          "The partner company has no verified local 1C contract mapping.",
          "ORDER_CONTRACT_MAPPING_MISSING",
        ),
        {
          submissionKey,
          companyId: company.id,
          companyName: company.displayName,
          adminResolutionPath: `/admin/companies/${company.id}?tab=integration`,
        },
      );
    }
    const counterpartyRef = company.external1cId;
    const [initialCheckoutConfiguration, cart] = await Promise.all([
      this.checkoutConfigurationRepository
        ? diagnosticStep(
            "checkout_configuration_resolution",
            () => this.checkoutConfigurationRepository!.getByCompanyId(company.id),
            { companyId: company.id, submissionKey },
          )
        : Promise.resolve(null),
      this.cartRepository.findActive(company.id, userId),
    ]);
    let checkoutReadiness = evaluateCheckoutReadiness(
      initialCheckoutConfiguration,
      checkoutSelection,
      true,
    );
    console.info({
      event: "partner_order_checkout_preflight",
      stage: "checkout_configuration",
      status: checkoutReadiness.status,
      code: checkoutReadiness.code,
      companyId: company.id,
      submissionKey,
      recoveryAttempt: 0,
    });
    if (checkoutReadiness.status === "RECOVERABLE") {
      console.info({
        event: "partner_order_checkout_recovery_attempted",
        recovery: checkoutReadiness.code,
        companyId: company.id,
        submissionKey,
      });
      const refreshedCheckoutConfiguration = this.checkoutConfigurationRepository
        ? await diagnosticStep(
            "checkout_configuration_recovery",
            () => this.checkoutConfigurationRepository!.getByCompanyId(company.id),
            { companyId: company.id, submissionKey },
          )
        : null;
      checkoutReadiness = evaluateCheckoutReadiness(
        refreshedCheckoutConfiguration,
        checkoutSelection,
        false,
      );
      console.info({
        event: checkoutReadiness.status === "READY"
          ? "partner_order_checkout_recovery_succeeded"
          : "partner_order_checkout_recovery_failed",
        recovery: "STALE_CHECKOUT_PROJECTION",
        status: checkoutReadiness.status,
        code: checkoutReadiness.code,
        companyId: company.id,
        submissionKey,
        recoveryAttempt: 1,
      });
    }
    if (checkoutReadiness.status !== "READY") {
      console.warn({
        event: "partner_order_checkout_blocked",
        reason: checkoutReadiness.code,
        companyId: company.id,
        submissionKey,
      });
      throw checkoutReadiness.error;
    }
    const resolvedCheckout = checkoutReadiness.resolved;
    if (!isOneCGuid(resolvedCheckout.contract.priceTypeRef)
      || !isOneCGuid(resolvedCheckout.contract.publishedPriceCurrencyRef)
      || !isOneCGuid(resolvedCheckout.contract.settlementCurrencyRef)
      || resolvedCheckout.contract.settlementCurrencyCode?.toUpperCase() !== "MDL") {
      failOrderSubmission(
        "price_type_currency_resolution",
        new RecoverableOrderSubmissionError(
          "The governed checkout currency is unavailable.",
          "ORDER_COMPANY_MAPPING_MISSING",
        ),
        {
          companyId: company.id,
          priceTypeRef: resolvedCheckout.contract.priceTypeRef,
          submissionKey,
        },
      );
    }
    const checkoutPriceTypeRef = resolvedCheckout.contract.priceTypeRef.trim().toLowerCase();
    const checkoutPublishedPriceCurrencyRef = resolvedCheckout.contract.publishedPriceCurrencyRef
      .trim()
      .toLowerCase();
    const checkoutSettlementCurrencyRef = resolvedCheckout.contract.settlementCurrencyRef
      .trim()
      .toLowerCase();
    let commercialRateChecked = false;
    const ensureCommercialRateFresh = async () => {
      if (!this.commercialRateCheckoutGuard) {
        failOrderSubmission("commercial_rate_freshness", new RecoverableOrderSubmissionError(
          "Коммерческий курс обновляется. Повторите оформление через несколько секунд.",
          "ORDER_PRICE_REFRESH_FAILED",
        ), { companyId: company.id, submissionKey, purpose: "retail_price_usd_to_mdl" });
      }
      let rateEvidence: Awaited<ReturnType<CommercialRateCheckoutGuardPort["ensureFresh"]>>;
      try {
        rateEvidence = await this.commercialRateCheckoutGuard.ensureFresh();
      } catch (error) {
        const correlationId = error && typeof error === "object" && "correlationId" in error
          && typeof error.correlationId === "string" ? error.correlationId : crypto.randomUUID();
        failOrderSubmission("commercial_rate_freshness", new RecoverableOrderSubmissionError(
          "Коммерческий курс обновляется. Повторите оформление через несколько секунд.",
          "ORDER_PRICE_REFRESH_FAILED",
          correlationId,
        ), { companyId: company.id, submissionKey, purpose: "retail_price_usd_to_mdl", correlationId });
      }
      if (!input.expectedCommercialRateId || input.expectedCommercialRateId !== rateEvidence.retailRateId) {
        failOrderSubmission("commercial_rate_reprice", new RecoverableOrderSubmissionError(
          "Коммерческий курс изменился. Проверьте обновлённую сумму заказа.",
          "ORDER_PRICE_CHANGED",
        ), {
          companyId: company.id, submissionKey, purpose: "retail_price_usd_to_mdl",
          expectedRateId: input.expectedCommercialRateId ?? null, activeRateId: rateEvidence.retailRateId,
          sourceCheckedAt: rateEvidence.checkedAt, targetedRefresh: rateEvidence.refreshed,
        });
      }
      commercialRateChecked = true;
    };
    if (resolvedCheckout.contract.publishedPriceCurrencyCode?.toUpperCase() === "USD") {
      await ensureCommercialRateFresh();
    }
    if (!cart) throw new RecoverableOrderSubmissionError("The active cart is not available.");
    if (cart.id !== submittedCartId) {
      console.warn({
        event: "partner_order_cart_intent_conflict",
        cartId: cart.id,
        submittedCartId,
        cartIntentVersion: cart.intentVersion,
        expectedIntentVersion,
        submissionKey,
        deployedCommitSha: deployedCommitSha(),
      });
      throw new RecoverableOrderSubmissionError(
        "Cart intent changed before checkout validation.",
        "ORDER_CART_VERSION_CONFLICT",
      );
    }
    const serverIntentVersion = cart.intentVersion;
    if (serverIntentVersion !== expectedIntentVersion) {
      console.info({
        event: "partner_order_client_intent_refreshed",
        cartId: cart.id,
        submittedIntentVersion: expectedIntentVersion,
        serverIntentVersion,
        submissionKey,
      });
    }
    if (cart.status === CartStatus.Submitting) {
      logRejectedTransition(cart.id, cart.status, submissionKey, null, "cart_already_submitting");
      throw new OrderSubmissionInProgressError();
    }
    if (cart.status !== CartStatus.Active) {
      logRejectedTransition(cart.id, cart.status, submissionKey, null, "cart_not_open");
      throw new RecoverableOrderSubmissionError("The active cart is not available.");
    }
    const cartItems = await this.cartRepository.listItems(cart.id);
    if (!cartItems.length) throw new RecoverableOrderSubmissionError("The cart is empty.");
    console.info({
      event: "partner_order_submission_diagnostic",
      stage: "cart_resolution",
      cartId: cart.id,
      cartStatus: cart.status,
      companyId: company.id,
      submissionKey,
      positionCount: cartItems.length,
      totalUnitCount: cartItems.reduce((sum, item) => sum + item.quantity, 0),
    });
    console.info(submissionEvent("partner_order_cart_resolved", "cart_resolved", {
      submissionKey, orderId: null, cartId: cart.id, companyId: company.id,
    }));

    const productIds = cartItems.map((item) => item.productId);
    let resolvedInputs;
    try {
      resolvedInputs = await Promise.all([
        diagnosticStep(
          "product_reference_resolution",
          () => this.catalogService.getProductOrderIdentities(userId, productIds),
          { cartId: cart.id, companyId: company.id, submissionKey },
        ),
        diagnosticStep(
          "partner_price_resolution",
          () => this.pricingInventoryService.getAuthoritativeOrderPricing
            ? this.pricingInventoryService.getAuthoritativeOrderPricing(
                userId,
                productIds,
                checkoutPriceTypeRef,
                cart.id,
              )
            : (this.pricingInventoryService.getAuthoritativeProductCommercialViews
                ? this.pricingInventoryService.getAuthoritativeProductCommercialViews(
                    userId,
                    productIds,
                  )
                : this.pricingInventoryService.getProductCommercialViews(
                    userId,
                    productIds,
                  )).then((views) => ({ commercialMode: "full" as const, views })),
          { cartId: cart.id, companyId: company.id, submissionKey },
        ),
      ]);
    } catch (error) {
      console.error({
        event: "partner_order_preflight_failed",
        stage: "preflight",
        cartId: cart.id,
        cartStatus: cart.status,
        companyId: company.id,
        submissionKey,
        ...diagnosticError(error),
      });
      if (error instanceof RecoverableOrderSubmissionError) throw error;
      if (error instanceof EffectiveCommercialPriceChangedError) {
        throw new RecoverableOrderSubmissionError(error.message, "ORDER_PRICE_CHANGED");
      }
      throw new RecoverableOrderSubmissionError("Order preflight validation failed.");
    }
    const [identities, initialOrderPricing] = resolvedInputs;
    let commercialViews = initialOrderPricing.views;
    const commercialMode = initialOrderPricing.commercialMode;
    if (!commercialRateChecked && commercialViews.some((view) => view.partnerPrice?.currencyCode === "USD")) {
      await ensureCommercialRateFresh();
    }
    const identitiesById = new Map(identities.map((item) => [item.id, item]));
    const initialViewsById = new Map(commercialViews.map((item) => [item.cartItemId ?? item.productId, item]));
    const staleCartItems = cartItems.filter((item) => {
      const updatedAt = (initialViewsById.get(item.id) ?? initialViewsById.get(item.productId))?.partnerPrice?.lastUpdatedAt;
      return !updatedAt || isStale(updatedAt, "price");
    });
    const staleProductIds = [...new Set(staleCartItems.map((item) => item.productId))];
    if (staleProductIds.length) {
      console.info({
        event: "partner_order_checkout_preflight",
        stage: "price_snapshot",
        status: "RECOVERABLE",
        code: "STALE_PRICE_SNAPSHOT",
        companyId: company.id,
        submissionKey,
        recoveryAttempt: 0,
      });
      console.warn({
        event: "partner_order_price_refresh_required",
        code: "ORDER_PRICE_REFRESH_REQUIRED",
        cartId: cart.id,
        companyId: company.id,
        submissionKey,
        staleProductCount: staleProductIds.length,
      });
      const priceRefreshService = this.priceRefreshService;
      if (!priceRefreshService) {
        failOrderSubmission("partner_price_freshness", new RecoverableOrderSubmissionError(
          "Authoritative price refresh is required.", "ORDER_PRICE_REFRESH_REQUIRED",
        ), { cartId: cart.id, companyId: company.id, submissionKey, staleProductCount: staleProductIds.length });
      }
      const refreshGroups = new Map<string, Set<string>>();
      for (const item of staleCartItems) {
        const evidence = (initialViewsById.get(item.id) ?? initialViewsById.get(item.productId))?.effectivePriceEvidence;
        if (evidence?.priceSource === "CAMPAIGN_SPECIAL_PRICE") {
          throw new RecoverableOrderSubmissionError("The governed campaign price remains stale.", "ORDER_PRICE_STALE");
        }
        // Only canonical server-resolved PROMO evidence can select a campaign profile.
        const priceTypeRef = evidence?.priceSource === "CAMPAIGN_PROMO"
          ? evidence.priceTypeRef : checkoutPriceTypeRef;
        const productRef = identitiesById.get(item.productId)?.external1cId?.trim() ?? "";
        if (!isOneCGuid(priceTypeRef) || !isOneCGuid(productRef)) {
          failOrderSubmission("partner_price_freshness", new RecoverableOrderSubmissionError(
            "Authoritative price refresh is required.",
            "ORDER_PRICE_DATA_MISSING",
          ), { cartId: cart.id, companyId: company.id, submissionKey, staleProductCount: staleProductIds.length });
        }
        const profile = priceTypeRef.toLowerCase();
        const refs = refreshGroups.get(profile) ?? new Set<string>();
        refs.add(productRef.toLowerCase());
        refreshGroups.set(profile, refs);
      }
      const beforePrices = new Map(cartItems.map((item) => {
        const price = (initialViewsById.get(item.id) ?? initialViewsById.get(item.productId))?.partnerPrice;
        return [item.id, price ? `${price.currencyCode}:${price.amount}` : null] as const;
      }));
      const refreshResults = [];
      try {
        console.info({
          event: "partner_order_checkout_recovery_attempted",
          recovery: "STALE_PRICE_SNAPSHOT",
          companyId: company.id,
          submissionKey,
        });
        for (const [externalPriceTypeRef, productRefs] of refreshGroups) {
          const result = await priceRefreshService.refresh({
            externalPriceTypeRef,
            externalProductRefs: [...productRefs],
          });
          refreshResults.push(result);
          console.info({
            event: "partner_order_price_profile_refreshed",
            cartId: cart.id, companyId: company.id, submissionKey, externalPriceTypeRef,
            ...result,
          });
        }
      } catch (error) {
        const correlationId = error instanceof OrderPriceDataMissingError || error instanceof OrderPriceRefreshFailedError
          ? error.correlationId
          : crypto.randomUUID();
        console.warn({
          event: "partner_order_checkout_recovery_failed",
          recovery: "STALE_PRICE_SNAPSHOT",
          companyId: company.id,
          submissionKey,
          correlationId,
        });
        failOrderSubmission("partner_price_refresh", new RecoverableOrderSubmissionError(
          error instanceof OrderPriceDataMissingError
            ? "Authoritative partner price data is missing."
            : "Authoritative partner price refresh failed.",
          error instanceof OrderPriceDataMissingError ? "ORDER_PRICE_DATA_MISSING" : "ORDER_PRICE_REFRESH_FAILED",
          correlationId,
        ), { cartId: cart.id, companyId: company.id, submissionKey, staleProductCount: staleProductIds.length });
      }
      let refreshedOrderPricing;
      try {
        refreshedOrderPricing = this.pricingInventoryService.getAuthoritativeOrderPricing
          ? await this.pricingInventoryService.getAuthoritativeOrderPricing(userId, productIds, checkoutPriceTypeRef, cart.id)
          : {
            commercialMode,
            views: this.pricingInventoryService.getAuthoritativeProductCommercialViews
              ? await this.pricingInventoryService.getAuthoritativeProductCommercialViews(userId, productIds)
              : await this.pricingInventoryService.getProductCommercialViews(userId, productIds),
          };
      } catch (error) {
        if (error instanceof EffectiveCommercialPriceChangedError) {
          throw new RecoverableOrderSubmissionError(error.message, "ORDER_PRICE_CHANGED");
        }
        throw error;
      }
      commercialViews = refreshedOrderPricing.views;
      const refreshedViewsById = new Map(commercialViews.map((item) => [item.cartItemId ?? item.productId, item]));
      const missingProductIds = staleCartItems.filter((item) => !(refreshedViewsById.get(item.id) ?? refreshedViewsById.get(item.productId))?.partnerPrice);
      if (missingProductIds.length) {
        failOrderSubmission("partner_price_refresh", new RecoverableOrderSubmissionError(
          "Authoritative partner price data is missing.", "ORDER_PRICE_DATA_MISSING",
        ), { cartId: cart.id, companyId: company.id, submissionKey, missingProductCount: missingProductIds.length });
      }
      const stillStale = staleCartItems.filter((item) => {
        const updatedAt = (refreshedViewsById.get(item.id) ?? refreshedViewsById.get(item.productId))?.partnerPrice?.lastUpdatedAt;
        return !updatedAt || isStale(updatedAt, "price");
      });
      if (stillStale.length) {
        failOrderSubmission("partner_price_refresh", new RecoverableOrderSubmissionError(
          "Authoritative partner prices remain stale.", "ORDER_PRICE_STALE",
        ), { cartId: cart.id, companyId: company.id, submissionKey, staleProductCount: stillStale.length });
      }
      const changedProductIds = cartItems.filter((item) => {
        const price = (refreshedViewsById.get(item.id) ?? refreshedViewsById.get(item.productId))?.partnerPrice;
        return beforePrices.get(item.id) !== (price ? `${price.currencyCode}:${price.amount}` : null);
      });
      console.info({
        event: "partner_order_price_refresh_completed",
        cartId: cart.id,
        companyId: company.id,
        submissionKey,
        productCount: refreshResults.reduce((total, result) => total + result.productCount, 0),
        providerRequestCount: refreshResults.reduce((total, result) => total + result.providerRequestCount, 0),
        deduplicated: refreshResults.every((result) => result.deduplicated),
        durationMs: refreshResults.reduce((total, result) => total + result.durationMs, 0),
        changedProductCount: changedProductIds.length,
      });
      console.info({
        event: "partner_order_checkout_recovery_succeeded",
        recovery: "STALE_PRICE_SNAPSHOT",
        companyId: company.id,
        submissionKey,
        recoveryAttempt: 1,
      });
      if (changedProductIds.length && (commercialMode === "full" || changedProductIds.some((item) =>
        (initialViewsById.get(item.id) ?? initialViewsById.get(item.productId))?.effectivePriceEvidence?.priceSource === "CAMPAIGN_PROMO"
      ))) {
        failOrderSubmission("partner_price_comparison", new RecoverableOrderSubmissionError(
          "One or more authoritative partner prices changed.", "ORDER_PRICE_CHANGED",
        ), { cartId: cart.id, companyId: company.id, submissionKey, changedProductCount: changedProductIds.length });
      }
      if (changedProductIds.length) {
        console.info({
          event: "partner_order_hidden_price_refresh_accepted",
          cartId: cart.id,
          companyId: company.id,
          submissionKey,
          commercialMode,
          changedProductCount: changedProductIds.length,
        });
      }
    }
    const staleStockProducts = commercialViews.filter((view) => !view.stock?.lastUpdatedAt || isStale(view.stock.lastUpdatedAt, "stock"));
    if (staleStockProducts.length) {
      console.warn({ event: "partner_order_preflight_warning", warning: "stale_stock", cartId: cart.id, companyId: company.id, submissionKey, staleProductCount: staleStockProducts.length });
    }
    console.info({ event: "partner_order_preflight_completed", cartId: cart.id, companyId: company.id, submissionKey, durationMs: Date.now() - preflightStartedAt, productCount: cartItems.length, databaseReadMode: "bulk" });
    if (!resolvedCheckout.contract.organizationRef) {
      failOrderSubmission(
        "organization_resolution",
        new RecoverableOrderSubmissionError(
          "The active 1C customer contract has no organization.",
          "ORDER_COMPANY_MAPPING_MISSING",
        ),
        { cartId: cart.id, companyId: company.id, contractRef: resolvedCheckout.contract.contractRef, submissionKey },
      );
    }
    console.info({
      event: "partner_order_submission_diagnostic",
      stage: "commercial_mapping_resolved",
      cartId: cart.id,
      companyId: company.id,
      companyName: company.displayName,
      counterpartyRef,
      contractRef: resolvedCheckout.contract.contractRef,
      organizationRef: resolvedCheckout.contract.organizationRef,
      priceTypeRef: checkoutPriceTypeRef,
      settlementCurrencyRef: resolvedCheckout.contract.settlementCurrencyRef,
      publishedPriceCurrencyRef: checkoutPublishedPriceCurrencyRef,
      submissionKey,
    });

    const viewsById = new Map(commercialViews.map((item) => [item.cartItemId ?? item.productId, item]));
    const pricedLines: Omit<OrderItemSnapshotInput, "externalVatRateRef">[] = cartItems.map((item) => {
      const identity = identitiesById.get(item.productId);
      const view = viewsById.get(item.id) ?? viewsById.get(item.productId);
      const sourcePrice = view?.partnerPrice;
      const price = pricingMode === "rate_113_online"
        ? view?.partnerPriceMdl
        : view?.partnerCheckoutPriceMdl;
      const evidence = price?.conversionEvidence;
      const rawExternal1cId = identity?.external1cId;
      const trimmedExternal1cId = typeof rawExternal1cId === "string" ? rawExternal1cId.trim() : null;
      const productReferenceIsValid = isOneCGuid(rawExternal1cId);
      console.info({
        event: "partner_order_product_reference_resolution",
        productId: item.productId,
        sku: identity?.sku ?? null,
        rawExternal1cId: rawExternal1cId ?? null,
        rawExternal1cIdType: typeof rawExternal1cId,
        trimmedExternal1cId,
        validatorFunctionName: "isOneCGuid",
        validatorResult: productReferenceIsValid,
        zeroGuidResult: isZeroGuid(rawExternal1cId),
        sourceFile: "src/modules/orders/services/order.service.ts",
        logicalBranchIdentifier: PRODUCT_REFERENCE_BRANCH,
        deployedCommitSha: deployedCommitSha(),
        databaseReferenceFieldName: "catalog_products.external_1c_id",
        resolvedProductRef: productReferenceIsValid ? trimmedExternal1cId : null,
        referenceSource: "current_catalog",
        commercialViewFound: Boolean(view),
        partnerPriceFound: Boolean(sourcePrice),
        partnerPriceCurrencyResolved: Boolean(price?.currencyCode),
        partnerPriceAmountValid: Boolean(
          price && Number.isFinite(price.amount) && price.amount > 0,
        ),
        partnerPriceFresh: Boolean(
          price?.lastUpdatedAt && !isStale(price.lastUpdatedAt, "price"),
        ),
      });
      if (!identity || !productReferenceIsValid || !trimmedExternal1cId) {
        failOrderSubmission(
          "product_reference_resolution",
          new RecoverableOrderSubmissionError(
            "A cart product is not linked to 1C.",
            "ORDER_PRODUCT_MAPPING_MISSING",
          ),
          { cartId: cart.id, companyId: company.id, productId: item.productId, sku: identity?.sku ?? null, submissionKey },
        );
      }
      if (!sourcePrice || !sourcePrice.currencyCode || !price || price.currencyCode !== "MDL"
        || !evidence || !Number.isFinite(price.amount) || price.amount <= 0) {
        failOrderSubmission(
          "partner_price_resolution",
          new RecoverableOrderSubmissionError(
            "A current partner price is unavailable.",
            "ORDER_PRICE_CHANGED",
          ),
          { cartId: cart.id, companyId: company.id, productId: item.productId, sku: identity.sku, product1cRef: identity.external1cId, submissionKey },
        );
      }
      const expectedSourceCurrency = view?.effectivePriceEvidence?.priceSource === "CAMPAIGN_SPECIAL_PRICE"
        ? view.effectivePriceEvidence.sourceCurrency
        : view?.effectivePriceEvidence?.priceSource === "CAMPAIGN_PROMO" ? "USD" : resolvedCheckout.contract.publishedPriceCurrencyCode;
      if (sourcePrice.currencyCode !== expectedSourceCurrency) {
        failOrderSubmission(
          "price_type_currency_resolution",
          new RecoverableOrderSubmissionError(
            "Published order prices do not match the governed price-type currency.",
            "ORDER_PRICE_CHANGED",
          ),
          {
            cartId: cart.id,
            companyId: company.id,
            submissionKey,
            publishedPriceCurrencyCode: resolvedCheckout.contract.publishedPriceCurrencyCode,
            linePriceCurrencyCode: sourcePrice.currencyCode,
          },
        );
      }
      if (evidence.resultingCurrencyCode !== "MDL" || !money(evidence.resultingAmount).eq(price.amount)
        || evidence.sourceCurrencyCode !== sourcePrice.currencyCode
        || !money(evidence.sourceAmount).eq(sourcePrice.amount)
        || (evidence.sourceCurrencyCode === "USD" && (
          evidence.ratePurpose !== (pricingMode === "rate_113_online"
            ? "partner_price_usd_to_mdl"
            : "retail_price_usd_to_mdl")
          || evidence.rateSourceType !== "one_c_automatic"
          || !evidence.rateId || !Number.isFinite(evidence.appliedRate)
          || money(evidence.appliedRate ?? 0).lte(0)
          || !evidence.rateEffectiveAt || !evidence.ratePublishedAt
          || !money(evidence.sourceAmount).times(evidence.appliedRate ?? 0)
            .toDecimalPlaces(0, Decimal.ROUND_HALF_UP).eq(price.amount)
        ))
        || (evidence.sourceCurrencyCode === "MDL" && (
          evidence.ratePurpose !== null || evidence.rateId !== null
          || evidence.appliedRate !== null || !money(evidence.sourceAmount).eq(price.amount)
        ))) {
        failOrderSubmission(
          "partner_price_conversion_evidence",
          new RecoverableOrderSubmissionError(
            "The governed MDL conversion evidence is unavailable.",
            "ORDER_PRICE_CHANGED",
          ),
          { cartId: cart.id, companyId: company.id, productId: item.productId, submissionKey },
        );
      }
      const lineTotal = money(price.amount).times(item.quantity).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
      return {
        cartItemId: item.id, productId: item.productId, externalProductRef: trimmedExternal1cId,
        externalCharacteristicRef: ZERO_CHARACTERISTIC_REF, externalUnitRef: DEFAULT_UNIT_REF,
        productName: identity.name, sku: identity.sku,
        quantity: item.quantity, partnerUnitPrice: price.amount, currencyCode: "MDL",
        lineTotal,
        sourceUnitPrice: evidence.sourceAmount,
        effectivePriceEvidence: view?.effectivePriceEvidence ?? null,
        sourceCurrencyCode: evidence.sourceCurrencyCode,
        appliedExchangeRate: evidence.appliedRate,
        exchangeRateId: evidence.rateId,
        exchangeRatePurpose: evidence.sourceCurrencyCode === "USD"
          ? (pricingMode === "rate_113_online"
            ? "partner_price_usd_to_mdl"
            : "retail_price_usd_to_mdl")
          : null,
        exchangeRateSourceType: evidence.sourceCurrencyCode === "USD"
          ? evidence.rateSourceType === "one_c_automatic" ? "one_c_automatic" : null
          : null,
        exchangeRateEffectiveAt: evidence.rateEffectiveAt,
        exchangeRatePublishedAt: evidence.ratePublishedAt,
        availableStock: view.stock?.exactAvailableQuantity ?? null,
        nearestArrivalDate: view.stock?.expectedArrival?.expectedDate ?? null,
        nearestArrivalQuantity: view.stock?.expectedArrival?.expectedQuantity ?? null,
      };
    });
    console.info({
      event: "partner_order_submission_diagnostic",
      stage: "product_reference_resolution_completed",
      cartId: cart.id,
      submissionKey,
      resolvedProductCount: pricedLines.length,
      deployedCommitSha: deployedCommitSha(),
    });
    const currencyCodes = [...new Set(pricedLines.map((item) => item.currencyCode))];
    if (currencyCodes.length !== 1 || currencyCodes[0] !== "MDL") {
      throw new RecoverableOrderSubmissionError("Cart prices are not available in MDL.");
    }
    // Resolve all tax evidence before acquiring the cart or attempting an ERP write.
    let snapshots: TaxedOrderItem[];
    try {
      const priceTypes = new Set([checkoutPriceTypeRef]);
      for (const { effectivePriceEvidence } of pricedLines) {
        if (effectivePriceEvidence?.priceSource === "CAMPAIGN_PROMO") {
          priceTypes.add(effectivePriceEvidence.priceTypeRef.toLowerCase());
        }
      }
      const basis = await this.orderProvider.resolveSalesOrderVat?.({
        productRefs: [...new Set(pricedLines.map((line) => line.externalProductRef.toLowerCase()))],
        priceTypeRefs: [...priceTypes],
        contractRef: resolvedCheckout.contract.contractRef,
        organizationRef: resolvedCheckout.contract.organizationRef!,
      });
      if (basis?.vatIncluded !== true) throw new Error("Unverified VAT inclusion.");
      snapshots = pricedLines.map((line) => {
        const rate = basis.rates.get(line.externalProductRef.toLowerCase());
        if (!rate || !isOneCGuid(rate.rateRef)) throw new Error("Unverified VAT reference.");
        return {
          ...line,
          externalVatRateRef: rate.rateRef.trim().toLowerCase(),
          vatRatePercent: rate.ratePercent,
          vatAmount: includedLineVat(line.lineTotal, rate.ratePercent),
        };
      });
    } catch (error) {
      failOrderSubmission(
        "order_vat_resolution",
        new RecoverableOrderSubmissionError(
          "1C order VAT could not be verified.",
          error instanceof IntegrationTimeoutError ? "ORDER_1C_TIMEOUT" : "ORDER_PAYLOAD_VALIDATION_FAILED",
        ),
        { cartId: cart.id, companyId: company.id, submissionKey, causeType: error instanceof Error ? error.name : "unknown" },
      );
    }
    const exportCurrencyCode = "MDL";
    console.info({
      event: "partner_order_submission_diagnostic",
      stage: "order_lines_resolved",
      cartId: cart.id,
      companyId: company.id,
      submissionKey,
      items: snapshots.map((item) => ({
        sku: item.sku,
        product1cRef: item.externalProductRef,
        quantity: item.quantity,
      })),
    });

    const salesOrder = buildSalesOrder({
      submissionKey, deliveryDate, companyRef: counterpartyRef,
      contractRef: resolvedCheckout.contract.contractRef, priceTypeRef: checkoutPriceTypeRef,
      organizationReference: ref(resolvedCheckout.contract.organizationRef!, "organization"),
      documentCurrencyRef: checkoutSettlementCurrencyRef,
      currencyCode: exportCurrencyCode, snapshots,
      paymentMethod: resolvedCheckout.paymentMethod,
      paymentDate: resolvedCheckout.paymentDate,
      fulfillmentMethod: resolvedCheckout.fulfillmentMethod,
      carrierReference: resolvedCheckout.carrierExternalRef
        ? ref(resolvedCheckout.carrierExternalRef, "delivery-carrier")
        : null,
    });
    const requestFingerprint = checkoutRequestFingerprint({
      cartId: cart.id,
      expectedIntentVersion: serverIntentVersion,
      salesOrder,
      pricingMode,
    });
    console.info(submissionEvent("partner_order_payload_built", "payload_built", {
      submissionKey, orderId: null, cartId: cart.id, companyId: company.id,
    }));
    if (this.options.useLegacyMinimalOrderPayload) {
      assertLegacyExportIntegrity(cartItems.length, salesOrder);
    }
    const attemptId = crypto.randomUUID();
    let order;
    try {
      console.info({
        event: "partner_order_submission_diagnostic",
        stage: "idempotency_acquisition",
        cartId: cart.id,
        companyId: company.id,
        submissionKey,
        submissionAttemptId: attemptId,
      });
      order = await this.orderRepository.beginSubmission({
        cartId: cart.id,
        expectedIntentVersion: serverIntentVersion,
        submissionKey,
        submissionAttemptId: attemptId,
        requestedDeliveryDate: deliveryDate,
        paymentMethod: resolvedCheckout.paymentMethod,
        paymentDate: resolvedCheckout.paymentDate,
        fulfillmentMethod: resolvedCheckout.fulfillmentMethod,
        carrierId: resolvedCheckout.carrierId,
        requestFingerprint,
        payloadSnapshot: {
          ...toJsonRecord(salesOrder),
          pricingMode,
          paymentIntent: pricingMode === "rate_113_online" ? "pay_now" : "pay_later",
          rateSnapshot: snapshots.map((item) => ({
            productId: item.productId,
            purpose: item.exchangeRatePurpose,
            value: item.appliedExchangeRate,
            source: item.exchangeRateSourceType,
            rateId: item.exchangeRateId,
            effectiveAt: item.exchangeRateEffectiveAt,
            publishedAt: item.exchangeRatePublishedAt,
          })),
          notificationLocale: input.notificationLocale === "ro" ? "ro" : "ru",
        },
        items: snapshots,
      });
    } catch (error) {
      console.error({ event: "partner_order_transition_rejected", cartId: cart.id, cartStatus: cart.status, submissionKey, transition: "active_to_submitting", repositoryErrorCode: error instanceof OrderRepositoryError ? error.code : null, repositoryErrorMessage: error instanceof OrderRepositoryError ? error.databaseMessage : null });
      const preparationError = mapOrderPreparationRepositoryError(error);
      if (preparationError) {
        console.warn({
          event: "partner_order_preparation_rejected",
          stage: "idempotency_acquisition",
          cartId: cart.id,
          companyId: company.id,
          submissionKey,
          submissionAttemptId: attemptId,
          databaseErrorCode: error instanceof OrderRepositoryError ? error.code : null,
          domainErrorCode: preparationError.code,
          correlationId: preparationError.correlationId,
        });
        throw preparationError;
      }
      if (
        error instanceof OrderRepositoryError
        && error.code === "P0001"
        && error.databaseMessage?.includes("CART_INTENT_VERSION_CONFLICT")
      ) {
        throw new RecoverableOrderSubmissionError(
          "Cart intent changed while checkout ownership was acquired.",
          "ORDER_CART_VERSION_CONFLICT",
        );
      }
      if (error instanceof OrderRepositoryError && error.code === "42883") {
        const infrastructureError = new RecoverableOrderSubmissionError(
          "Order submission infrastructure is unavailable.",
          "ORDER_SUBMISSION_INFRASTRUCTURE_FAILURE",
        );
        console.error({
          event: "partner_order_submission_infrastructure_failure",
          stage: "idempotency_acquisition",
          cartId: cart.id,
          companyId: company.id,
          submissionKey,
          submissionAttemptId: attemptId,
          databaseErrorCode: error.code,
          correlationId: infrastructureError.correlationId,
        });
        throw infrastructureError;
      }
      throw new RecoverableOrderSubmissionError(
        "Order submission state transition failed.",
        "ORDER_UNKNOWN_FAILURE",
      );
    }
    console.info({
      event: "partner_order_submission_diagnostic",
      stage: "idempotency_acquired",
      cartId: cart.id,
      companyId: company.id,
      submissionKey,
      submissionAttemptId: attemptId,
      orderId: order.id,
      orderStatus: order.status,
    });
    assertSubmissionOwner(order, company.id, userId, submittedCartId);
    if (order.submissionAttemptId !== attemptId) {
      if (order.status === PartnerOrderStatus.Submitted) return order;
      logRejectedTransition(cart.id, cart.status, submissionKey, order, "submission_attempt_not_owned");
      if (order.status === PartnerOrderStatus.Unknown || order.external1cRef || order.external1cNumber) throw new OrderReconciliationRequiredError();
      if (order.status === PartnerOrderStatus.Processing) throw new OrderSubmissionInProgressError();
      throw new RecoverableOrderSubmissionError();
    }

    let exported;
    try {
      console.info(submissionEvent("partner_order_one_c_post_started", "one_c_post_started", {
        submissionKey, orderId: order.id, cartId: cart.id, companyId: company.id,
      }));
      exported = await this.orderProvider.exportSalesOrder(salesOrder);
      console.info(submissionEvent("partner_order_read_back_verified", "read_back_verified", {
        submissionKey, orderId: order.id, cartId: cart.id, companyId: company.id,
      }));
    } catch (error) {
      console.error({
        event: "partner_order_submission_failed",
        stage: "one_c_order_export",
        cartId: cart.id,
        companyId: company.id,
        submissionKey,
        orderId: order.id,
        ...diagnosticError(error),
      });
      const ambiguous = error instanceof IntegrationTimeoutError || error instanceof IntegrationProviderUnavailableError;
      await this.orderRepository.failSubmission({
        orderId: order.id,
        status: ambiguous ? PartnerOrderStatus.Unknown : PartnerOrderStatus.Failed,
        errorCode: ambiguous ? "ONE_C_RESULT_UNKNOWN" : "ONE_C_REJECTED",
        errorMessage: ambiguous ? "1C order result requires reconciliation." : "1C rejected the customer order.",
      });
      if (ambiguous) throw new OrderReconciliationRequiredError();
      throw new RecoverableOrderSubmissionError(
        "1C rejected the customer order.",
        "ORDER_1C_VALIDATION_FAILED",
      );
    }

    try {
      const completedOrder = await this.orderRepository.completeSubmission({
        orderId: order.id, external1cRef: exported.orderReference.externalId,
        external1cNumber: exported.orderNumber, external1cDate: exported.documentDate,
        oneCOrderStatus: exported.status,
        documentTotal: sumMoney(snapshots.map((item) => item.lineTotal)),
        currencyCode: currencyCodes[0]!,
        contractNumber: resolvedCheckout.contract.number?.trim()
          || resolvedCheckout.contract.name.trim()
          || null,
        readBackResult: exported.readBack ?? {},
      });
      console.info({
        event: "partner_order_submission_diagnostic",
        stage: "portal_persistence_completed",
        cartId: cart.id,
        companyId: company.id,
        submissionKey,
        orderId: completedOrder.id,
        orderStatus: completedOrder.status,
        external1cRef: completedOrder.external1cRef,
        external1cNumber: completedOrder.external1cNumber,
      });
      console.info(submissionEvent("partner_order_cart_cleared", "cart_cleared", {
        submissionKey, orderId: completedOrder.id, cartId: cart.id, companyId: company.id,
      }));
      return completedOrder;
    } catch (error) {
      console.error({
        event: "partner_order_submission_failed",
        stage: "portal_persistence",
        cartId: cart.id,
        companyId: company.id,
        submissionKey,
        orderId: order.id,
        external1cRef: exported.orderReference.externalId,
        external1cNumber: exported.orderNumber,
        ...diagnosticError(error),
      });
      throw new OrderReconciliationRequiredError();
    }
  }

  async listOwnCompanyOrders(userId: string): Promise<PartnerOrderSummaryDto[]> {
    const context = await this.resolveContext(userId);
    const visibility = this.pricingInventoryService.getCommercialVisibility
      ? await this.pricingInventoryService.getCommercialVisibility(userId)
      : null;
    const orders = await this.orderRepository.listByCompanyId(context.company.id);
    const items = await this.orderRepository.listItemsByOrderIds(orders.map((order) => order.id));
    const itemsByOrder = groupItemsByOrder(items);
    return orders.map((order) =>
      toSummary(
        order,
        itemsByOrder.get(order.id) ?? [],
        visibility?.canViewPartnerTotals !== false,
      ),
    );
  }

  async getOrder(userId: string, orderId: string): Promise<PartnerOrderDetailDto> {
    const context = await this.resolveContext(userId);
    const visibility = this.pricingInventoryService.getCommercialVisibility
      ? await this.pricingInventoryService.getCommercialVisibility(userId)
      : null;
    const canViewPartnerPrice = visibility?.canViewPartnerPrice !== false;
    const order = await this.orderRepository.findById(orderId.trim());
    if (!order || order.companyId !== context.company.id) throw new NotFoundError("Order was not found.");
    const items = await this.orderRepository.listItems(order.id);
    return { ...toSummary(order, items, canViewPartnerPrice), companyName: context.company.displayName, contractNumber: order.contractNumber,
      lastSynchronizedAt: order.confirmedAt ?? order.lastReconciledAt ?? order.updatedAt, lines: items.map((item) => ({
      productName: item.productName, sku: item.sku, quantity: item.quantity,
      ...(canViewPartnerPrice
        ? {
            unitPrice: formatMoney(item.partnerUnitPrice, item.currencyCode),
            lineTotal: formatMoney(item.lineTotal, item.currencyCode),
          }
        : {}),
    })) };
  }

  async getReconciliationState(
    userId: string,
    orderId: string,
  ): Promise<PartnerOrderReconciliationStateDto> {
    const context = await this.resolveContext(userId);
    const order = await this.orderRepository.findById(orderId.trim());
    if (!order || order.companyId !== context.company.id) {
      throw new NotFoundError("Order was not found.");
    }
    return projectPartnerOrderReconciliationState(order);
  }

  async reconcileInternal(orderId: string): Promise<PartnerOrder> {
    const order = await this.orderRepository.findById(requireUuid(orderId.trim(), "Order ID"));
    if (!order) throw new NotFoundError("Order was not found.");
    if (order.status === PartnerOrderStatus.Submitted) return order;
    if (order.status !== PartnerOrderStatus.Unknown && order.status !== PartnerOrderStatus.Processing) {
      throw new RecoverableOrderSubmissionError("Order reconciliation is not available.");
    }
    const snapshot = parseSalesOrderSnapshot(order.payloadSnapshot);
    console.info(orderLog("partner_order_reconciliation_started", "reconciliation_started", order));
    const matches = await this.orderProvider.findExportedSalesOrders(snapshot);
    if (matches.length === 0) {
      const reconciled = await this.orderRepository.confirmNotCreated({ orderId: order.id, submissionKey: order.submissionKey });
      console.info(orderLog("partner_order_reconciliation_completed", "confirmed_not_created", reconciled));
      return reconciled;
    }
    if (matches.length > 1) {
      const reconciled = await this.orderRepository.markManualReviewRequired(order.id);
      console.warn(orderLog("partner_order_reconciliation_completed", "manual_review_required", reconciled));
      return reconciled;
    }

    const match = matches[0]!;
    const items = await this.orderRepository.listItems(order.id);
    const completed = await this.orderRepository.completeSubmission({
      orderId: order.id,
      external1cRef: match.orderReference.externalId,
      external1cNumber: match.orderNumber,
      external1cDate: match.documentDate,
      oneCOrderStatus: match.status,
      documentTotal: sumMoney(items.map((item) => item.lineTotal)),
      currencyCode: singleCurrency(items),
      contractNumber: order.contractNumber,
      readBackResult: match.readBack ?? {},
    });
    console.info(orderLog("partner_order_reconciliation_completed", "confirmed", completed));
    return completed;
  }

  private async resolveContext(userId: string) {
    const memberships = await this.companyAccessService.getOwnMemberships(userId);
    const membership = memberships.find((item) => item.status === MembershipStatus.Active);
    const context = await this.companyAccessService.getActiveCompanyContext(userId, membership?.companyId ?? "");
    await this.permissionService.ensurePermission(userId, context.company.id, ORDERS_PERMISSION);
    return context;
  }
}

const ORDER_PREPARATION_CODES = new Set<RecoverableOrderSubmissionCode>([
  "ORDER_PRICE_CHANGED",
  "ORDER_CART_VERSION_CONFLICT",
  "ORDER_INVALID_SHIPMENT_DATE",
  "ORDER_PAYMENT_CONFIGURATION_INVALID",
  "ORDER_FULFILLMENT_CONFIGURATION_INVALID",
  "ORDER_COMPANY_MAPPING_MISSING",
  "ORDER_CONTRACT_INVALID",
  "ORDER_PAYLOAD_VALIDATION_FAILED",
]);

function mapOrderPreparationRepositoryError(error: unknown): RecoverableOrderSubmissionError | null {
  if (!(error instanceof OrderRepositoryError)) return null;

  const databaseMessage = error.databaseMessage ?? "";
  if (error.code === "PT409") {
    const domainCode = databaseMessage.trim() as RecoverableOrderSubmissionCode;
    if (ORDER_PREPARATION_CODES.has(domainCode)) {
      return new RecoverableOrderSubmissionError(databaseMessage, domainCode);
    }
  }

  if (error.code !== "23514") return null;

  if (databaseMessage.includes("company mapping")) {
    return new RecoverableOrderSubmissionError(databaseMessage, "ORDER_COMPANY_MAPPING_MISSING");
  }
  if (databaseMessage.includes("contract mapping")) {
    return new RecoverableOrderSubmissionError(databaseMessage, "ORDER_CONTRACT_INVALID");
  }
  if (databaseMessage.includes("carrier") || databaseMessage.includes("Pickup")) {
    return new RecoverableOrderSubmissionError(
      databaseMessage,
      "ORDER_FULFILLMENT_CONFIGURATION_INVALID",
    );
  }
  if (databaseMessage.includes("commercial mapping") || databaseMessage.includes("Order submission")) {
    return new RecoverableOrderSubmissionError(databaseMessage, "ORDER_PAYLOAD_VALIDATION_FAILED");
  }
  return null;
}

// Replays must still belong to the original purchase, even after the active cart changes.
function assertSubmissionOwner(order: PartnerOrder, companyId: string, userId: string, cartId: string) {
  if (order.companyId !== companyId || order.submittedBy !== userId || order.cartId !== cartId) {
    throw new RecoverableOrderSubmissionError("Checkout context changed.", "ORDER_CART_VERSION_CONFLICT");
  }
}

type TaxedOrderItem = OrderItemSnapshotInput & { vatRatePercent: number; vatAmount: number };

function buildSalesOrder(input: {
  submissionKey: string; deliveryDate: string; companyRef: string; contractRef: string; priceTypeRef: string;
  organizationReference: ExternalReferenceDTO; documentCurrencyRef: string; currencyCode: string;
  snapshots: TaxedOrderItem[];
  paymentMethod: CheckoutPaymentMethod; paymentDate: string; fulfillmentMethod: CheckoutFulfillmentMethod;
  carrierReference: ExternalReferenceDTO | null;
}): SalesOrderDTO {
  return {
    reference: null,
    partnerCompanyReference: ref(input.companyRef, "counterparty"),
    contractReference: ref(input.contractRef, "customer-contract"),
    authorReference: ref(REST_AUTHOR_REF, "user"),
    organizationReference: input.organizationReference,
    priceTypeReference: ref(input.priceTypeRef, "price-type"),
    currencyReference: ref(input.documentCurrencyRef, "currency"),
    orderStateReference: ref(ORDER_STATE_REF, "order-state"),
    salesStructuralUnitReference: ref(SALES_STRUCTURAL_UNIT_REF, "structural-unit"),
    reservationStructuralUnitReference: ref(RESERVATION_STRUCTURAL_UNIT_REF, "structural-unit"),
    portalOrderReference: input.submissionKey,
    status: "draft",
    currency: input.currencyCode,
    requestedDeliveryDate: input.deliveryDate,
    paymentMethod: input.paymentMethod,
    plannedPaymentDate: input.paymentDate,
    fulfillmentMethod: input.fulfillmentMethod,
    carrierReference: input.carrierReference,
    documentTotal: sumMoney(input.snapshots.map((item) => item.lineTotal)),
    vatIncluded: true,
    vatAmount: sumMoney(input.snapshots.map((item) => item.vatAmount)),
    items: input.snapshots.map((item) => ({
      productReference: ref(item.externalProductRef, "catalog-product"), sku: item.sku, name: item.productName,
      quantity: item.quantity, unitCode: null, price: { amount: item.partnerUnitPrice, currency: item.currencyCode },
      characteristicReference: ref(item.externalCharacteristicRef, "product-characteristic"),
      unitReference: ref(item.externalUnitRef, "unit"), vatRateReference: ref(item.externalVatRateRef, "vat-rate"), lineTotal: item.lineTotal,
      vatRatePercent: item.vatRatePercent, vatAmount: item.vatAmount,
    })),
    comment: `Заказ создан через Novotech Partner Platform. Идентификатор: ${input.submissionKey}`,
    metadata: null,
  };
}

export function assertLegacyExportIntegrity(
  expectedLineCount: number,
  order: SalesOrderDTO,
): void {
  const linesAreValid = order.items.length === expectedLineCount &&
    order.items.every((item) =>
      Number.isInteger(item.quantity) && item.quantity > 0 &&
      item.price !== null && Number.isFinite(item.price.amount) && item.price.amount > 0 &&
      Number.isFinite(item.lineTotal) && item.lineTotal > 0,
    );
  const lineTotal = sumMoney(order.items.map((item) => item.lineTotal));
  if (!linesAreValid || lineTotal !== roundMoney(order.documentTotal)) {
    throw new RecoverableOrderSubmissionError(
      "The legacy 1C order payload failed total integrity validation.",
    );
  }
}

function ref(externalId: string, externalType: string): ExternalReferenceDTO { return { providerCode: "one-c", externalId, externalType }; }

function normalizeCheckoutSelection(
  input: {
    paymentMethod?: CheckoutPaymentMethod;
    paymentDate?: string;
    fulfillmentMethod?: CheckoutFulfillmentMethod;
    carrierId?: string | null;
  },
): CheckoutSelection {
  const paymentMethod = input.paymentMethod;
  const fulfillmentMethod = input.fulfillmentMethod;
  if (paymentMethod !== "cashless" && paymentMethod !== "cash") {
    throw new RecoverableOrderSubmissionError("Payment method is invalid.", "ORDER_PAYMENT_METHOD_UNAVAILABLE");
  }
  if (fulfillmentMethod !== "pickup" && fulfillmentMethod !== "delivery") {
    throw new RecoverableOrderSubmissionError("Fulfillment method is invalid.", "ORDER_FULFILLMENT_INVALID");
  }
  return {
    paymentMethod,
    paymentDate: normalizePaymentDate(input.paymentDate ?? ""),
    fulfillmentMethod,
    carrierId: input.carrierId ? requireUuid(input.carrierId, "Carrier") : null,
  };
}

function checkoutRequestFingerprint(input: {
  cartId: string;
  expectedIntentVersion: number;
  salesOrder: SalesOrderDTO;
  pricingMode: "rate_999_default" | "rate_113_online";
}): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}
function requireUuid(value: string, label: string): string { if (!isUuid(value)) throw new RecoverableOrderSubmissionError(`${label} is invalid.`); return value.toLowerCase(); }
function requireIntentVersion(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RecoverableOrderSubmissionError(
      "Cart intent version is invalid.",
      "ORDER_CART_VERSION_CONFLICT",
    );
  }
  return value;
}
function isUuid(value: string | null | undefined): value is string { return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value); }
function isOneCGuid(value: string | null | undefined): value is string {
  if (typeof value !== "string") return false;
  const normalized = value.trim();
  return !isZeroGuid(normalized) &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(normalized);
}
function isZeroGuid(value: string | null | undefined): boolean { return typeof value === "string" && value.trim().toLowerCase() === ZERO_CHARACTERISTIC_REF; }
function deployedCommitSha(): string { return process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local"; }
function normalizeDeliveryDate(value: string): string {
  const normalized = value.trim();
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(normalized) ||
    Date.parse(`${normalized}T23:59:59Z`) < Date.now()
  ) {
    throw new RecoverableOrderSubmissionError(
      "Requested delivery date is invalid.",
      "ORDER_INVALID_SHIPMENT_DATE",
    );
  }
  return normalized;
}
function normalizePaymentDate(value: string): string {
  const normalized = value.trim();
  const parsed = Date.parse(`${normalized}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(normalized) ||
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== normalized ||
    Date.parse(`${normalized}T23:59:59Z`) < Date.now()
  ) {
    throw new RecoverableOrderSubmissionError(
      "Payment date is invalid.",
      "ORDER_INVALID_PAYMENT_DATE",
    );
  }
  return normalized;
}
function money(value: Decimal.Value): Decimal { return new Decimal(value); }
function roundMoney(value: Decimal.Value): number {
  return money(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}
function sumMoney(values: readonly Decimal.Value[]): number {
  return roundMoney(values.reduce<Decimal>((sum, value) => sum.plus(value), new Decimal(0)));
}
function toJsonRecord(value: SalesOrderDTO): Record<string, unknown> { return JSON.parse(JSON.stringify(value)) as Record<string, unknown>; }
function toSummary(
  order: PartnerOrder,
  items: PartnerOrderItem[],
  canViewPartnerTotals: boolean,
): PartnerOrderSummaryDto {
  const currencyCode = order.currencyCode ?? (items.length ? singleCurrency(items) : null);
  const total = order.documentTotal ?? items.reduce((sum, item) => sum + item.lineTotal, 0);
  return {
    id: order.id,
    status: order.status,
    external1cNumber: order.external1cNumber,
    requestedDeliveryDate: order.requestedDeliveryDate,
    submittedAt: order.submittedAt,
    createdAt: order.createdAt,
    confirmedAt: order.confirmedAt,
    integrationStatus: order.integrationStatus,
    oneCOrderStatus: order.oneCOrderStatus,
    ...(canViewPartnerTotals
      ? {
          documentTotal: currencyCode ? formatMoney(total, currencyCode) : null,
          currencyCode,
        }
      : {}),
    positionCount: items.length,
    totalUnitCount: items.reduce((sum, item) => sum + item.quantity, 0),
  };
}

function formatMoney(amount: number, currency: string): string { return new Intl.NumberFormat("ru-RU", { style: "currency", currency }).format(amount); }

function groupItemsByOrder(items: PartnerOrderItem[]): Map<string, PartnerOrderItem[]> {
  const result = new Map<string, PartnerOrderItem[]>();
  for (const item of items) result.set(item.orderId, [...(result.get(item.orderId) ?? []), item]);
  return result;
}

function singleCurrency(items: PartnerOrderItem[]): string {
  const currencies = [...new Set(items.map((item) => item.currencyCode))];
  if (currencies.length !== 1) throw new RecoverableOrderSubmissionError("Order snapshot currency is inconsistent.");
  return currencies[0]!;
}

function parseSalesOrderSnapshot(value: Record<string, unknown>): SalesOrderDTO {
  if (!value || typeof value !== "object" || !Array.isArray(value.items) || typeof value.portalOrderReference !== "string") {
    throw new RecoverableOrderSubmissionError("Order snapshot is unavailable for reconciliation.");
  }
  return value as SalesOrderDTO;
}

function orderLog(event: string, stage: string, order: PartnerOrder): Record<string, unknown> {
  return {
    event,
    stage,
    submissionKey: order.submissionKey,
    orderId: order.id,
    cartId: order.cartId,
    companyId: order.companyId,
    deployedCommitSha: deployedCommitSha(),
  };
}

function submissionEvent(
  event: string,
  stage: string,
  identifiers: { submissionKey: string; orderId: string | null; cartId: string | null; companyId: string | null },
): Record<string, unknown> {
  return { event, stage, ...identifiers, deployedCommitSha: deployedCommitSha() };
}

async function diagnosticStep<T>(
  stage: string,
  operation: () => Promise<T>,
  details: Record<string, unknown>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    console.error({
      event: "partner_order_submission_failed",
      stage,
      ...details,
      ...diagnosticError(error),
    });
    throw error;
  }
}

function failOrderSubmission(
  stage: string,
  error: Error,
  details: Record<string, unknown>,
): never {
  console.error({
    event: "partner_order_submission_failed",
    stage,
    ...details,
    ...diagnosticError(error),
  });
  throw error;
}

function diagnosticError(error: unknown): Record<string, unknown> {
  return {
    errorType: error instanceof Error ? error.constructor.name : typeof error,
    errorName: error instanceof Error ? error.name : null,
    errorMessage: error instanceof Error ? error.message : null,
    errorStack: error instanceof Error ? error.stack : null,
  };
}

function logRejectedTransition(
  cartId: string | null,
  cartStatus: string | null,
  submissionKey: string,
  order: PartnerOrder | null,
  transition: string,
): void {
  console.error({
    event: "partner_order_transition_rejected",
    cartId,
    cartStatus,
    submissionKey,
    existingOrderAttemptId: order?.submissionAttemptId ?? null,
    existingOrderStatus: order?.status ?? null,
    transition,
  });
}
