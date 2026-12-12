import { beforeEach, describe, expect, it, vi } from "vitest";

import { DomainConflictError } from "../../../access-control/services";
import { addQuickReorderToCartAction, getQuickReorderPreviewAction } from "../reorder.actions";

const mocks = vi.hoisted(() => ({
  getAuthenticatedUserId: vi.fn(),
  preview: vi.fn(),
  addSelectedToCart: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("../../../access-control/actions/service-factory", () => ({ getAuthenticatedUserId: mocks.getAuthenticatedUserId }));
vi.mock("../service-factory", () => ({ createQuickReorderService: () => mocks }));

const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const requestKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const cartId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const lineId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const line = { lineId, quantity: 2, confirmationToken: "a".repeat(64) };
const initial = { success: false, errorCode: "IDLE", message: "", data: null } as const;

function confirmation() {
  const data = new FormData();
  data.set("orderId", orderId);
  data.set("requestKey", requestKey);
  data.set("expectedCartId", cartId);
  data.set("companyId", "foreign");
  data.set("lines", JSON.stringify([{ ...line, productId: "other", partnerUnitPrice: 1, vat: 0 }]));
  return data;
}

describe("order history confirmation actions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getAuthenticatedUserId.mockResolvedValue("actor");
    mocks.addSelectedToCart.mockResolvedValue({ cartId });
  });

  it("scopes lazy preview to the signed-in actor and requested lines", async () => {
    await getQuickReorderPreviewAction(orderId, [lineId]);
    expect(mocks.preview).toHaveBeenCalledExactlyOnceWith("actor", orderId, [lineId]);
    expect(mocks.addSelectedToCart).not.toHaveBeenCalled();
  });

  it.each([cartId, ""])("forwards only the checked selection and expected cart %s", async (target) => {
    const data = confirmation();
    data.set("expectedCartId", target);
    await expect(addQuickReorderToCartAction(initial, data)).resolves.toMatchObject({ success: true });
    expect(mocks.addSelectedToCart).toHaveBeenCalledExactlyOnceWith("actor", {
      orderId, requestKey, expectedCartId: target || null, lines: [line],
    });
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith("/cabinet/cart");
  });

  it.each(["expectedCartId", "requestKey", "lines", "confirmationToken"])("rejects missing %s", async (key) => {
    const data = confirmation();
    if (key === "confirmationToken") data.set("lines", JSON.stringify([{ lineId, quantity: 1 }]));
    else data.delete(key);
    await expect(addQuickReorderToCartAction(initial, data)).resolves.toMatchObject({ errorCode: "INVALID_INPUT" });
    expect(mocks.addSelectedToCart).not.toHaveBeenCalled();
  });

  it("passes through conflicts without broad invalidation", async () => {
    mocks.addSelectedToCart.mockRejectedValue(new DomainConflictError("CART_CONTEXT_CHANGED"));
    await expect(addQuickReorderToCartAction(initial, confirmation())).resolves.toMatchObject({ errorCode: "CART_CONTEXT_CHANGED" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});
