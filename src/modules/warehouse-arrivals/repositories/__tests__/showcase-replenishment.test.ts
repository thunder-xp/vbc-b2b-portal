import { expect, it, vi } from "vitest";
import { SupabaseWarehouseArrivalRepository } from "../supabase-warehouse-arrival.repository";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/src/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

it("accepts PostgreSQL product UUIDs in the preview and still rejects malformed identifiers", async () => {
  const repository = new SupabaseWarehouseArrivalRepository();
  const preview = (productId: string) => ({
    items: [{ productId, sourceLineNumber: 1 }], totalCount: 19, limit: 5, offset: 0,
  });
  const page = preview("4964163d-5fcf-c435-78c8-786c9d85ad02");
  rpc.mockResolvedValueOnce({ data: page }).mockResolvedValueOnce({ data: preview("not-an-id") });
  await expect(repository.getCurrentReplenishmentPreview("company")).resolves.toEqual(page);
  await expect(repository.getCurrentReplenishmentPreview("company")).rejects.toThrow();
});
