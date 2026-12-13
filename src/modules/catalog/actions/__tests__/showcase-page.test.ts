import { beforeEach, expect, it, vi } from "vitest";
import { getShowcasePageAction } from "../showcase-page.action";

const mocks = vi.hoisted(() => ({ session: vi.fn(), campaign: vi.fn(), catalog: vi.fn() }));
vi.mock("../../../customer-presentation/session", () => ({ presentationSession: mocks.session }));
vi.mock("../../../commercial-campaigns/actions/partner-offer-feed.actions", () => ({
  listPartnerOfferFeedAction: mocks.campaign,
}));
vi.mock("../list-products.action", () => ({ listCatalogProductsAction: mocks.catalog }));
vi.mock("../../components/ShowcaseCards", () => ({ showcaseCards: vi.fn(() => []) }));
const access = {
  catalog: true,
  mode: null,
  context: {
    accessState: "active",
    companyId: "active",
    userId: "owner",
    capabilities: { navigation: [] },
  },
};
const input = { company: "active", label: "TOP", period: 60, page: 2 } as const;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue(access);
  mocks.catalog.mockResolvedValue({ success: true, data: { products: [{ id: "a" }], hasNextPage: true } });
});
it.each(["TOP", "NEW", "HOT", "REPLENISHMENT"] as const)("requests a bounded page for %s", async (label) => {
  const result = await getShowcasePageAction({ ...input, label });
  expect(mocks.catalog).toHaveBeenCalledWith({
    page: 2,
    pageSize: 12,
    period: 60,
    sort: "default",
    ...(label === "REPLENISHMENT" ? { collection: "replenishment" } : { merchandisingLabel: label }),
  });
  expect(result.next).toEqual({ ...input, label, page: 3 });
});
it("rejects customer mode, stale company, invalid period and hidden offers before reading data", async () => {
  await expect(getShowcasePageAction({ ...input, company: "other" })).rejects.toThrow();
  await expect(getShowcasePageAction({ ...input, label: "SPECIAL_OFFER" })).rejects.toThrow();
  await expect(getShowcasePageAction({ ...input, period: 45 as 60 })).rejects.toThrow();
  mocks.session.mockResolvedValue({ ...access, mode: "RETAIL" });
  await expect(getShowcasePageAction(input)).rejects.toThrow();
  expect(mocks.catalog).not.toHaveBeenCalled();
  expect(mocks.campaign).not.toHaveBeenCalled();
});
