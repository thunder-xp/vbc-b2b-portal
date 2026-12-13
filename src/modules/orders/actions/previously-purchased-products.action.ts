"use server";

import {
  emitRequestTotal,
  measurePerformanceStage,
} from "@/src/lib/performance/request-diagnostics";

import {
  type ActionResult,
  failureFromError,
  success,
} from "../../access-control/actions/action-result";
import { getAuthenticatedUserId } from "../../access-control/actions/service-factory";
import type {
  MyPurchasedProductDto,
  MyPurchasedProductsInput,
  PreviouslyPurchasedProductDto,
} from "../services/order-history.service";
import type { PurchasedProductPage } from "../repositories/order-history.repository";
import { createPartnerOrderHistoryListService } from "./order-history-list.factory";
import type { EffectiveRollingPeriod } from "../../commerce-period";

export async function listMyPurchasedProductsAction(
  input: MyPurchasedProductsInput = {},
): Promise<ActionResult<PurchasedProductPage<MyPurchasedProductDto>>> {
  return purchasedPage((userId) => createPartnerOrderHistoryListService().listMyPurchasedProducts(userId, input));
}

export async function listPreviouslyPurchasedProductsAction(input: {
  categoryIds?: string[];
  limit?: number;
  offset?: number;
  period?: EffectiveRollingPeriod;
  search?: string | null;
} = {}): Promise<ActionResult<PurchasedProductPage<PreviouslyPurchasedProductDto>>> {
  return purchasedPage((userId) => createPartnerOrderHistoryListService().listPreviouslyPurchasedProducts(userId, input));
}

async function purchasedPage<T>(read: (userId: string) => Promise<PurchasedProductPage<T>>): Promise<ActionResult<PurchasedProductPage<T>>> {
  try {
    const userId = await measurePerformanceStage(
      "repeat-purchase",
      "auth",
      getAuthenticatedUserId,
    );
    const page = await measurePerformanceStage(
      "repeat-purchase",
      "previously_purchased_products",
      () => read(userId),
    );
    return success("Previously purchased products loaded.", page);
  } catch (error) {
    return failureFromError(error);
  } finally {
    emitRequestTotal("repeat-purchase");
  }
}
