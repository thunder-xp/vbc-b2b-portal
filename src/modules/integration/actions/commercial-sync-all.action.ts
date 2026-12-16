"use server";

import { failureFromError, success, type ActionResult } from "../../access-control/actions/action-result";
import { requireAdminPermission } from "../../admin/services";
import { getOneCCommercialRatesEnv, getOneCEnv } from "../../../lib/env";
import {
  createChunkedPriceSyncService,
  createChunkedStockSyncService,
  createExchangeRateSyncService,
} from "../services";
import { launchPriceSync, PriceSyncLaunchError } from "../sync/price-sync-continuation";
import { launchStockSync, StockLaunchError } from "../sync/stock-sync-launcher";

type StepStatus = "completed" | "queued" | "locked" | "deferred" | "failed";

export type CommercialSyncAllResult = {
  rates: StepStatus;
  prices: StepStatus;
  stock: StepStatus;
  arrivals: StepStatus;
};

export async function syncAllCommercialDataAction(): Promise<ActionResult<CommercialSyncAllResult>> {
  try {
    await requireAdminPermission("admin.integrations.manage");
    const result: CommercialSyncAllResult = {
      rates: "failed",
      prices: "deferred",
      stock: "deferred",
      arrivals: "deferred",
    };

    try {
      await createExchangeRateSyncService(getOneCCommercialRatesEnv()).sync();
      result.rates = "completed";
    } catch (error) {
      console.error({
        event: "manual_commercial_sync_step_failed",
        step: "rates",
        errorType: error instanceof Error ? error.name : typeof error,
      });
      await startStock(result);
      return success("Проверка курса не выполнена. Цены не запускались; остатки и поступления обрабатываются независимо.", result);
    }

    const priceService = createChunkedPriceSyncService(getOneCEnv());
    const priceStart = await priceService.start("manual");
    if (!priceStart.started || !priceStart.state.activeSyncId) {
      result.prices = "locked";
      result.stock = "deferred";
      result.arrivals = "deferred";
      return success("Проверка курса завершена. Синхронизация цен уже выполняется.", result);
    }

    try {
      await launchPriceSync(priceStart.state.activeSyncId);
      result.prices = "queued";
      // The persisted price continuation starts stock only after successful price publication.
      result.stock = "deferred";
      result.arrivals = "deferred";
    } catch (error) {
      const safeError = error instanceof PriceSyncLaunchError
        ? error.safeMessage
        : "Price worker launch failed.";
      await priceService.failLaunch(priceStart.state.activeSyncId, safeError);
      result.prices = "failed";
      await startStock(result);
    }

    return success("Обновление коммерческих данных запущено.", result);
  } catch (error) {
    return failureFromError(error);
  }
}

async function startStock(result: CommercialSyncAllResult): Promise<void> {
  const stockService = createChunkedStockSyncService(getOneCEnv());
  const stockStart = await stockService.start("manual");
  if (!stockStart.started || !stockStart.state.activeSyncId) {
    result.stock = "locked";
    result.arrivals = "locked";
    return;
  }
  try {
    await launchStockSync(stockStart.state.activeSyncId);
    result.stock = "queued";
    result.arrivals = "queued";
  } catch (error) {
    const safeError = error instanceof StockLaunchError
      ? error.safeMessage
      : "Stock worker launch failed.";
    await stockService.failLaunch(stockStart.state.activeSyncId, safeError);
    result.stock = "failed";
    result.arrivals = "failed";
  }
}
