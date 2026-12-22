import { beforeEach, describe, expect, it, vi } from "vitest";
import { inspectRepeatSelection } from "../../actions/repeat-preview.action";
import { selectionScope } from "../../../partner-cabinet/services/selection-scope";
import { emptyPurchaseCurrent } from "../purchase-current";

const mocks = vi.hoisted(() => ({
  permission: vi.fn(), workspace: vi.fn(), find: vi.fn(), quantities: vi.fn(), products: vi.fn(), write: vi.fn(),
}));
vi.mock("../../../partner-cabinet/actions/workspace-context.action", () => ({ getPartnerWorkspaceContextAction: mocks.workspace }));
vi.mock("../../../access-control/actions/service-factory", () => ({
  createPermissionService: () => ({ ensurePermission: mocks.permission }),
}));
vi.mock("../../../pricing-inventory/actions/service-factory", () => ({ createPricingInventoryService: () => ({}) }));
vi.mock("../../repositories/supabase/purchase-catalog.supabase-repository", () => ({ SupabasePurchaseCatalogRepository: class {} }));
vi.mock("../../repositories/supabase/order.supabase-repository", () => ({
  SupabaseCartRepository: class {
    findActive = mocks.find;
    listStandardQuantities = mocks.quantities;
    addItems = mocks.write;
  },
}));
vi.mock("../purchase-current", async importOriginal => ({
  ...await importOriginal<typeof import("../purchase-current")>(),
  PurchaseCurrentService: class { getForProducts = mocks.products; },
}));

const workspace = { userId: "owner", companyId: "A", accessState: "active", membershipId: "m",
  capabilities: { productCard: { canAddToOrder: true, showPartnerPrice: false, showStock: false } },
} as Parameters<typeof selectionScope>[0];
const scope = selectionScope(workspace)!;
const cart = { id: "project", createdBy: "owner", companyId: "A", status: "active", intentVersion: 2 };
const lines = Array.from({ length: 20 }, (_, i) => ({ id: "00000000-0000-4000-8000-" + String(i).padStart(12, "0"), quantity: 4 }));

describe("repeat selection server boundary", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.workspace.mockResolvedValue({ success: true, data: workspace });
    mocks.find.mockResolvedValue(cart);
    mocks.quantities.mockResolvedValue([{ product_id: lines[0].id, quantity: 1 }]);
    mocks.products.mockResolvedValue(new Map(lines.map(({ id }) => [id, { ...emptyPurchaseCurrent(), productId: id }])));
  });

  it.each([1, 20])("performs bounded reads for %i products, including parallel tabs", async count => {
    const requests = [1, 2].map(() => inspectRepeatSelection(scope, cart.id, lines.slice(0, count), true));
    for (const result of await Promise.all(requests)) {
      expect(result?.review).toHaveLength(count);
      expect(result?.review?.[0]).toMatchObject({ before: 1, added: 4, after: 5, price: null });
    }
    expect(mocks.products).toHaveBeenCalledTimes(2);
    expect(mocks.quantities).toHaveBeenCalledTimes(2);
    expect(mocks.find).toHaveBeenCalledTimes(4);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("fails closed for revocation, forged scope or cart, submitting and stale targets", async () => {
    const read = () => inspectRepeatSelection(scope, cart.id, lines, true);
    expect(await inspectRepeatSelection("other", cart.id, lines, true)).toBeNull();
    expect(await inspectRepeatSelection(scope, "other", lines, true)).toBeNull();
    mocks.permission.mockRejectedValueOnce(new Error("revoked"));
    expect(await read()).toBeNull();
    for (const change of [{ companyId: "B" }, { createdBy: "another" }, { status: "submitting" }]) {
      mocks.find.mockResolvedValueOnce({ ...cart, ...change });
      expect(await read()).toBeNull();
    }
    expect(mocks.products).not.toHaveBeenCalled();
    mocks.find.mockResolvedValueOnce(cart).mockResolvedValueOnce({ ...cart, intentVersion: 3 });
    expect(await read()).toBeNull();
    mocks.products.mockResolvedValueOnce(new Map());
    expect(await read()).toBeNull();
    mocks.quantities.mockRejectedValueOnce(new Error("timeout"));
    expect(await read()).toBeNull();
    expect(mocks.write).not.toHaveBeenCalled();
  });
});
