import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ offers: vi.fn(), opportunities: vi.fn(), context: vi.fn(), locale: vi.fn(), pathname: "/cabinet/offers" }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => mocks.pathname, useSearchParams: () => new URLSearchParams() }));
vi.mock("@/src/modules/partner-locale/server", () => ({ getPartnerLocale: mocks.locale }));
vi.mock("@/src/modules/commercial-campaigns/actions/partner-offer-feed.actions", () => ({ listPartnerOfferFeedAction: mocks.offers }));
vi.mock("@/src/modules/commercial-campaigns/components/OfferFeedEvidence", () => ({ OfferFeedEvidence: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/src/modules/commercial-opportunities/actions", () => ({ listCommercialOpportunitiesAction: mocks.opportunities }));
vi.mock("@/src/modules/commercial-opportunities/components", () => ({ OpportunityCard: ({ opportunity }: { opportunity: { id: string } }) => <article data-opportunity-id={opportunity.id}>Opportunity</article> }));
vi.mock("@/src/modules/partner-cabinet/actions", () => ({ getPartnerWorkspaceContextAction: mocks.context }));
vi.mock("@/src/modules/behavior-analytics/components", () => ({ BehaviorViewEvent: () => null }));
import { PartnerPageBreadcrumbs } from "@/src/modules/partner-cabinet/components/PartnerPageBreadcrumbs";
import type { PartnerLocale } from "@/src/modules/partner-locale";
import OffersPage from "../offers/page";
import OpportunitiesPage from "../opportunities/page";

describe("compact partner working pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.locale.mockResolvedValue("ru");
    mocks.offers.mockResolvedValue({ success: true, data: { items: [], categories: [], brands: [], totalCount: 0, totalPages: 1 } });
    mocks.opportunities.mockResolvedValue({ success: true, data: { items: [], totalCount: 0, page: 1, totalPages: 1 } });
    mocks.context.mockResolvedValue({ success: false });
  });
  it.each(["ru", "ro"])("keeps the %s offers empty state compact and removes redundant pagination/copy", async (locale) => {
    mocks.locale.mockResolvedValue(locale);
    mocks.pathname = "/cabinet/offers";
    const page = await OffersPage({ searchParams: Promise.resolve({}) });
    const { container } = render(<><PartnerPageBreadcrumbs locale={locale as PartnerLocale} />{page}</>);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(container.querySelector('[data-compact-empty]')).toHaveClass("py-4");
    expect(container.querySelector('[data-compact-empty] p')).toBeNull();
    expect(container.textContent).not.toMatch(/Цены и наличие проверяются|Страница 1|Pagina 1/);
    expect(container.querySelector('header')).toBeNull();
    expect(mocks.offers).toHaveBeenCalledExactlyOnceWith({ filter: "active", page: 1, pageSize: 20, mechanic: "all", search: "", categoryId: undefined, brandId: undefined, sort: "recommended" });
  });
  it("preserves actual multi-page offers navigation and touch targets", async () => {
    mocks.offers.mockResolvedValue({ success: true, data: { items: [], categories: [], brands: [], totalCount: 60, totalPages: 3 } });
    render(await OffersPage({ searchParams: Promise.resolve({ page: "2" }) }));
    expect(screen.getByRole("link", { name: "Назад" })).toHaveClass("min-h-11");
    expect(screen.getByRole("link", { name: "Далее" })).toHaveAttribute("href", "/cabinet/offers?filter=active&mechanic=all&q=&sort=recommended&page=3");
  });
  it.each(["ru", "ro"])("keeps %s Opportunities filters, one title and unchanged request work", async (locale) => {
    mocks.locale.mockResolvedValue(locale);
    mocks.pathname = "/cabinet/opportunities";
    const page = await OpportunitiesPage({ searchParams: Promise.resolve({}) });
    const { container } = render(<><PartnerPageBreadcrumbs locale={locale as PartnerLocale} />{page}</>);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(container.querySelector('header p')).toBeNull();
    expect(container.textContent).not.toMatch(/Объяснимые сигналы|Semnale explicabile/);
    expect(container.querySelectorAll('nav a.min-h-11')).toHaveLength(6);
    expect(mocks.opportunities).toHaveBeenCalledExactlyOnceWith({ filter: "all", page: 1, pageSize: 50 });
    expect(mocks.context).toHaveBeenCalledOnce();
  });

  it("paginates deterministic compact-left and wide-right lane capacities", async () => {
    mocks.opportunities.mockResolvedValue({
      success: true,
      data: {
        items: [
          { id: "compact-1", product: null },
          { id: "wide-1", product: { id: "product-1" } },
          { id: "compact-2", product: null },
          { id: "wide-2", product: { id: "product-2" } },
          { id: "compact-3", product: null },
          { id: "wide-3", product: { id: "product-3" } },
          { id: "compact-4", product: null },
        ],
        totalCount: 7,
        page: 1,
        totalPages: 1,
      },
    });

    const { container } = render(await OpportunitiesPage({ searchParams: Promise.resolve({}) }));
    const lanes = container.querySelectorAll("[data-opportunity-lane]");
    expect(lanes[0]).toHaveAttribute("data-opportunity-lane", "compact");
    expect(lanes[0]?.children).toHaveLength(3);
    expect(lanes[1]).toHaveAttribute("data-opportunity-lane", "wide");
    expect(lanes[1]?.children).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Следующая страница" })).toHaveAttribute("href", "/cabinet/opportunities?page=2");
  });
});
