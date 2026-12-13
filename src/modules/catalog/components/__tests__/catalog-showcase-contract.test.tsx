import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
vi.mock("../../actions/showcase-page.action", () => ({ getShowcasePageAction: vi.fn() }));
const offerCard = vi.hoisted(() => vi.fn(({ offer, rankPosition }: { offer: {offerId: string}; rankPosition: number }) => <article data-offer-id={offer.offerId} data-rank-position={rankPosition} />));
vi.mock("../../../commercial-campaigns/components/PartnerOfferFeedCard", () => ({ PartnerOfferFeedCard: offerCard }));

vi.mock("../../behavior-analytics/components/BehaviorViewEvent", () => ({
  BehaviorTrackedCatalogLink: ({ ariaLabel, children, href }: { ariaLabel: string; children: React.ReactNode; href: string }) => <a aria-label={ariaLabel} href={href}>{children}</a>,
  BehaviorViewEvent: () => null,
}));
vi.mock("../ProductCard", () => ({
  ProductCard: ({ product }: { product: { name: string } }) => <article>{product.name}</article>,
}));

import {
  CatalogMerchandisingSections,
  curatedPeriodHref,
} from "../CatalogMerchandisingSections";
import { RESTRICTED_PRODUCT_CARD_CAPABILITIES } from "../product-card.model";

describe("partner catalog showcase contract", () => {
  it("renders the recommended offer prefix through exactly the shared commercial feed card", () => {
    offerCard.mockClear();
    render(<CatalogMerchandisingSections capabilities={RESTRICTED_PRODUCT_CARD_CAPABILITIES} commercialViews={{}} companyId={null} userId={null} sections={[{
      labelCode: "SPECIAL_OFFER", title: "Спецпредложения", href: "/cabinet/offers", totalCount: 38, products: [],
      offers: Array.from({ length: 8 }, (_, index) => ({ offerId: `ranked-${index}` } as never)),
    }]} />);
    const cards = screen.getByRole("region", { name: "Спецпредложения" }).querySelectorAll("article");
    expect(Array.from(cards).map(card => card.dataset.offerId)).toEqual(["ranked-0"]);
    for (let index = 1; index <= 5; index++) fireEvent.click(screen.getByRole("button", { name: /Следующая/ }));
    expect(screen.getByRole("article")).toHaveAttribute("data-offer-id", "ranked-5");
    expect(screen.getByRole("article")).toHaveAttribute("data-rank-position", "6");
    expect(screen.getByRole("link", { name: "Показать все: Спецпредложения" })).toHaveAttribute("href", "/cabinet/offers");
  });
  it("never substitutes ordinary products for missing campaigns", () => {
    render(<CatalogMerchandisingSections capabilities={RESTRICTED_PRODUCT_CARD_CAPABILITIES} commercialViews={{}} companyId={null} userId={null} sections={[{
      labelCode: "SPECIAL_OFFER", title: "Спецпредложения", href: "/cabinet/offers", totalCount: 8,
      products: Array.from({ length: 8 }, (_, index) => ({ id: `offer-${index}`, name: `Offer ${index}` } as never)),
    }]} />);
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("renders no empty showcase wrapper when no active products exist", () => {
    const { container } = render(<CatalogMerchandisingSections capabilities={RESTRICTED_PRODUCT_CARD_CAPABILITIES} commercialViews={{}} companyId={null} userId={null} sections={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("preserves independent Popular, New, and Hot period state in each local navigation", () => {
    const states = { popular: 30, new: 60, hot: 90 } as const;
    expect(curatedPeriodHref(states, "popular", 60)).toBe("/cabinet/catalog?period=60&newPeriod=60&hotPeriod=90");
    expect(curatedPeriodHref(states, "new", 90)).toBe("/cabinet/catalog?period=30&newPeriod=90&hotPeriod=90");
    expect(curatedPeriodHref(states, "hot", 30)).toBe("/cabinet/catalog?period=30&newPeriod=60&hotPeriod=30");
  });

  it.each([
    ["ru", "Популярное", "Показать все", "Следующая", "Предыдущая"],
    ["ro", "Populare", "Afișează toate", "Pagina următoare", "Pagina anterioară"],
  ] as const)("only mounts the visible page and preserves the full destination in %s", (locale, title, all, forward, back) => {
    renderShowcase(8, locale);
    expect(screen.getByRole("link", { name: `${all}: ${title}` })).toHaveAttribute("href", "/cabinet/catalog?label=TOP");
    expect(screen.getByRole("button", { name: new RegExp(back) })).toBeDisabled();
    const next = screen.getByRole("button", { name: new RegExp(forward) });
    for (let i = 0; i < 8; i++) {
      expect(screen.getByRole("article")).toHaveTextContent("Camera " + i);
      expect(screen.getByText(`${i+1} / 8`)).toBeVisible();
      if (i < 7) fireEvent.click(next);
    }
    expect(next).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(back) }));
    expect(screen.getByRole("article")).toHaveTextContent("Camera 6");
  });
});

function renderShowcase(totalCount: number, locale: "ru" | "ro") {
  return render(<CatalogMerchandisingSections
    capabilities={RESTRICTED_PRODUCT_CARD_CAPABILITIES}
    commercialViews={{}}
    companyId={null}
    locale={locale}
    sections={[{
      labelCode: "TOP",
      title: locale === "ro" ? "Populare" : "Популярные товары",
      products: Array.from({ length: 8 }, (_, index) => ({ id: `product-${index}`, name: `Camera ${index}` } as never)),
      totalCount,
    }]}
    userId={null}
  />);
}
