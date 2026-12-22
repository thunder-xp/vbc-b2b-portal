import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import OpportunitiesPage from "../opportunities/page";
import { secondaryCopy } from "@/src/modules/partner-locale";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/src/modules/commercial-opportunities/actions", () => ({ listCommercialOpportunitiesAction: list }));
vi.mock("@/src/modules/partner-cabinet/actions", () => ({
  getPartnerWorkspaceContextAction: async () => ({ success: true, data: {
    companyId: "A", userId: "user", capabilities: { productCard: { canAddToOrder: false } },
  } }),
}));
vi.mock("@/src/modules/partner-locale/server", () => ({ getPartnerLocale: async () => "ro" }));
vi.mock("@/src/modules/behavior-analytics/components", () => ({ BehaviorViewEvent: () => null }));
vi.mock("@/src/modules/commercial-opportunities/components/OpportunityImpressions", () => ({ OpportunityImpressions: () => null }));
vi.mock("@/src/modules/commercial-opportunities/components", () => ({
  OpportunityCard: ({ opportunity, canAddToOrder }: { opportunity: { id: string }; canAddToOrder: boolean }) =>
    <article data-enabled={canAddToOrder}>{opportunity.id}</article>,
}));

it("keeps explicit route filters, both paging lanes and read-only actions, and clears data on denial", async () => {
  const items = Array.from({ length: 7 }, (_, index) => ({ id: "card-" + index, product: index < 3 ? {} : null }));
  list.mockResolvedValue({ success: true, data: { items, totalCount: items.length } });
  const page = (page: string) => OpportunitiesPage({ searchParams: Promise.resolve({ filter: "available", page }) });
  const { container, rerender } = render(await page("1"));
  expect(list).toHaveBeenCalledExactlyOnceWith({ filter: "available", page: 1, pageSize: 50 });
  expect(screen.getAllByRole("article")).toHaveLength(5);
  expect(screen.getByRole("link", { name: "Pagina 2" })).toHaveAttribute("href", "/cabinet/opportunities?filter=available&page=2");
  rerender(await page("2"));
  expect(screen.getAllByRole("article").map((el) => el.textContent).sort()).toEqual(["card-2", "card-6"]);
  expect(container.querySelector('[data-enabled="true"]')).toBeNull();
  list.mockResolvedValue({ success: false, errorCode: "FORBIDDEN" });
  rerender(await page("2"));
  expect(screen.getByRole("heading")).toHaveTextContent(secondaryCopy("ro").opportunitiesUnavailable);
  expect(screen.queryByRole("article")).toBeNull();
});
