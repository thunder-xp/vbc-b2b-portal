"use server";

import { revalidatePath } from "next/cache";
import { type ActionResult, failureFromError, invalidInput, success } from "../../access-control/actions/action-result";
import { getAuthenticatedUserId } from "../../access-control/actions/service-factory";
import type { CartDetailDto, CartWorkspaceDto, LiveSelectionCartInput, LiveSelectionCartResult, QuickOrderCartStateDto } from "../services";
import { createCartService } from "./service-factory";

export type CartCommercialRecheckResult = {
  unresolvedPriceLines: number;
  unresolvedStockLines: number;
};

export async function getCartAction(): Promise<ActionResult<CartDetailDto>> {
  try { return success("Cart loaded.", await createCartService().getCart(await getAuthenticatedUserId())); }
  catch (error) { return failureFromError(error); }
}

export async function getCartItemCountAction(): Promise<ActionResult<number>> {
  try { return success("Cart count loaded.", await createCartService().getItemCount(await getAuthenticatedUserId())); }
  catch (error) { return failureFromError(error); }
}

export async function getQuickOrderCartStateAction(): Promise<ActionResult<QuickOrderCartStateDto>> {
  try { return success("Quick order cart state loaded.", await createCartService().getQuickOrderState(await getAuthenticatedUserId())); }
  catch (error) { return failureFromError(error); }
}

export async function recheckCartCommercialDataAction(
  _state: ActionResult<CartCommercialRecheckResult | null>,
): Promise<ActionResult<CartCommercialRecheckResult | null>> {
  void _state;
  try {
    const cart = await createCartService().getCart(await getAuthenticatedUserId());
    const unresolvedPriceLines = cart.lines.filter((line) =>
      cart.commercialMode === "full"
        ? line.partnerUnitPrice === null
        : line.retailUnitPrice === null,
    ).length;
    const unresolvedStockLines = cart.lines.filter(
      (line) => line.availableStock === null,
    ).length;
    revalidatePath("/cabinet/cart");
    const data = { unresolvedPriceLines, unresolvedStockLines };
    return success(
      unresolvedPriceLines || unresolvedStockLines
        ? "Данные перечитаны. Неразрешённые значения уточняются фоновыми синхронизациями; корзина сохранена."
        : "Коммерческие данные корзины актуальны.",
      data,
    );
  } catch (error) {
    return failureFromError(error);
  }
}

export async function getCartCheckoutIntentAction(
  cartId: string,
): Promise<ActionResult<{ cartId: string; intentVersion: number }>> {
  if (!cartId) return invalidInput();
  try {
    return success(
      "Cart intent loaded.",
      await createCartService().getCheckoutIntent(
        await getAuthenticatedUserId(),
        cartId,
      ),
    );
  } catch (error) {
    return failureFromError(error);
  }
}

export async function getCartWorkspaceAction(): Promise<ActionResult<CartWorkspaceDto>> {
  try { return success("Cart workspace loaded.", await createCartService().getWorkspace(await getAuthenticatedUserId())); }
  catch (error) { return failureFromError(error); }
}

async function updateWorkspace(
  apply: (service: ReturnType<typeof createCartService>, userId: string) => Promise<CartWorkspaceDto>,
): Promise<ActionResult<CartWorkspaceDto>> {
  try {
    const workspace = await apply(createCartService(), await getAuthenticatedUserId());
    revalidateCart();
    return success("Cart workspace updated.", workspace);
  } catch (error) { return failureFromError(error); }
}

export async function createProjectCartAction(name: string) {
  return updateWorkspace((service, userId) => service.changeProject(userId, { operation: "create", name }));
}

export async function selectProjectCartAction(cartId: string) {
  return updateWorkspace((service, userId) => service.changeProject(userId, { operation: "select", cartId }));
}

export async function renameProjectCartAction(cartId: string, name: string) {
  return updateWorkspace((service, userId) => service.changeProject(userId, { operation: "rename", cartId, name }));
}

export async function archiveProjectCartAction(cartId: string, confirmNonEmpty: boolean) {
  return updateWorkspace((service, userId) => service.changeProject(userId, { operation: "archive", cartId, confirmNonEmpty }));
}

export async function transferCartItemAction(itemId: string, targetCartId: string, mode: "move" | "copy") {
  return updateWorkspace((service, userId) => service.transferItem(userId, itemId, targetCartId, mode));
}

export async function addToCartAction(productId: string, quantity = 1, cartId: string | null = null): Promise<ActionResult<number>> {
  try {
    const totalUnitCount = await createCartService().addItem(await getAuthenticatedUserId(), productId, quantity, cartId);
    revalidateCart();
    return success("Товар добавлен в корзину.", totalUnitCount);
  } catch (error) { return failureFromError(error); }
}

export async function addSelectionToCartAction(selections: LiveSelectionCartInput[], cartId: string | null = null): Promise<ActionResult<LiveSelectionCartResult>> {
  if (!Array.isArray(selections) || selections.length < 1 || selections.length > 50) return invalidInput("Выберите от 1 до 50 товаров.");
  try {
    const result = await createCartService().addItems(await getAuthenticatedUserId(), selections, cartId);
    revalidateCart();
    return success(result.priceChanged ? "Корзина обновлена по текущим ценам." : "Подборка добавлена в корзину.", result);
  } catch (error) { return failureFromError(error); }
}

export async function updateCartItemAction(
  _state: ActionResult<number>,
  formData: FormData,
): Promise<ActionResult<number>> {
  const itemId = text(formData, "itemId");
  const quantity = Number(text(formData, "quantity"));
  if (!itemId || !Number.isInteger(quantity)) return invalidInput("Укажите корректное количество.");
  try {
    const totalUnitCount = await createCartService().updateQuantity(await getAuthenticatedUserId(), itemId, quantity);
    revalidateCart();
    return success("Количество обновлено.", totalUnitCount);
  } catch (error) { return failureFromError(error); }
}

export async function removeCartItemAction(
  _state: ActionResult<number>,
  formData: FormData,
): Promise<ActionResult<number>> {
  const itemId = text(formData, "itemId");
  if (!itemId) return invalidInput();
  try {
    const totalUnitCount = await createCartService().removeItem(await getAuthenticatedUserId(), itemId);
    revalidateCart();
    return success("Товар удалён из корзины.", totalUnitCount);
  } catch (error) { return failureFromError(error); }
}

function text(formData: FormData, key: string): string { const value = formData.get(key); return typeof value === "string" ? value.trim() : ""; }
function revalidateCart(): void { revalidatePath("/cabinet/cart"); }
