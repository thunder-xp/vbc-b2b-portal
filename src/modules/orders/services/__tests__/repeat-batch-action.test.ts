import { beforeEach, describe, expect, it, vi } from "vitest";
import { selectionScope } from "../../../partner-cabinet/services/selection-scope";
import { repeatBatchAction } from "../../actions/repeat-batch.action";

const mocks = vi.hoisted(() => ({ session: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
vi.mock("../../../partner-cabinet/actions/workspace-context.action", () => ({
  getPartnerWorkspaceContextAction: mocks.session,
}));
vi.mock("../../repositories/supabase/repeat-batch.supabase-repository", () => ({
  repeatBatchRpc: mocks.rpc,
}));

const workspace = {
  userId: "owner", companyId: "company", membershipId: "member", accessState: "active",
  capabilities: { productCard: { canAddToOrder: true, showPartnerPrice: true, showStock: true } },
} as Parameters<typeof selectionScope>[0];
const scope = selectionScope(workspace)!;
const cart = "815b0244-8e4a-4a3c-9972-b5a3f6c0346a";
const key = "12345678-0000-4000-8000-000000000000";
const proof = "a".repeat(64);
// Product keys can be deterministic imports with a non-RFC version nibble.
const line = { id: "00000000-0000-c435-78c8-000000000001", quantity: 4 };

describe("repeat batch server action", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.session.mockResolvedValue({ success: true, data: workspace });
  });

  it("uses only the current workspace and strips untrusted price and tenant inputs", async () => {
    mocks.rpc.mockResolvedValue({ state: "applied", version: 5 });
    mocks.refresh.mockImplementation(() => { throw new Error("refresh unavailable"); });
    const extra = { ...line, price: 0, companyId: "other", before: 99 };
    const result = await repeatBatchAction(scope, cart, [extra], "commit", { key, proof });
    expect(result).toEqual({ state: "applied", version: 5 });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("company", cart, [line], "commit", { key, proof });
  });

  it("does not grant access through a receipt after membership, company or capabilities change", async () => {
    for (const change of [{ userId: "other" }, { companyId: "other" }, { membershipId: "replaced" },
      { capabilities: { productCard: { canAddToOrder: false } } }]) {
      mocks.session.mockResolvedValueOnce({ success: true, data: { ...workspace, ...change } });
      expect((await repeatBatchAction(scope, cart, [line], "status", { key, proof })).state).toBe("denied");
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("requires a proof and does not retry transport errors", async () => {
    expect((await repeatBatchAction(scope, cart, [line], "commit")).state).toBe("denied");
    expect((await repeatBatchAction(scope, cart, [line, line], "commit", { key, proof })).state).toBe("denied");
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.rpc.mockRejectedValueOnce(new Error("network"));
    expect((await repeatBatchAction(scope, cart, [line], "commit", { key, proof })).state).toBe("unknown");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
