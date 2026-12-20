import { expect, it, vi } from "vitest";
import { withAccessReads } from "../../../access-control/services/access-read-scope";
import { searchCatalogSuggestionsAction } from "../search-suggestions.action";

const reads = vi.hoisted(() => ({
  auth: vi.fn(async () => "caller"),
  memberships: vi.fn(),
  profile: vi.fn(),
  company: vi.fn(),
  visibility: vi.fn(),
  page: vi.fn(),
}));

vi.mock("../../../access-control/actions/service-factory", async () => {
  const { DefaultUserProfileService } = await import("../../../access-control/services/implementations/user-profile.service.impl");
  const { DefaultCompanyAccessService } = await import("../../../access-control/services/implementations/company-access.service.impl");
  const profile = new DefaultUserProfileService({ findById: reads.profile } as never);
  const access = new DefaultCompanyAccessService(
    { findByUserId: reads.memberships } as never, { findById: reads.company } as never, profile,
  );
  return { getAuthenticatedUserId: reads.auth, createUserProfileService: () => profile, createCompanyAccessService: () => access };
});
vi.mock("../../../pricing-inventory/actions/service-factory", () => ({
  createPricingInventoryService: () => ({ getCommercialVisibilityForCompany: reads.visibility }),
}));
vi.mock("../../repositories/supabase", () => ({
  SupabaseCatalogRepository: class { listPartnerPage = reads.page; },
}));

it("overlaps identity reads, authorizes before a single page and checks revocation on the next request", async () => {
  const memberships = Promise.withResolvers<{ companyId: string; status: string }[]>();
  reads.memberships.mockResolvedValue(memberships.promise);
  reads.profile.mockResolvedValue({ id: "caller", status: "active" });
  reads.company.mockResolvedValue({ id: "own", status: "active" });
  reads.page.mockResolvedValue({ items: [], totalCount: 0 });
  const search = () => withAccessReads(() => searchCatalogSuggestionsAction({ query: "QA001", filters: { companyId: "other" } }));
  const pending = search();
  await vi.waitFor(() => expect(reads.profile).toHaveBeenCalledWith("caller"));
  expect(reads.memberships).toHaveBeenCalledOnce();
  expect(reads.page).not.toHaveBeenCalled();
  memberships.resolve([{ companyId: "own", status: "active" }]);
  expect(await pending).toEqual([]);
  for (const read of Object.values(reads)) expect(read).toHaveBeenCalledOnce();
  expect(reads.page).toHaveBeenCalledWith(expect.objectContaining({ companyId: "own", limit: 6, search: "QA001" }));
  reads.profile.mockResolvedValueOnce({ id: "caller", status: "revoked" });
  expect(await search()).toBeNull();
  expect(reads.profile).toHaveBeenCalledTimes(2);
  expect(reads.page).toHaveBeenCalledOnce();
});
