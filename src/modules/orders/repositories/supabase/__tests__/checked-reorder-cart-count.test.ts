import { describe, expect, it, vi } from "vitest";
import { SupabaseCartRepository } from "../order.supabase-repository";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/src/lib/supabase/server", () => ({ createClient: () => ({ rpc }) }));

describe("checked reorder badge", () => {
  it.each([0, 17, "", " ", null, undefined, -1, 0.5])("preserves success and accepts only numeric unit counts (%s)", async (count) => {
    rpc.mockResolvedValueOnce({ data: {
      cart_id: "cart", repeated: true, added_product_ids: ["product"], updated_product_ids: [], total_unit_count: count,
    } });
    const result = await new SupabaseCartRepository().mergeOrderReorderItems({
      orderId: "order", expectedCartId: "cart", requestKey: "request", requestFingerprint: "fingerprint",
      items: [{ lineId: "line", productId: "product", quantity: 2 }], summary: {},
    });
    expect(result).toEqual({
      cartId: "cart", repeated: true, addedProductIds: ["product"], updatedProductIds: [],
      ...(count === 0 || count === 17 ? { totalUnitCount: count } : {}),
    });
  });
});
