"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { type ActionResult, failureFromError, success } from "../../access-control/actions/action-result";
import type { EstimateCartConversionSummary, EstimateCartSelection, EstimateOrderConversionPreviewDto, EstimateRejectionReason, EstimateSentChannel, EstimateWorkflowDto, ProposalTemplate } from "../types";
import { createEstimateLifecycleService, getAuthenticatedUserId } from "./service-factory";
import { EstimateVersionConflictError } from "../repositories";

export async function getEstimateWorkflowAction(estimateId: string): Promise<ActionResult<EstimateWorkflowDto>> {
  try { return success("История версий загружена.", await createEstimateLifecycleService().getWorkflow(await getAuthenticatedUserId(), estimateId)); }
  catch (error) { return failureFromError(error); }
}

export async function createEstimateVersionAction(estimateId: string, expectedRevision: number, requestKey: string, note = "", changeReason = ""): Promise<ActionResult<EstimateVersionReceipt>> {
  try {
    const result = await createEstimateLifecycleService().createVersion(await getAuthenticatedUserId(), estimateId, expectedRevision, requestKey, note, changeReason);
    revalidateEstimate(estimateId);
    return success(`Версия ${result.versionNumber} создана.`, versionReceipt(result));
  } catch (error) {
    if (error instanceof EstimateVersionConflictError) {
      console.info({ event: "estimate_version_conflict", estimateId, expectedRevision, currentRevision: error.currentRevision, automaticRetryCount: 0, deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA ?? null });
      return { success: false, errorCode: "ESTIMATE_VERSION_CONFLICT", message: "Смета изменилась. Загружена актуальная версия — проверьте её и повторите подготовку КП.", data: null };
    }
    return failureFromError(error);
  }
}

export async function markEstimateReadyAction(estimateId: string, expectedRevision: number): Promise<ActionResult<EstimateMutationReceipt>> {
  try {
    const result = await createEstimateLifecycleService().markReady(await getAuthenticatedUserId(), estimateId, expectedRevision);
    revalidateEstimate(estimateId);
    return success("Смета отмечена как готовая.", {
      id: result.id,
      status: result.status,
      revision: result.revision,
    });
  } catch (error) { return failureFromError(error); }
}

export async function transitionEstimateVersionAction(versionId: string, status: "sent" | "accepted" | "rejected", channel?: EstimateSentChannel | null, note = "", rejectionReason?: EstimateRejectionReason | null): Promise<ActionResult<EstimateVersionReceipt>> {
  try {
    const result = await createEstimateLifecycleService().transitionVersion(await getAuthenticatedUserId(), versionId, status, channel, note, rejectionReason);
    revalidateEstimate(result.estimateId);
    return success(status === "sent" ? "Версия отмечена как отправленная." : status === "accepted" ? "Версия отмечена как принятая." : "Версия отмечена как отклонённая.", versionReceipt(result));
  } catch (error) { return failureFromError(error); }
}

export type EstimateVersionReceipt = {
  id: string;
  estimateId: string;
  versionNumber: number;
  status: import("../types").EstimateVersionStatus;
  estimateNumber: string;
  currencyCode: string;
  totalAmount: number;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
};

export type EstimateMutationReceipt = {
  id: string;
  status: import("../types").EstimateStatus;
  revision: number;
};

function versionReceipt(
  version: import("../types").EstimateVersion,
): EstimateVersionReceipt {
  return {
    id: version.id,
    estimateId: version.estimateId,
    versionNumber: version.versionNumber,
    status: version.status,
    estimateNumber: version.estimateNumber,
    currencyCode: version.currencyCode,
    totalAmount: version.totalAmount,
    note: version.note,
    createdAt: version.createdAt,
    createdByName: version.createdByName,
  };
}

export async function createDraftFromEstimateVersionAction(versionId: string): Promise<ActionResult<{ estimateId: string }>> {
  try {
    const result = await createEstimateLifecycleService().createDraftFromVersion(await getAuthenticatedUserId(), versionId);
    revalidateEstimate(result.id);
    return success("Новая редакция создана с актуальными товарными ценами.", { estimateId: result.id });
  } catch (error) { return failureFromError(error); }
}

export async function duplicateEstimateAction(estimateId: string): Promise<ActionResult<{ estimateId: string }>> {
  try {
    const result = await createEstimateLifecycleService().duplicateEstimate(await getAuthenticatedUserId(), estimateId);
    revalidatePath("/cabinet/estimates");
    return success("Копия сметы создана.", { estimateId: result.id });
  } catch (error) { return failureFromError(error); }
}

export async function saveEstimateAsTemplateAction(estimateId: string, name: string, includeServiceLines = false): Promise<ActionResult<ProposalTemplate>> {
  try { return success("Шаблон сохранён.", await createEstimateLifecycleService().saveAsTemplate(await getAuthenticatedUserId(), estimateId, name, includeServiceLines)); }
  catch (error) { return failureFromError(error); }
}

export async function createEstimateFromCartAction(name: string, requestKey: string, cartId: string): Promise<ActionResult<{ estimateId: string }>> {
  try {
    const result = await createEstimateLifecycleService().createEstimateFromCart(await getAuthenticatedUserId(), name, requestKey, z.string().uuid().parse(cartId));
    revalidatePath("/cabinet/estimates");
    return success("Смета создана. Корзина сохранена без изменений.", { estimateId: result.id });
  } catch (error) { return failureFromError(error); }
}

export async function getEstimateOrderConversionPreviewAction(estimateId: string, versionId: string | null, expectedRevision: number): Promise<ActionResult<EstimateOrderConversionPreviewDto>> {
  try {
    return success("Проверка заказа выполнена.", await createEstimateLifecycleService().getOrderConversionPreview(
      await getAuthenticatedUserId(), estimateId, versionId, expectedRevision,
    ));
  } catch (error) { return failureFromError(error); }
}

const cartSelection = z.object({
  cartId: z.string().uuid().nullable(),
  newCartName: z.string().optional(),
  lineIds: z.array(z.string().uuid()).min(1).max(500),
}).strict();

export async function addEstimateEquipmentToCartAction(estimateId: string, versionId: string | null, expectedRevision: number, requestKey: string, selection: EstimateCartSelection): Promise<ActionResult<EstimateCartConversionSummary>> {
  try {
    const result = await createEstimateLifecycleService().addEquipmentToCart(await getAuthenticatedUserId(), estimateId, versionId, expectedRevision, requestKey, cartSelection.parse(selection));
    revalidatePath("/cabinet/cart");
    return success("Оборудование добавлено в корзину по текущим ценам.", result);
  } catch (error) { return failureFromError(error); }
}

function revalidateEstimate(estimateId: string) {
  revalidatePath("/cabinet/estimates");
  revalidatePath(`/cabinet/estimates/${estimateId}`);
}
