import { beforeEach, describe, expect, it, vi } from "vitest";

import { presentPartnerNotification } from "../../partner-locale/notification-copy";
import type { ProductCommercialViewDto } from "../../pricing-inventory/services";
import { getProductWatchDetails } from "../actions/product-watch";
import { SupabaseNotificationRepository } from "../repositories/supabase-notification.repository";
import { projectProductWatch } from "../services/product-watch";
import type { PartnerNotification } from "../types";

const load = vi.hoisted(() => ({ workspace: vi.fn(), products: vi.fn(), rpc: vi.fn() }));
vi.mock("@/src/lib/supabase/server", () => ({ createClient: async () => ({ rpc: load.rpc }) }));
vi.mock("../../partner-cabinet/actions/workspace-context.action", () => ({
  getPartnerWorkspaceContextAction: load.workspace,
}));
vi.mock("../../pricing-inventory/actions/product-commercial-views.action", () => ({
  getProductCommercialViewsAction: load.products,
}));

const rights = {
  showPartnerPrice: true, showRetailPrice: true, showPrice: true,
  showStock: true, showExpectedArrival: true, canAddToOrder: true,
};
const item: PartnerNotification = {
  id: "n1", eventCode: "watched_product_back_in_stock", eventGroup: "products", severity: "success",
  mandatory: false, productId: "p1", productName: "Camera A", title: "Товар снова в наличии",
  message: "Товар снова доступен для заказа.", actionLabel: "Открыть товар", actionUrl: "/cabinet/catalog/camera-a",
  occurredAt: "2026-12-01T10:00:00Z", readAt: null, dismissedAt: null, expiresAt: "2027-01-01", relativeTime: "",
};
const timestamp = "2026-12-13T21:59:00Z";
const now = Date.parse(timestamp);
const view = {
  productId: "p1", isDemoData: false,
  partnerPrice: { formattedAmount: "5 USD", amount: 5, currencyCode: "USD", lastUpdatedAt: timestamp },
  retailPrice: { formattedAmount: "150 MDL", amount: 150, currencyCode: "MDL", lastUpdatedAt: timestamp },
  stock: {
    status: "in_stock", label: "В наличии", lastUpdatedAt: timestamp,
    exactAvailableQuantity: 30, exactPhysicalQuantity: 40, exactReservedQuantity: 10, exactIncomingQuantity: 1,
    hasVariantStock: false, expectedArrival: null,
  },
} satisfies ProductCommercialViewDto;

describe("product watch in the notification inbox", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    load.workspace.mockResolvedValue({
      success: true, data: { accessState: "active", capabilities: { productCard: rights } },
    });
    load.products.mockResolvedValue({ success: true, data: [view] });
  });

  it("accepts 1C catalog GUIDs without relaxing notification IDs or accepting malformed product keys", async () => {
    const repository = new SupabaseNotificationRepository();
    const productId = "a6f44ce2-6f55-e22d-4d37-1a37ed887304";
    const id = "3a84f4fd-d06c-4d0b-a816-ac5fec4e078c";
    const page = (key: string, noticeId = id) => ({
      data: { unreadCount: 1, items: [{ ...item, id: noticeId, productId: key }], nextCursor: null },
    });
    load.rpc.mockResolvedValueOnce(page(productId)).mockResolvedValueOnce(page("bad"))
      .mockResolvedValueOnce(page(productId, "bad"));
    load.products.mockResolvedValueOnce({ success: true, data: [{ ...view, productId }] });
    const result = await repository.list("company", { eventGroup: "products" });
    expect(await getProductWatchDetails(result.items).get(id)).toMatchObject({ productId });
    expect(load.products).toHaveBeenCalledExactlyOnceWith([productId]);
    await expect(repository.list("company", {})).rejects.toThrow("Notification data is unavailable.");
    await expect(repository.list("company", {})).rejects.toThrow("Notification data is unavailable.");
  });

  it("uses one shared batch only for still-visible optional products on this page", async () => {
    const mandatory = { ...item, mandatory: true, id: "required", eventCode: "cart_product_price_changed" };
    const unavailable = { ...item, id: "hidden", actionUrl: null, productId: null };
    expect(getProductWatchDetails([mandatory, unavailable]).size).toBe(0);
    expect(load.products).not.toHaveBeenCalled();
    const rows = getProductWatchDetails([
      mandatory, unavailable, item, { ...item, id: "n2", eventCode: "watched_product_price_changed" },
      { ...item, id: "n3", productId: "p2" },
    ]);
    expect(load.products).toHaveBeenCalledExactlyOnceWith(["p1", "p2"]);
    expect(load.workspace).toHaveBeenCalledOnce();
    expect(await rows.get("n1")).toBe(await rows.get("n2"));
    expect(await rows.get("n3")).toBeUndefined();
  });

  it("keeps the inbox usable when prices fail or workspace access lapses", async () => {
    load.products.mockRejectedValueOnce(new Error("commercial data unavailable"));
    expect(await getProductWatchDetails([item]).get(item.id)).toBeUndefined();
    load.workspace.mockResolvedValueOnce({ success: true, data: { accessState: "suspended" } });
    expect(await getProductWatchDetails([item]).get(item.id)).toBeUndefined();
  });

  it("only exposes current permitted price, stock status and a permitted cart action", () => {
    expect(projectProductWatch(view, rights, now)).toEqual({
      productId: "p1", price: { amount: "5 USD", type: "partnerPrice" }, status: "in_stock",
      expectedDate: null, canAdd: true,
    });
    expect(projectProductWatch(view, { ...rights, showPartnerPrice: false, canAddToOrder: false }, now))
      .toMatchObject({ price: { amount: "150 MDL", type: "retailPrice" }, canAdd: false });
    expect(projectProductWatch(view, { ...rights, showPrice: false, showStock: false }, now))
      .toMatchObject({ price: null, status: null, canAdd: false });
    expect(projectProductWatch(view, rights, now + 48 * 3600_000))
      .toMatchObject({ status: "unknown", price: null, canAdd: false });
    expect(projectProductWatch({ ...view, isDemoData: true }, rights, now)).toBeNull();
  });

  it("does not turn a past or unconfirmed arrival into a promise, including at local midnight", () => {
    const expected = { ...view, stock: { ...view.stock, status: "expected" as const, exactAvailableQuantity: 0,
      expectedArrival: { sourceStatus: "confirmed_supply" as const, expectedDate: "2026-12-13", expectedQuantity: 8 } } };
    expect(projectProductWatch(expected, rights, now))
      .toMatchObject({ status: "expected", expectedDate: "2026-12-13", canAdd: false });
    expect(projectProductWatch(expected, rights, now + 60_000))
      .toMatchObject({ status: "unknown", expectedDate: null, canAdd: false });
    expect(projectProductWatch(expected, { ...rights, showExpectedArrival: false }, now))
      .toMatchObject({ status: "unknown", expectedDate: null });
    expect(projectProductWatch({ ...expected, stock: { ...expected.stock, expectedArrival: null } }, rights, now))
      .toMatchObject({ status: "unknown", expectedDate: null });
  });

  it("identifies the watched product in both languages and keeps the event in the past", () => {
    expect(presentPartnerNotification(item, "ru")).toMatchObject({
      title: "Товар вернулся на склад", message: "Camera A · Вы отслеживаете этот товар",
    });
    expect(presentPartnerNotification(item, "ro")).toMatchObject({
      title: "Produsul a revenit în stoc", message: "Camera A · Produs urmărit",
    });
    expect(presentPartnerNotification({ ...item, productName: null, actionUrl: null }, "ru").message)
      .toContain("недоступен в каталоге");
  });
});
