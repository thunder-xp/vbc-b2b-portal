import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@/src/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
vi.mock("@/src/lib/supabase/admin", () => ({ createAdminClient: () => { throw Error("No privileged reads"); } }));

import { FinanceRepositoryError, SupabaseFinanceRepository } from "../supabase/finance.supabase-repository";

describe("finance read boundaries", () => {
  const repository = new SupabaseFinanceRepository();
  const state = { company_id: "partner", status: "succeeded", last_success_at: "2026-12-13T10:00:00+00:00" };
  const snapshot = {
    source: "1C", complete: true, synchronizedAt: "2026-12-13T10:00:00Z", contracts: [{
      contractRef: "contract", currency: "EUR", signedBalance: 0, status: "active",
      scope: "independent", poolRef: null, limitCurrency: "MDL", limit: 125, used: null, available: null,
    }],
  };
  beforeEach(() => rpc.mockReset());

  it("reads credit and finance through one authenticated company RPC", async () => {
    rpc.mockResolvedValue({ data: {
      balances: [], obligations: [], sync_state: { ...state, credit_snapshot: snapshot },
    } });
    const result = await repository.getOverviewData("partner");
    expect(result.syncState?.creditSnapshot).toEqual(snapshot);
    expect(rpc).toHaveBeenCalledWith("get_partner_finance_overview", { p_company_id: "partner" });
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("does not silently coerce malformed or absent limits into confirmed credit", async () => {
    for (const credit of [undefined, null, { ...snapshot, contracts: [{ ...snapshot.contracts[0], limit: "0" }] }]) {
      rpc.mockResolvedValueOnce({ data: {
        balances: [], obligations: [], sync_state: { ...state, credit_snapshot: credit },
      } });
      const result = await repository.getOverviewData("partner");
      expect(result.syncState?.creditSnapshot).toBeNull();
    }
  });

  it("rejects any cross-company projection", async () => {
    const other = { company_id: "another" };
    for (const mismatch of [{ sync_state: { ...state, ...other } }, { balances: [other] }, { obligations: [other] }]) {
      rpc.mockResolvedValueOnce({ data: { balances: [], obligations: [], sync_state: state, ...mismatch } });
      await expect(repository.getOverviewData("partner")).rejects.toBeInstanceOf(FinanceRepositoryError);
    }
  });
});
