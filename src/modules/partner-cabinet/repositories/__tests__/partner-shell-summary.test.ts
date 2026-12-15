import { describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthenticatedError } from "../../../access-control/services/errors";
import { SupabasePartnerPriceTypeReadModel } from "../supabase-partner-shell.repository";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/src/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));

describe("partner shell compatibility boundary", () => {
  const repository = new SupabasePartnerPriceTypeReadModel();

  it("only falls back on a missing PostgREST function", async () => {
    rpc.mockResolvedValueOnce({ status: 404, error: { code: "PGRST202" } });
    expect(await repository.readSummary("company")).toBeNull();
    expect(rpc).toHaveBeenCalledWith("get_partner_shell_summary_v1", { target_company_id: "company" });
  });

  it.each([
    [401, "PGRST301", UnauthenticatedError],
    [403, "PGRST202", ForbiddenError],
    [400, "42501", ForbiddenError],
  ] as const)("fails closed on %i %s", async (status, code, errorType) => {
    rpc.mockResolvedValueOnce({ status, error: { code } });
    await expect(repository.readSummary("company")).rejects.toBeInstanceOf(errorType);
  });

  it("never treats a timeout or malformed response as a missing function", async () => {
    const error = { code: "57014" };
    rpc.mockResolvedValueOnce({ status: 500, error }).mockResolvedValueOnce({ status: 200, data: {} });
    await expect(repository.readSummary("company")).rejects.toBe(error);
    await expect(repository.readSummary("company")).rejects.toThrow();
  });
});
