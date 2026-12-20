import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET as partner } from "@/app/api/catalog/search/route";
import { GET as retail } from "@/app/api/public-retail/search/route";

const { list, searchRetailProducts } = vi.hoisted(() => ({ list: vi.fn(), searchRetailProducts: vi.fn() }));
vi.mock("../../actions/list-products.action", () => ({ listCatalogProductsAction: list }));
vi.mock("@/src/modules/public-retail/server", () => ({ getPublicRetailService: () => ({ searchRetailProducts }) }));

const price = { amount: 28, formattedAmount: "$28", currencyCode: "USD", conversionEvidence: { rateId: "private" } };
const product = {
  id: "disk", sku: "160016", name: "Model 4TB", slug: "disk-4tb",
  brand: { id: "brand", name: "WD" }, category: { id: "category", name: "HDD", slug: "drives" },
  imageUrl: null,
  keyCharacteristics: Array.from({ length: 7 }, (_, i) => ({ label: "Size", value: String(i) })),
};
const partnerView = {
  productId: "disk", partnerPrice: price, retailPrice: null, commercialOpportunity: { grossProfit: 12 },
  stock: { status: "in_stock", exactAvailableQuantity: 5, exactReservedQuantity: 2 },
};
function request(params = "q=HDD") {
  return new Request("http://localhost/search?" + params);
}

describe("instant search API", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("uses one scoped read, strips unrelated commercial fields and never accepts identity or permissions", async () => {
    list.mockResolvedValue({ success: true, data: { products: [product], commercialViews: [partnerView] } });
    const response = await partner(request("q=HDD&category=drives&brand=wd&companyId=other&role=admin&pageSize=90&page=12&showPartnerPrice=true"));
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(list).toHaveBeenCalledOnce();
    expect(list.mock.calls[0][0]).toMatchObject({ categoryId: "drives", brandId: "wd", page: 1, pageSize: 6, search: "HDD" });
    for (const key of ["companyId", "role", "showPartnerPrice"]) expect(list.mock.calls[0][0]).not.toHaveProperty(key);
    const { data } = await response.json();
    expect(data[0].commercialView.partnerPrice.formattedAmount).toBe("$28");
    expect(data[0].commercialView.stock.exactAvailableQuantity).toBe(5);
    expect(data[0].keyCharacteristics).toHaveLength(4);
    expect(JSON.stringify(data)).not.toMatch(/commercialOpportunity|grossProfit|conversionEvidence|private/);
  });

  it("bounds six suggestions even when the repository returns oversized internal data", async () => {
    const internal = "X".repeat(12_000);
    const products = Array.from({ length: 10 }, (_, n) => ({ ...product, id: String(n), fullDescription: internal }));
    const commercialViews = products.map(({ id }) => ({ ...partnerView, productId: id, internal }));
    list.mockResolvedValue({ success: true, data: { products, commercialViews } });
    const body = await (await partner(request())).text();
    expect(JSON.parse(body).data).toHaveLength(6);
    expect(new TextEncoder().encode(body).length).toBeLessThan(8_192);
    expect(body).not.toContain(internal);
    expect(list).toHaveBeenCalledOnce();
  });

  it("does not reintroduce partner currency equivalents or inventory when server permission is absent", async () => {
    list.mockResolvedValue({ success: true, data: { products: [product], commercialViews: [
      { productId: "disk", partnerPrice: null, partnerPriceMdl: price, stock: null, retailPrice: price },
    ] } });
    const { data } = await (await partner(request())).json();
    expect(data[0].commercialView).toMatchObject({ partnerPrice: null, partnerPriceMdl: null, stock: null, retailPrice: { amount: 28 } });
  });

  it("fails closed without exposing internal permission errors", async () => {
    list.mockResolvedValue({ success: false, message: "private company details" });
    const response = await partner(request());
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ success: false });
  });

  it("limits both endpoints before data access", async () => {
    for (const q of ["", "1", "x".repeat(101)]) {
      expect((await (await partner(request("q=" + q))).json()).data).toEqual([]);
      expect((await (await retail(request("q=" + q))).json()).data).toEqual([]);
    }
    expect(list).not.toHaveBeenCalled();
    expect(searchRetailProducts).not.toHaveBeenCalled();
  });

  it("keeps public search on the retail service and only returns public identifiers and labels", async () => {
    searchRetailProducts.mockResolvedValue({ items: Array(9).fill({ ...product, ...partnerView, price, availability: "in_stock" }) });
    const { data } = await (await retail(request("q=HDD&lang=ro&pageSize=700&companyId=other"))).json();
    expect(list).not.toHaveBeenCalled();
    expect(searchRetailProducts).toHaveBeenCalledExactlyOnceWith("HDD", expect.objectContaining({ locale: "ro", pageSize: 6 }));
    expect(data).toHaveLength(6);
    expect(data[0]).toEqual({
      id: "disk", name: "Model 4TB", slug: "disk-4tb", sku: "160016", brand: "WD", imageUrl: null,
      category: { id: "drives", name: "HDD" },
    });
  });
});
