import { describe, expect, it, vi } from "vitest";

import type { CompanyAccessService, PermissionService } from "../../../access-control/services";
import { NotFoundError } from "../../../access-control/services";
import type { ProductCommercialViewDto } from "../../../pricing-inventory/services";
import type { PartnerOrderHistoryRepository, PartnerOrderRepository } from "../../repositories";
import type { PurchaseCatalogRow } from "../../repositories/purchase-catalog.repository";
import { DefaultPartnerOrderHistoryService } from "../order-history.service";
import { classifyPurchaseCurrent, PurchaseCurrentService } from "../purchase-current";

const identity = { productExists: true, productActive: true, productVisible: true, validIdentity: true, canViewPartnerPrice: true };
const source = { amount: 25, currencyCode: "USD", formattedAmount: "$25", lastUpdatedAt: new Date().toISOString() };
const checkout = { ...source, amount: 460, currencyCode: "MDL", formattedAmount: "460 MDL" };
const view: ProductCommercialViewDto = {
  productId: "p", partnerPrice: source, partnerCheckoutPriceMdl: checkout, retailPrice: null, isDemoData: false,
  stock: { exactAvailableQuantity: 7 } as ProductCommercialViewDto["stock"],
};
const alternative = { id: "b", sku: "B", name: "Analog", slug: "b" };
const row: PurchaseCatalogRow = {
  line_id: "line", product_id: "p", name: "Current model", sku: "SKU", slug: "model", image_url: "img",
  valid_identity: true, can_repeat: true, can_view_partner_price: true, can_view_retail_price: true,
  can_view_stock: true, can_watch: true, watching: true, analogs: [alternative],
};
const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function fixture(rows = [row], commercial = view) {
  const catalog = { list: vi.fn().mockResolvedValue(rows) };
  const pricing = { getProductCommercialViews: vi.fn().mockResolvedValue([commercial]) };
  const service = new PurchaseCurrentService(catalog, pricing);
  return { service, catalog, pricing };
}

describe("purchase history current catalog projection", () => {
  it("projects the checkout price and never substitutes the historical or source currency", () => {
    expect(classifyPurchaseCurrent({ ...identity, commercial: view })).toEqual({
      price: "460 MDL", stock: 7, canRepeat: true, status: "available",
    });
    for (const commercial of [
      { ...view, partnerCheckoutPriceMdl: null },
      { ...view, partnerCheckoutPriceMdl: source },
      { ...view, partnerPrice: { ...source, lastUpdatedAt: "2020-01-01" } },
    ]) expect(classifyPurchaseCurrent({ ...identity, commercial }).price).toBeNull();
    expect(classifyPurchaseCurrent({ ...identity, commercial: view, canViewPartnerPrice: false }).price).toBeNull();
  });

  it("keeps unknown stock, zero stock and unpublished products distinct", () => {
    expect(classifyPurchaseCurrent({ ...identity, commercial: { ...view, stock: null } }))
      .toMatchObject({ stock: null, status: "requires_review" });
    expect(classifyPurchaseCurrent({ ...identity, commercial: view, productVisible: false }))
      .toMatchObject({ canRepeat: false, stock: null, price: null, status: "inactive" });
    expect(classifyPurchaseCurrent({ ...identity, commercial: view, validIdentity: false }).canRepeat).toBe(false);
  });

  it("batches repeated identities and shows only approved alternatives and eligible watch actions", async () => {
    const { catalog, pricing, service } = fixture([
      row, { ...row, line_id: "other", can_repeat: false, can_watch: false, can_view_partner_price: false, can_view_stock: false, can_view_retail_price: false },
      { ...row, line_id: "hidden", product_id: null, valid_identity: false },
    ], { ...view, stock: { ...view.stock!, exactAvailableQuantity: 0 } });
    const result = await service.getForProducts("u", "c", ["p", "p"], ["line", "other", "hidden"]);
    expect(catalog.list).toHaveBeenCalledExactlyOnceWith("c", ["p"], ["line", "other", "hidden"]);
    expect(pricing.getProductCommercialViews).toHaveBeenCalledExactlyOnceWith("u", ["p"]);
    expect(result.get("line")).toMatchObject({
      status: "temporarily_unavailable", canRepeat: true, canWatch: true, watching: true, analogs: [alternative],
    });
    expect(result.get("other")).toMatchObject({
      price: null, canRepeat: false, canWatch: false, stock: null,
      commercialView: { partnerPrice: null, retailPrice: null, stock: null },
    });
    expect(JSON.stringify(result.get("other"))).not.toContain("460 MDL");
    expect(result.get("hidden")).toMatchObject({ status: "inactive", canRepeat: false, canWatch: false, analogs: [alternative] });
  });

  it("bounds every read even for orders larger than a single RPC batch", async () => {
    const { service, catalog, pricing } = fixture();
    const ids = Array.from({ length: 201 }, (_, i) => String(i));
    await service.getForProducts("u", "c", ids, ids);
    expect(catalog.list.mock.calls.map(([, products]) => products.length)).toEqual([100, 100, 1]);
    expect(pricing.getProductCommercialViews.mock.calls.map(([, products]) => products.length)).toEqual([100, 100, 1]);
  });

  it("keeps historical lines and permitted documents independent of current catalog and rejects cross-company IDs", async () => {
    const { service, catalog } = fixture();
    const aggregate = {
      order: { id: orderId, companyId: "c", partnerVisible: true, currencyCode: "USD", documentTotal: 20 },
      items: [
        { id: "line", productId: "p", productName: "Old model", sku: "OLD", quantity: 2, unitPrice: 10, lineTotal: 20 },
        { id: "legacy", productId: null, productName: "Archived", sku: "ARC", quantity: 1, unitPrice: 0, lineTotal: 0 },
      ],
      productReferences: [{ productId: "p", thumbnail: "img" }], documents: [{ id: "invoice" }],
      events: [], portalSnapshot: null, canViewPartnerPrice: true,
      submissionVat: { line: { amount: 3.33, rate: 20 } },
    };
    const orders = new DefaultPartnerOrderHistoryService(
      { getDetailAggregate: vi.fn().mockResolvedValue(aggregate) } as unknown as PartnerOrderHistoryRepository,
      {} as PartnerOrderRepository,
      { getOwnMemberships: async () => [{ status: "active", companyId: "c" }], getActiveCompanyContext: async () => ({ company: { id: "c" } }) } as unknown as CompanyAccessService,
      { ensurePermission: vi.fn() } as unknown as PermissionService,
      undefined, undefined, undefined, service,
    );
    const detail = await orders.get("u", orderId);
    expect(detail.lines[0]).toMatchObject({
      productName: "Old model", sku: "OLD", currencyCode: "USD", portalVat: expect.stringContaining("20%"),
      current: { model: "Current model", price: "460 MDL", analogs: [] },
    });
    expect(detail.lines[0]?.current?.commercialView).toBeUndefined();
    expect(detail.lines[1]).toMatchObject({ productName: "Archived", current: { status: "inactive" } });
    expect(detail.documents).toEqual([{ id: "invoice" }]);
    aggregate.order.companyId = "different";
    await expect(orders.get("u", orderId)).rejects.toBeInstanceOf(NotFoundError);
    expect(catalog.list).toHaveBeenCalledOnce();
  });
});
