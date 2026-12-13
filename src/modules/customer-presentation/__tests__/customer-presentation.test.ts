import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { customerAmount } from "../price";
import { customerProduct } from "../projection";
import { presentationCookie } from "../modes";

const card = { id: "a", sku: "IP", name: "Camera", slug: "camera", imageUrl: null };
const privatePrice = { currencyCode: "USD", amount: 731, formattedAmount: "731 USD" };
const view = {
  productId: "a",
  partnerPrice: privatePrice,
  partnerPriceMdl: privatePrice,
  msrpPriceUsd: privatePrice,
  retailPrice: { currencyCode: "MDL", amount: 893, formattedAmount: "893 MDL" },
  stock: null,
  isDemoData: false,
  commercialSource: "CAMPAIGN" as const,
};
describe("Customer display boundary", () => {
  it.each([
    ["RETAIL", 893],
    ["RETAIL_DISCOUNT_10", 803.7],
    ["RETAIL_DISCOUNT_15", 759.05],
    ["RETAIL_DISCOUNT_20", 714.4],
  ] as const)("uses only retail MDL for %s", (mode, expected) => {
    expect(customerAmount(view.retailPrice, mode)).toBe(expected);
    const safe = customerProduct(card, view, { locale: "ru", prices: true, stock: false, mode });
    expect(safe.price).toBe(expected.toFixed(2).replace(".", ",") + " MDL");
    expect(JSON.stringify(safe)).not.toMatch(/partner|731|USD|evidence|campaign|profit|margin|msrp|markup/i);
  });
  it.each([
    ["RETAIL", "47,00 USD"],
    ["RETAIL_DISCOUNT_10", "42,30 USD"],
    ["RETAIL_DISCOUNT_15", "39,95 USD"],
    ["RETAIL_DISCOUNT_20", "37,60 USD"],
  ] as const)("converts %s after discount, without exposing the rate or private data", (mode, expected) => {
    const access = { locale: "ro", prices: true, stock: false, mode, retailMdlPerUsd: 19 } as const;
    const safe = customerProduct(card, view, access);
    expect(safe.price).toBe(expected);
    expect(JSON.stringify(safe)).not.toMatch(/partner|731|retailMdlPerUsd|msrp|margin/i);
    expect(customerProduct(card, view, { ...access, prices: false }).price).toBeNull();
    expect(customerProduct(card, view, { ...access, retailMdlPerUsd: 0 }).price).toMatch(/ MDL$/);
  });
  it("honors missing prices, currency, rounding, and visibility", () => {
    for (const p of [null, privatePrice, { currencyCode: "MDL", amount: 0 }, { currencyCode: "MDL", amount: NaN }])
      expect(customerAmount(p, "RETAIL")).toBeNull();
    expect(customerAmount({ currencyCode: "MDL", amount: 1.1 }, "RETAIL_DISCOUNT_15")).toBe(0.94);
    expect(
      customerProduct(card, view, { mode: "RETAIL", locale: "ro", prices: false, stock: true }).price,
    ).toBeNull();
    expect(
      customerProduct(
        card,
        { ...view, retailPrice: null },
        { mode: "RETAIL", locale: "ro", prices: true, stock: true },
      ).price,
    ).toBeNull();
  });
  it.each([
    "/cabinet/finance",
    "/cabinet/cart",
    "/cabinet/orders",
    "/cabinet/estimates",
    "/cabinet/notifications",
  ])("protects %s and RSC navigation", (path) => {
    const req = new NextRequest("https://www.nsd.md" + path, {
      headers: { cookie: presentationCookie + "=active", rsc: "1" },
    });
    const res = proxy(req);
    expect(res.headers.get("location")).toBe("https://www.nsd.md/showroom?view=protected");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
  it("closes stale partner tabs and leaves the regular cabinet unchanged", () => {
    const url = "https://www.nsd.md/cabinet";
    expect(proxy(new NextRequest(url)).status).toBe(200);
    expect(
      proxy(
        new NextRequest(url, {
          method: "POST",
          headers: { cookie: presentationCookie + "=active", "Next-Action": "stale" },
        }),
      ).status,
    ).toBe(403);
    expect(
      proxy(
        new NextRequest("https://www.nsd.md/api/catalog/quick-search", {
          headers: { cookie: presentationCookie + "=active" },
        }),
      ).status,
    ).toBe(403);
  });
});
