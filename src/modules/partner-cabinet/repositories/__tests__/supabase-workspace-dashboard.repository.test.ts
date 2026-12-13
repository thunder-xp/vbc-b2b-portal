import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/src/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock("@/src/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: mocks.rpc }),
}));

import {
  SupabaseWorkspaceDashboardRepository,
  WorkspaceDashboardRepositoryError,
} from "../supabase-workspace-dashboard.repository";

describe("SupabaseWorkspaceDashboardRepository", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses one tenant-bound aggregate RPC", async () => {
    mocks.rpc.mockResolvedValue({ data: validProjection(), error: null });

    await expect(
      new SupabaseWorkspaceDashboardRepository().getDashboard(
        "11111111-1111-4111-8111-111111111111",
      ),
    ).resolves.toMatchObject({ attentionItems: [], reorderProducts: [] });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith(
      "get_partner_workspace_dashboard_v7",
      { p_company_id: "11111111-1111-4111-8111-111111111111" },
    );
  });

  it("rejects malformed aggregate data at the repository boundary", async () => {
    mocks.rpc.mockResolvedValue({
      data: { ...validProjection(), attentionItems: [{ id: "not-a-uuid" }] },
      error: null,
    });

    await expect(
      new SupabaseWorkspaceDashboardRepository().getDashboard(
        "11111111-1111-4111-8111-111111111111",
      ),
    ).rejects.toBeInstanceOf(WorkspaceDashboardRepositoryError);
  });

  it("accepts imported product and category GUIDs but still rejects malformed catalog keys", async () => {
    const product = {
      id: "a6f44ce2-6f55-e22d-4d37-1a37ed887304", categoryId: "4964163d-5fcf-c435-78c8-786c9d85ad02",
      name: "Camera", slug: "camera", sku: "1", categoryName: null, imageUrl: null, labelCodes: [],
    };
    const repository = new SupabaseWorkspaceDashboardRepository();
    const projection = (item: typeof product) => ({ data: { ...validProjection(), reorderProducts: [item] }, error: null });
    mocks.rpc.mockResolvedValueOnce(projection(product))
      .mockResolvedValueOnce(projection({ ...product, id: "invalid" }));
    await expect(repository.getDashboard("company")).resolves.toMatchObject({ reorderProducts: [product] });
    await expect(repository.getDashboard("company")).rejects.toBeInstanceOf(WorkspaceDashboardRepositoryError);
  });

  it("uses one server-only login-generation selection RPC", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        snapshotHit: true,
        previousSourceFingerprint: "orders-v1",
        offerSourceFingerprint: "offers-v1",
        previousProducts: [],
        popularProducts: [],
        newProducts: [],
        hotProducts: [],
        arrivalProducts: [],
        merchandisingProducts: [],
        previousCandidateCount: 0,
        popularCandidateCount: 0,
        newCandidateCount: 0,
        hotCandidateCount: 0,
        arrivalCandidateCount: 0,
        arrivalSourceFingerprint: "arrival-v1",
        offerCandidateCount: 0,
        rotationBucket: 1,
      },
      error: null,
    });

    await expect(new SupabaseWorkspaceDashboardRepository().getProductSelections(
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "2026-08-01T10:00:00Z",
    )).resolves.toMatchObject({ snapshotHit: true });
    expect(mocks.rpc).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("get_or_refresh_partner_dashboard_selections_v7", {
      p_user_id: "11111111-1111-4111-8111-111111111111",
      p_company_id: "22222222-2222-4222-8222-222222222222",
      p_login_generation: "2026-08-01T10:00:00Z",
      p_repeat_period_days: 365,
      p_popular_period_days: 365,
      p_new_period_days: 365,
      p_hot_period_days: 365,
    });
  });
});

function validProjection() {
  return {
    attentionItems: [],
    orderSummary: {
      active: 0,
      confirmed: 0,
      attention: 0,
      portalProcessing: 0,
      recent: [],
    },
    shipmentSummary: {
      overdue: 0,
      today: 0,
      nextThreeDays: 0,
      later: 0,
      items: [],
    },
    continuationItems: [],
    reorderProducts: [],
    merchandisingProducts: [],
    financeSummary: null,
    salesAnalytics: {
      businessDate: "2026-09-08",
      periodStart: "2025-10-01",
      periodEnd: "2026-09-08",
      series: [],
    },
    companySummary: null,
    freshness: { ordersUpdatedAt: null, financeUpdatedAt: null },
  };
}
