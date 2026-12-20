import { expect, it, vi } from "vitest";
import { SupabaseCatalogRepository } from "../../repositories/supabase/catalog.supabase-repository";

const urls = vi.hoisted(() => [] as URL[]);
vi.mock("@/src/lib/supabase/server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient("https://example.test", "qa", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url) => {
      urls.push(new URL(String(url)));
      return Response.json([]);
    } },
  });
  return { createClient: () => client };
});

it("keeps the normal dashboard at one request and the largest input below the gateway URL limit", async () => {
  const ids = Array.from({ length: 201 }, (_, n) => "10000000-0000-4000-8000-" + String(n).padStart(12, "0"));
  const repository = new SupabaseCatalogRepository();
  await repository.listReferenceProducts([]);
  expect(urls).toHaveLength(0);
  await repository.listReferenceProducts(ids.slice(0, 100));
  expect(urls).toHaveLength(1);
  urls.length = 0;
  await repository.listReferenceProducts([ids[0], ...ids]);
  expect(urls).toHaveLength(2);
  const loaded = urls.flatMap(({ searchParams }) => searchParams.get("id")!.slice(4, -1).split(","));
  expect(loaded).toEqual(ids.slice(0, 200));
  for (const url of urls) {
    expect(url.href.length).toBeLessThan(6000);
    expect(url.searchParams.get("images.limit")).toBe("1");
    expect(url.searchParams.get("images.order")).toBe("is_primary.desc,sort_order.asc,id.asc");
    for (const key of ["is_active", "is_visible"]) expect(url.searchParams.get(key)).toBe("eq.true");
  }
});
