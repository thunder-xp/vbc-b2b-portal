"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { failureFromError, invalidInput, success, type ActionResult } from "../../access-control/actions/action-result";
import { getAuthenticatedUserId } from "../../access-control/actions/service-factory";
import type { QuickReorderConversionResultDto, QuickReorderPreviewDto } from "../services";
import { createQuickReorderService } from "./service-factory";

const previewSchema = z.object({
  orderId: z.string().uuid(),
  lineIds: z.array(z.string().uuid()).min(1).max(200).optional(),
});

export async function getQuickReorderPreviewAction(orderId: string, lineIds?: string[]): Promise<ActionResult<QuickReorderPreviewDto>> {
  const parsed = previewSchema.safeParse({ orderId, lineIds });
  if (!parsed.success) return invalidInput();
  try {
    const preview = await createQuickReorderService().preview(await getAuthenticatedUserId(), parsed.data.orderId, parsed.data.lineIds);
    return success("Данные для повторной закупки загружены.", preview);
  } catch (error) {
    return failureFromError(error);
  }
}

const confirmationSchema = z.object({
  orderId: z.string().uuid(),
  requestKey: z.string().uuid(),
  expectedCartId: z.string().uuid().nullable(),
  lines: z.array(z.object({
    lineId: z.string().uuid(),
    quantity: z.number().int().min(1).max(9999),
    confirmationToken: z.string().regex(/^[0-9a-f]{64}$/),
  })).min(1).max(200),
});

export async function addHistoricalOrderToCartAction(
  input: z.infer<typeof confirmationSchema>,
): Promise<ActionResult<QuickReorderConversionResultDto>> {
  const parsed = confirmationSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  try {
    const result = await createQuickReorderService().addSelectedToCart(await getAuthenticatedUserId(), parsed.data);
    if (result.cartId) revalidatePath("/cabinet/cart");
    return success("Выбранные товары обработаны.", result);
  } catch (error) {
    return failureFromError(error);
  }
}

export async function addQuickReorderToCartAction(
  _state: ActionResult<QuickReorderConversionResultDto | null>,
  formData: FormData,
): Promise<ActionResult<QuickReorderConversionResultDto | null>> {
  const target = formData.get("expectedCartId");
  if (typeof target !== "string") return invalidInput();
  let lines: z.infer<typeof confirmationSchema>["lines"];
  try {
    lines = JSON.parse(text(formData, "lines"));
  } catch {
    return invalidInput();
  }
  return addHistoricalOrderToCartAction({
    orderId: text(formData, "orderId"),
    requestKey: text(formData, "requestKey"),
    expectedCartId: target === "" ? null : target,
    lines,
  });
}

function text(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}
