"use server";

import { refresh, revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { type ActionResult, failureFromError, invalidInput, success } from "../../access-control/actions/action-result";
import { createUserProfileService, getAuthenticatedUserId } from "../../access-control/actions/service-factory";
import { ForbiddenError } from "../../access-control/services";
import { UserType } from "../../access-control/types";
import { getPartnerLocale } from "../../partner-locale/server";
import { createMerchandisingService } from "../../merchandising/actions/service-factory";
import { type PartnerOrderHistoryDetailDto, type PartnerOrderHistorySyncResult, type PartnerOrderDetailDto, type PartnerOrderReconciliationStateDto, type PartnerOrderSummaryDto, type PlannedShipmentDto } from "../services";
import type { PartnerOrder } from "../types";
import type { CheckoutFulfillmentMethod, CheckoutPaymentMethod } from "../repositories";
import { partnerOrderRedirectTo } from "../order-navigation";
import { createPartnerOrderHistoryService, createPartnerOrderService } from "./service-factory";
import { createPartnerOrderHistoryListService } from "./order-history-list.factory";
import { orderSubmissionFailure } from "./order-action-error";
import { paymentReturnCookieMaxAgeSeconds, paymentReturnCookieName } from "../../payments/payment-return-access";
import { createB2bPaymentService, maibConfigurationSummary } from "../../payments/server";
import type { PaymentInitiationOutcome } from "../../payments";

export async function submitCartOrderAction(
  _state: ActionResult<PartnerOrderSubmissionReceipt | null>,
  formData: FormData,
): Promise<ActionResult<PartnerOrderSubmissionReceipt | null>> {
  const cartId = text(formData, "cartId");
  const expectedIntentVersion = Number(text(formData, "expectedIntentVersion"));
  const submissionKey = text(formData, "submissionKey");
  const expectedCommercialRateId = text(formData, "expectedCommercialRateId") || null;
  const requestedDeliveryDate = text(formData, "requestedDeliveryDate");
  const requestedPaymentMethod = text(formData, "paymentMethod");
  const paymentMethod = (requestedPaymentMethod === "online" ? "cashless" : requestedPaymentMethod) as CheckoutPaymentMethod;
  const paymentDate = text(formData, "paymentDate");
  const fulfillmentMethod = text(formData, "fulfillmentMethod") as CheckoutFulfillmentMethod;
  const carrierId = text(formData, "carrierId") || null;
  if (
    !cartId
    || !Number.isSafeInteger(expectedIntentVersion)
    || expectedIntentVersion < 1
    || !submissionKey
    || !requestedDeliveryDate
    || !["cashless", "cash", "online"].includes(requestedPaymentMethod)
    || !["pickup", "delivery"].includes(fulfillmentMethod)
    || (fulfillmentMethod === "delivery" && !carrierId)
  ) {
    return invalidInput("Проверьте корзину и дату отгрузки.");
  }
  if (requestedPaymentMethod === "online"
    && (paymentDate !== chisinauBusinessDate() || !maibConfigurationSummary().ready)) {
    return invalidInput("Онлайн-оплата доступна только для полной оплаты сегодня.");
  }
  try {
    const [userId, notificationLocale] = await Promise.all([
      getAuthenticatedUserId(),
      getPartnerLocale(),
    ]);
    const order = await createPartnerOrderService().submit(
      userId,
      {
        cartId,
        expectedIntentVersion,
        submissionKey,
        expectedCommercialRateId,
        requestedDeliveryDate,
        paymentMethod,
        paymentDate,
        pricingMode: requestedPaymentMethod === "online" ? "rate_113_online" : "rate_999_default",
        fulfillmentMethod,
        carrierId,
        notificationLocale,
      },
    );
    revalidatePath("/cabinet", "layout"); revalidatePath("/cabinet/cart"); revalidatePath("/cabinet/orders");
    let redirectTo = partnerOrderRedirectTo(order.id);
    let paymentInitiationOutcome: PaymentInitiationOutcome | null = null;
    if (requestedPaymentMethod === "online") {
      try {
        const payment = await createB2bPaymentService().initiate({
          partnerOrderId: order.id,
          idempotencyKey: submissionKey,
          locale: notificationLocale,
        });
        paymentInitiationOutcome = payment.outcome;
        const cookieName = payment.paymentAttemptId
          ? paymentReturnCookieName(payment.paymentAttemptId)
          : null;
        if (payment.outcome === "SUCCESS" && payment.checkoutUrl
          && payment.returnAccessToken && cookieName) {
          (await cookies()).set(cookieName, payment.returnAccessToken, {
            httpOnly: true,
            maxAge: paymentReturnCookieMaxAgeSeconds,
            path: "/payment/return",
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
          });
          redirectTo = payment.checkoutUrl;
        } else {
          redirectTo = `${partnerOrderRedirectTo(order.id)}&payment=${payment.outcome.toLowerCase()}`;
        }
      } catch {
        paymentInitiationOutcome = "CONFIGURATION_ERROR";
        redirectTo = `${partnerOrderRedirectTo(order.id)}&payment=configuration_error`;
      }
    }
    return success(`Заказ ${order.external1cNumber ?? ""} создан в 1С.`, {
      id: order.id,
      external1cNumber: order.external1cNumber,
      redirectTo,
      status: order.status,
      paymentInitiationOutcome,
    });
  } catch (error) {
    const failure = orderSubmissionFailure(error) ?? failureFromError(error);
    if (failure.errorCode === "ORDER_PRICE_CHANGED") {
      revalidatePath("/cabinet/cart");
    }
    return failure;
  }
}

export type PartnerOrderSubmissionReceipt = Pick<
  PartnerOrder,
  "id" | "external1cNumber" | "status"
> & { redirectTo: string; paymentInitiationOutcome?: PaymentInitiationOutcome | null };

export async function listPartnerOrdersAction(): Promise<ActionResult<PartnerOrderSummaryDto[]>> {
  try { return success("Orders loaded.", await createPartnerOrderService().listOwnCompanyOrders(await getAuthenticatedUserId())); }
  catch (error) { return failureFromError(error); }
}

export async function getPartnerOrderAction(orderId: string): Promise<ActionResult<PartnerOrderDetailDto>> {
  try { return success("Order loaded.", await createPartnerOrderService().getOrder(await getAuthenticatedUserId(), orderId)); }
  catch (error) { return failureFromError(error); }
}

export async function getPartnerOrderReconciliationStateAction(
  orderId: string,
): Promise<ActionResult<PartnerOrderReconciliationStateDto>> {
  try {
    const userId = await getAuthenticatedUserId();
    return success(
      "Order reconciliation state loaded.",
      await createPartnerOrderService().getReconciliationState(userId, orderId),
    );
  } catch (error) {
    return failureFromError(error);
  }
}

export async function getPartnerOrderHistoryAction(orderId: string): Promise<ActionResult<PartnerOrderHistoryDetailDto>> {
  const startedAt = performance.now();
  try {
    const userId = await getAuthenticatedUserId();
    const authenticatedAt = performance.now();
    const detail = await createPartnerOrderHistoryListService().get(userId, orderId);
    const completedAt = performance.now();
    console.info(JSON.stringify({
      event: "partner_order_detail_loaded",
      stageMs: {
        auth: Math.round((authenticatedAt - startedAt) * 100) / 100,
        aggregate: Math.round((completedAt - authenticatedAt) * 100) / 100,
      },
      durationMs: Math.round((completedAt - startedAt) * 100) / 100,
      lineCount: detail.lines.length,
      historyEventCount: detail.timeline.length,
      documentCount: detail.documents.length,
      payloadBytes: Buffer.byteLength(JSON.stringify(detail)),
      liveOneCCallCount: 0,
      deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA ?? "local",
    }));
    return success("Order history loaded.", detail);
  } catch (error) {
    return failureFromError(error);
  }
}

export async function listPlannedShipmentsAction(input: { page?: number | string | null } = {}): Promise<ActionResult<{ shipments: PlannedShipmentDto[]; page: number; totalPages: number; total: number }>> {
  try {
    return success("Planned shipments loaded.", await createPartnerOrderHistoryService().listPlannedShipments(await getAuthenticatedUserId(), input));
  } catch (error) {
    return failureFromError(error);
  }
}

export async function createOrderDateChangeRequestAction(
  _state: ActionResult<import("../types").OrderDateChangeRequest | null>,
  formData: FormData,
): Promise<ActionResult<import("../types").OrderDateChangeRequest | null>> {
  const orderHistoryId = text(formData, "orderHistoryId");
  const requestedDate = text(formData, "requestedDate");
  if (!orderHistoryId || !requestedDate) return invalidInput("Укажите новую дату отгрузки.");
  try {
    const request = await createPartnerOrderHistoryService().createDateChangeRequest(
      await getAuthenticatedUserId(), orderHistoryId, requestedDate, text(formData, "comment"),
    );
    revalidatePath("/cabinet/reservation-requests");
    return success("Запрос на перенос даты отправлен.", request);
  } catch (error) {
    return failureFromError(error);
  }
}

export async function cancelOrderDateChangeRequestAction(requestId: string): Promise<ActionResult<import("../types").OrderDateChangeRequest>> {
  try {
    const request = await createPartnerOrderHistoryService().cancelDateChangeRequest(await getAuthenticatedUserId(), requestId);
    revalidatePath("/cabinet/reservation-requests");
    return success("Запрос отменён.", request);
  } catch (error) {
    return failureFromError(error);
  }
}

export async function refreshPartnerOrderHistoryAction(): Promise<ActionResult<PartnerOrderHistorySyncResult>> {
  try {
    const result = await createPartnerOrderHistoryService().syncOwnCompany(await getAuthenticatedUserId(), "incremental");
    await refreshPopularityProjection("partner_manual_order_history_refresh");
    revalidatePath("/cabinet/orders");
    revalidatePath("/cabinet/orders/[id]", "page");
    revalidatePath("/cabinet/catalog");
    revalidatePath("/cabinet");
    refresh();
    return success("История заказов обновлена.", result);
  } catch (error) {
    return failureFromError(error);
  }
}

async function refreshPopularityProjection(trigger: string): Promise<void> {
  try {
    await createMerchandisingService().refreshB2bPopularity();
  } catch (error) {
    console.error({
      event: "b2b_product_demand_ranking_refresh_failed",
      trigger,
      errorType: error instanceof Error ? error.name : typeof error,
      deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local",
    });
  }
}

export async function reconcilePartnerOrderAction(orderId: string): Promise<ActionResult<PartnerOrder>> {
  try {
    const userId = await getAuthenticatedUserId();
    const profile = await createUserProfileService().ensureActiveUser(userId);
    if (profile.userType !== UserType.Internal && profile.userType !== UserType.Admin) throw new ForbiddenError();
    const order = await createPartnerOrderService().reconcileInternal(orderId);
    revalidatePath("/cabinet/orders");
    revalidatePath(`/cabinet/orders/${order.id}`);
    return success("Статус заказа уточнён.", order);
  } catch (error) {
    return failureFromError(error);
  }
}

function text(formData: FormData, key: string): string { const value = formData.get(key); return typeof value === "string" ? value.trim() : ""; }

function chisinauBusinessDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Europe/Chisinau",
    year: "numeric",
  }).formatToParts(now);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}
