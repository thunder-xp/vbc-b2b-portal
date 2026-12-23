import { describe, expect, it, vi } from "vitest";
import { coalescePublicMiss } from "@/src/lib/performance/coalesce-public-miss";
import { publicCatalogKey } from "../public-catalog-cache";

const a = "property_11111111-1111-4111-8111-111111111111";
const b = "property_22222222-2222-4222-8222-222222222222";

describe("public retail request keys", () => {
  it("uses the service defaults before lookup and canonicalizes equivalent filters", () => {
    const key = publicCatalogKey({ search: " nv   42 ", categorySlug: "Group-2", page: 1, facets: { [b]: ["3"], [a]: [" b", "a", "a"] } }, "products");
    expect(key).toBe(publicCatalogKey({ locale: "ru", categorySlug: "group-2", search: "nv 42", pageSize: 24,
      mode: "popular", period: 30, facets: { [a]: ["a", "b"], [b]: ["3"] } }, "products"));
    expect(publicCatalogKey({}, "products")).toBe(publicCatalogKey({ facets: {}, period: 60 }, "products"));
    expect(publicCatalogKey({ page: 2, mode: "price_asc" }, "facets")).toBe(publicCatalogKey({}, "facets"));
  });

  it("propagates explicit price order through search without switching to a collection", () => {
    const search = { search: "IP", categorySlug: "ipc", facets: { [a]: ["256 GB"] } };
    const defaultKey = publicCatalogKey(search, "products");
    expect(publicCatalogKey({ ...search, mode: "popular" }, "products")).toBe(defaultKey);
    for (const mode of ["price_asc", "price_desc"]) {
      expect(JSON.parse(publicCatalogKey({ ...search, mode }, "products"))).toMatchObject({ ...search, search: "ip", mode });
    }
  });

  it.each(["products", "facets"] as const)("shares ASCII search case only, preserving filter values for %s", (kind) => {
    const key = (search: string, value: string) => publicCatalogKey({ mode: "hot", search, facets: { [a]: [value] } }, kind);
    expect(key("IPC-HDW 4MP", "White")).toBe(key("ipc-hdw 4mp", "White"));
    expect(key("IPC-HDW 4MP", "White")).not.toBe(key("ipc-hdw 4mp", "white"));
    expect(key("IPC-4", "White")).not.toBe(key("IPC-5", "White"));
  });

  it("keeps all meaningful dimensions and checks bounds before lookup", () => {
    for (const mode of ["new", "popular", "hot"]) {
      expect(publicCatalogKey({ mode, period: 30 }, "products")).not.toBe(publicCatalogKey({ mode, period: 365 }, "products"));
    }
    const keys = [{}, { page: 2 }, { pageSize: 10 }, { availability: "in_stock" }, { categorySlug: "test" },
      { search: "one" }, { mode: "price_desc" }, { locale: "ro" }, { facets: { [a]: ["red"] } }];
    expect(new Set(keys.map((v) => publicCatalogKey(v, "products"))).size).toBe(keys.length);
    expect(() => publicCatalogKey({ facets: { invalid: ["x"] } }, "facets")).toThrow();
    expect(() => publicCatalogKey({ search: "s".repeat(101) }, "products")).toThrow();
  });
});

describe("bounded anonymous miss sharing", () => {
  it("shares only concurrent identical inputs and releases failures", async () => {
    const load = vi.fn(async (id: string, lang: string) => id + lang);
    const read = coalescePublicMiss(load);
    const first = read("1", "ro");
    expect(read("1", "ro")).toBe(first);
    expect(await read("1", "ru")).toBe("1ru");
    await first;
    expect(await read("1", "ro")).toBe("1ro");
    expect(load).toHaveBeenCalledTimes(3);
    load.mockRejectedValueOnce(new Error("offline"));
    await expect(read("1", "ru")).rejects.toThrow("offline");
    expect(await read("1", "ru")).toBe("1ru");
  });

  it("keeps active operations past 100 ms and rejects overflow without starting work", async () => {
    vi.useFakeTimers();
    try {
      const finish: Array<() => void> = [];
      const read = coalescePublicMiss((key: string) => new Promise<string>((resolve) => finish.push(() => resolve(key))));
      const active = Array.from({ length: 64 }, (_, i) => read(String(i)));
      await vi.advanceTimersByTimeAsync(101);
      expect(read("0")).toBe(active[0]);
      await expect(read("extra")).rejects.toMatchObject({ reason: "overload" });
      expect(finish).toHaveLength(64);
      finish.forEach(f => f());
      await Promise.all(active);
      const next = read("extra");
      await vi.advanceTimersByTimeAsync(0);
      finish[64]();
      await expect(next).resolves.toBe("extra");
    } finally { vi.useRealTimers(); }
  });
});
