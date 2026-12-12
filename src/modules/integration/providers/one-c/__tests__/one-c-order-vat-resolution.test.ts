import { afterEach, describe, expect, it, vi } from "vitest";

import { IntegrationValidationError } from "../../../errors";
import { OneCProvider } from "../one-c-provider";

const PRODUCTS = "Catalog_Номенклатура";
const RATES = "Catalog_СтавкиНДС";
const PRICES = "Catalog_ВидыЦен";
const ORGANIZATIONS = "Catalog_Организации";
const fields = {
  [PRODUCTS]: ["Ref_Key", "DeletionMark", "ВидСтавкиНДС"],
  [RATES]: ["Ref_Key", "DeletionMark", "Ставка", "НеОблагается", "Расчетная", "ВидСтавкиНДС"],
  [PRICES]: ["Ref_Key", "DeletionMark", "ЦеныАктуальны", "ЦенаВключаетНДС"],
  [ORGANIZATIONS]: ["Ref_Key", "DeletionMark", "НДСВключатьВСтоимость"],
};
type Resource = keyof typeof fields;
type Row = { Ref_Key: string } & Record<string, unknown>;
type Tables = Record<Resource, Row[]>;

const guid = (id: number) => "abcdef12-1234-4567-89ab-" + String(id).padStart(12, "0");
const kinds = ["Общая", "Пониженная", "Пониженная2", "Нулевая", "БезНДС"];
const rates = [20, 10, 8, 0, 0].map((percent, index) => ({
  Ref_Key: guid(100 + index), DeletionMark: false, Ставка: percent, ВидСтавкиНДС: kinds[index],
  Расчетная: false, НеОблагается: kinds[index] === "БезНДС",
}));

function setup(productCount = 1, priceCount = 1) {
  const input = {
    productRefs: Array.from({ length: productCount }, (_, i) => guid(200 + i)),
    priceTypeRefs: Array.from({ length: priceCount }, (_, i) => guid(300 + i)),
    organizationRef: guid(400),
    contractRef: guid(500),
  };
  const tables: Tables = {
    [PRODUCTS]: input.productRefs.map((Ref_Key) => ({ Ref_Key, DeletionMark: false, ВидСтавкиНДС: "Общая" })),
    [RATES]: rates.map((rate) => ({ ...rate })),
    [PRICES]: input.priceTypeRefs.map((Ref_Key) => ({
      Ref_Key, DeletionMark: false, ЦеныАктуальны: true, ЦенаВключаетНДС: true,
    })),
    [ORGANIZATIONS]: [{ Ref_Key: input.organizationRef, DeletionMark: false, НДСВключатьВСтоимость: true }],
  };
  const requests: { resource: Resource; method: string; refs: string[]; select: string[] }[] = [];
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (target, options) => {
    const url = new URL(String(target));
    const resource = decodeURIComponent(url.pathname).split("/").pop() as Resource;
    const filter = url.searchParams.get("$filter") ?? "";
    const refs = Array.from(filter.matchAll(/Ref_Key eq guid'([^']+)'/gi), (match) => match[1].toLowerCase());
    const select = (url.searchParams.get("$select") ?? "").split(",");
    requests.push({ resource, method: options?.method ?? "GET", refs, select });
    if (!tables[resource]) return new Response(null, { status: 404 });
    const value = tables[resource].filter((row) => resource === RATES || refs.includes(row.Ref_Key.toLowerCase()));
    return Response.json({ value });
  }));
  const provider = new OneCProvider({ baseUrl: "https://erp.example/odata", username: "test", password: "test" });
  const resolve = () => provider.orders.resolveSalesOrderVat!(input);
  function expectOnlyCatalogReads() {
    expect(requests.length).toBeGreaterThan(0);
    for (const { method, resource, select } of requests) {
      expect(method).toBe("GET");
      expect(Object.keys(fields)).toContain(resource);
      expect([...select].sort()).toEqual([...fields[resource]].sort());
    }
  }
  return { input, tables, requests, resolve, expectOnlyCatalogReads };
}

afterEach(() => vi.unstubAllGlobals());

describe("1C customer order VAT resolution", () => {
  it("joins products to unique active non-calculated rates by kind, including a taxable zero", async () => {
    const { input, tables, requests, resolve, expectOnlyCatalogReads } = setup(4, 2);
    tables[PRODUCTS].forEach((row, i) => { row.ВидСтавкиНДС = kinds[i]; });
    tables[RATES].reverse();
    tables[RATES].push(
      { ...rates[0], Ref_Key: guid(600), Расчетная: true },
      { ...rates[0], Ref_Key: guid(601), DeletionMark: true },
    );
    const result = await resolve();

    expect(result.vatIncluded).toBe(true);
    expect(result.rates.size).toBe(4);
    input.productRefs.forEach((ref, i) => {
      expect(result.rates.get(ref)).toEqual({ rateRef: rates[i].Ref_Key, ratePercent: rates[i].Ставка });
    });
    expectOnlyCatalogReads();
    expect(requests.map(({ resource }) => resource).sort()).toEqual(Object.keys(fields).sort());
    expect(requests.find(({ resource }) => resource === ORGANIZATIONS)?.refs).toEqual([input.organizationRef]);
    expect(requests.find(({ resource }) => resource === PRICES)?.refs.sort()).toEqual([...input.priceTypeRefs].sort());
  });

  it("batches at most 20 distinct GUIDs per lookup and reads the rate catalog and organization only once", async () => {
    const { input, requests, resolve, expectOnlyCatalogReads } = setup(41, 21);
    input.productRefs.push(input.productRefs[0].toUpperCase());
    input.priceTypeRefs.push(input.priceTypeRefs[0]);
    const result = await resolve();

    expect(result.rates.size).toBe(41);
    expectOnlyCatalogReads();
    expect(requests.filter(({ resource }) => resource === RATES)).toHaveLength(1);
    expect(requests.filter(({ resource }) => resource === ORGANIZATIONS)).toHaveLength(1);
    for (const [catalog, refs] of [[PRODUCTS, input.productRefs], [PRICES, input.priceTypeRefs]] as const) {
      const expected = [...new Set(refs.map((ref) => ref.toLowerCase()))];
      const batches = requests.filter(({ resource }) => resource === catalog);
      expect(batches).toHaveLength(Math.ceil(expected.length / 20));
      expect(batches.every((batch) => batch.refs.length <= 20)).toBe(true);
      expect(batches.flatMap((batch) => batch.refs).sort()).toEqual(expected.sort());
    }
  });

  const invalid: [string, (tables: Tables) => void][] = [
    ["missing product", (t) => { t[PRODUCTS].pop(); }],
    ["duplicate product", (t) => { t[PRODUCTS].push({ ...t[PRODUCTS][0] }); }],
    ["deleted product", (t) => { t[PRODUCTS][0].DeletionMark = true; }],
    ["absent VAT kind", (t) => { delete t[PRODUCTS][0].ВидСтавкиНДС; }],
    ["unmapped VAT kind", (t) => { t[PRODUCTS][0].ВидСтавкиНДС = "Unknown"; }],
    ["unverified exemption instead of a taxable zero", (t) => { t[PRODUCTS][0].ВидСтавкиНДС = "БезНДС"; }],
    ["missing rate", (t) => { t[RATES].shift(); }],
    ["deleted rate only", (t) => { t[RATES][0].DeletionMark = true; }],
    ["calculated rate only", (t) => { t[RATES][0].Расчетная = true; }],
    ["ambiguous active rate", (t) => { t[RATES].push({ ...rates[0], Ref_Key: guid(602) }); }],
    ["missing percent", (t) => { t[RATES][0].Ставка = null; }],
    ["zero on a standard-rate product", (t) => { t[RATES][0].Ставка = 0; }],
    ["nonzero percent for a zero-rate kind", (t) => {
      t[PRODUCTS][0].ВидСтавкиНДС = "Нулевая";
      t[RATES][3].Ставка = 20;
    }],
    ["invalid rate reference", (t) => { t[RATES][0].Ref_Key = "invalid"; }],
    ["exempt flag on a taxable kind", (t) => { t[RATES][0].НеОблагается = true; }],
    ["missing exemption flag", (t) => { delete t[RATES][0].НеОблагается; }],
    ["missing price type", (t) => { t[PRICES].pop(); }],
    ["deleted price type", (t) => { t[PRICES][0].DeletionMark = true; }],
    ["inactive price type", (t) => { t[PRICES][0].ЦеныАктуальны = false; }],
    ["one tax-exclusive price type", (t) => { t[PRICES][1].ЦенаВключаетНДС = false; }],
    ["missing organization", (t) => { t[ORGANIZATIONS].pop(); }],
    ["deleted organization", (t) => { t[ORGANIZATIONS][0].DeletionMark = true; }],
    ["organization with unverified inclusion", (t) => { t[ORGANIZATIONS][0].НДСВключатьВСтоимость = false; }],
  ];
  it.each(invalid)("rejects %s without writing to 1C", async (_, change) => {
    const { tables, resolve, expectOnlyCatalogReads } = setup(2, 2);
    change(tables);
    await expect(resolve()).rejects.toBeInstanceOf(IntegrationValidationError);
    expectOnlyCatalogReads();
  });
});
