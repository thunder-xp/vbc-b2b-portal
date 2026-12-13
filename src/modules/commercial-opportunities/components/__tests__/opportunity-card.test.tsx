import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CommercialOpportunity } from "../../types";
import { PartnerLocaleProvider } from "../../../partner-locale";
import { OpportunityCard } from "../OpportunityCard";
import { opportunityPresentationVariant } from "../../presentation";
import { recordBehaviorInteraction } from "../../../behavior-analytics/components/BehaviorViewEvent";
import { dismissCommercialOpportunityAction } from "../../actions/commercial-opportunity.actions";

const { addToCartActionMock, routerRefresh } = vi.hoisted(() => ({
  addToCartActionMock: vi.fn(),
  routerRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh }) }));
vi.mock("../../actions/commercial-opportunity.actions", () => ({ dismissCommercialOpportunityAction: vi.fn() }));
vi.mock("../../../orders/actions/cart.actions", () => ({ addToCartAction: addToCartActionMock }));
vi.mock("../../../behavior-analytics/components/BehaviorViewEvent", () => ({ recordBehaviorInteraction: vi.fn() }));

const base: CommercialOpportunity = {
  id: "7f243182-f24b-4f0a-a4b0-f8b291564dc9", type: "repeat_purchase_available", priority: 60,
  reasonCode: "repeat_purchase", reasonMetadata: { purchaseCount: 4, lastPurchasedAt: "2026-07-20T00:00:00Z", typicalQuantity: 2, daysSinceLastPurchase: 32, typicalIntervalDays: 30 },
  secondaryReasons: ["relevant_merchandising"], fingerprint: "a".repeat(64), firstDetectedAt: "2026-07-31T00:00:00Z", lastConfirmedAt: "2026-07-31T00:00:00Z", sourceType: "product", sourceId: "product-1",
  product: { id: "product-1", sku: "400123", name: "Camera", slug: "camera", imageUrl: null, categoryName: "Cameras", partnerPrice: { amount: 97.44, currency: "USD" }, retailPrice: { amount: 2399, currency: "MDL" }, availableQuantity: 12, expectedArrivalDate: null, expectedArrivalQuantity: null }, template: null,
};

const related: CommercialOpportunity = {
  ...base,
  type: "related_product",
  priority: 55,
  reasonCode: "related_to_regular_purchase",
  reasonMetadata: {
    sourceProductId: "source-product-1",
    sourceProductSku: "400198",
    sourceProductName: "DH-IPC-HFW2531SP-S-0280B-S2",
    sourcePurchaseCount: 4,
    relationCoOrderCount: 12,
  },
  fingerprint: "b".repeat(64),
  sourceId: "source-product-1",
};

describe("OpportunityCard", () => {
  it("does not infer a regular buying habit from a single purchase", () => {
    render(<OpportunityCard opportunity={{ ...base, reasonMetadata: { purchaseCount: 1 } }} />);
    expect(screen.getByText("Вы покупали этот товар")).toBeInTheDocument();
    expect(screen.queryByText(/регулярно|Обычно/)).toBeNull();
  });

  beforeEach(() => {
    addToCartActionMock.mockReset();
    routerRefresh.mockReset();
    vi.mocked(recordBehaviorInteraction).mockClear();
  });

  it("explains relevance and keeps the canonical primary action", () => {
    render(<OpportunityCard opportunity={base} />);
    expect(screen.getByText("Вы покупаете регулярно")).toBeInTheDocument();
    expect(screen.getByText("Последняя покупка — 32 дня назад. Обычно: 2 шт.")).toBeInTheDocument();
    const primary = screen.getByRole("button", { name: "В корзину" });
    const dismiss = screen.getByRole("button", { name: /Не показывать/ });
    expect(primary).toHaveAttribute("data-action-level", "primary");
    expect(primary).toHaveClass("min-h-11", "bg-emerald-700", "text-sm", "font-semibold");
    expect(dismiss).toHaveAttribute("data-action-level", "icon");
    expect(dismiss).toHaveClass("size-11", "border-zinc-300", "bg-white");
    const tooltip = screen.getAllByRole("tooltip").find((item) => item.textContent === "Не показывать");
    expect(tooltip).toHaveClass("hidden", "group-hover/icon-action-tooltip:block", "group-focus-within/icon-action-tooltip:block");
  });

  it("counts a direct cart add only after server success and uses the selected quantity", async () => {
    const user = userEvent.setup();
    addToCartActionMock.mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({ success: true, data: 4 });
    render(<OpportunityCard opportunity={base} route="/cabinet" />);
    const input = screen.getByRole("spinbutton");
    const add = screen.getByRole("button", { name: "В корзину" });
    await user.clear(input);
    expect(add).toBeDisabled();
    await user.type(input, "4");
    await user.click(add);
    expect(recordBehaviorInteraction).not.toHaveBeenCalled();
    await user.click(add);
    expect(addToCartActionMock).toHaveBeenLastCalledWith("product-1", 4, null);
    expect(recordBehaviorInteraction).toHaveBeenCalledExactlyOnceWith({
      eventName: "opportunity_added_to_cart", productId: "product-1", quantity: 4,
      route: "/cabinet", sourceSurface: "opportunity_card",
    });
  });

  it("keeps an active offer on its server-checked detail route and suppresses a regular-price cart shortcut", () => {
    render(<OpportunityCard locale="ro" opportunity={{ ...base, offer: { id: "campaign", title: "Test", endsAt: "2099-12-10T00:00:00Z" } }} />);
    expect(screen.getByRole("link", { name: /Condițiile ofertei/ })).toHaveAttribute("href", "/cabinet/offers/campaign");
    expect(screen.queryByRole("button", { name: "В корзину" })).not.toBeInTheDocument();
  });

  it("hides and measures a dismissal only after confirmation", async () => {
    const user = userEvent.setup();
    vi.mocked(dismissCommercialOpportunityAction).mockResolvedValue({ success: true, errorCode: null, message: "OK", data: null });
    render(<OpportunityCard opportunity={base} />);
    await user.click(screen.getByRole("button", { name: /Не показывать/ }));
    expect(dismissCommercialOpportunityAction).toHaveBeenCalledWith(base.id);
    expect(recordBehaviorInteraction).toHaveBeenCalledWith(expect.objectContaining({ eventName: "opportunity_dismissed" }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(routerRefresh).toHaveBeenCalledOnce();
  });

  it("links a previous order straight to the repeat preview and an alternative to the governed tab", () => {
    const { rerender } = render(<OpportunityCard opportunity={{
      ...base, product: null, type: "previous_order_repeatable", reasonCode: "previous_order_repeatable", sourceId: "order",
    }} />);
    expect(screen.getByRole("link", { name: /Повторить закупку/ })).toHaveAttribute("href", "/cabinet/orders/order/reorder");
    rerender(<OpportunityCard opportunity={{ ...base, type: "source_product_low_stock_with_available_analog", reasonCode: "available_analog" }} />);
    expect(screen.getByRole("link", { name: "Открыть аналоги" })).toHaveAttribute("href", "/cabinet/catalog/camera?tab=analogs");
  });

  it("renders the product-backed Variant 2 card as three ordered horizontal zones", () => {
    expect(opportunityPresentationVariant(base)).toBe("wide");
    expect(opportunityPresentationVariant({ ...base, product: null, template: { id: "kit-1", name: "Kit" } })).toBe("compact");
    const { container } = render(<OpportunityCard companyId="company-1" opportunity={base} userId="user-1" />);
    const card = container.querySelector('[data-opportunity-card]');
    expect(card).toHaveAttribute("data-opportunity-layout", "horizontal-v2");
    expect(Array.from(card?.querySelectorAll(":scope > [data-opportunity-zone]") ?? []).map((zone) => zone.getAttribute("data-opportunity-zone"))).toEqual(["image", "information", "commercial"]);
    expect(card).toHaveClass("lg:grid-cols-[6.5rem_minmax(0,1fr)_13rem]");
    const actions = container.querySelector("[data-opportunity-actions]");
    expect(actions).not.toBeNull();
    expect(actions).toHaveClass("gap-1.5");
    expect(within(actions as HTMLElement).getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent?.trim())).toEqual([
      "Добавить в избранное",
      "Добавить в смету",
      "В сравнение",
      "Не показывать: Camera",
    ]);
    expect(screen.getByRole("button", { name: "В корзину" })).toBeInTheDocument();
  });

  it("renders only the permitted price serialized by the server", () => {
    const retailOnly = { ...base, product: { ...base.product!, partnerPrice: null } };
    render(<OpportunityCard opportunity={retailOnly} />);
    expect(screen.queryByText("Розничная цена")).not.toBeInTheDocument();
    expect(screen.queryByText("Ваша цена")).not.toBeInTheDocument();
    expect(screen.getByText("Цена уточняется")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "В корзину" })).not.toBeInTheDocument();
  });

  it("uses natural Romanian repeat language and a controlled quantity suggestion", () => {
    render(<PartnerLocaleProvider locale="ro"><OpportunityCard locale="ro" opportunity={base} /></PartnerLocaleProvider>);
    expect(screen.getByText("Cumpărați regulat")).toBeInTheDocument();
    expect(screen.getByText("Ultima achiziție — acum 32 de zile. De obicei: 2 buc.")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Cantitatea produsului" })).toHaveValue(2);
  });

  it("explains a related target factually in Russian and defaults quantity to one", () => {
    render(<OpportunityCard opportunity={related} />);
    expect(screen.getByText("Дополняющий товар")).toBeInTheDocument();
    expect(screen.getByText("Дополнение к DH-IPC-HFW2531SP-S-0280B-S2 · 4 подтверждённых закупок.")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Количество товара" })).toHaveValue(1);
    expect(screen.queryByText("Ваша цена")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Партнёрская цена/)).toHaveClass("text-base", "font-semibold", "tabular-nums", "text-emerald-700");
    expect(screen.queryByText("Розничная цена")).not.toBeInTheDocument();
  });

  it("uses equally factual Romanian related-product wording", () => {
    render(<PartnerLocaleProvider locale="ro"><OpportunityCard locale="ro" opportunity={related} /></PartnerLocaleProvider>);
    expect(screen.getByText("Produs complementar")).toBeInTheDocument();
    expect(screen.getByText("Completează DH-IPC-HFW2531SP-S-0280B-S2 · 4 achiziții confirmate.")).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Cantitatea produsului" })).toHaveValue(1);
  });

  it("sends a related product straight to the cart without refreshing the page", async () => {
    const user = userEvent.setup();
    addToCartActionMock.mockResolvedValueOnce({ success: true, data: 1 });
    render(<OpportunityCard opportunity={related} />);
    await user.click(screen.getByRole("button", { name: "В корзину" }));
    expect(addToCartActionMock).toHaveBeenCalledWith(related.product!.id, 1, null);
    expect(routerRefresh).not.toHaveBeenCalled();
    expect(screen.queryByText("В набор")).not.toBeInTheDocument();
  });

  it("respects purchase permission and confirmed partner pricing", () => {
    const { rerender } = render(<OpportunityCard opportunity={base} canAddToOrder={false} />);
    expect(screen.queryByRole("button", { name: "В корзину" })).not.toBeInTheDocument();
    rerender(<OpportunityCard opportunity={{ ...base, product: { ...base.product!, partnerPrice: null } }} />);
    expect(screen.queryByRole("button", { name: "В корзину" })).not.toBeInTheDocument();
  });

  it("links only a resolved structured source product to its canonical PDP", () => {
    render(<OpportunityCard opportunity={{
      ...related,
      sourceProduct: {
        productId: "source-product-1",
        slug: "dh-ipc-hfw2531sp-s-0280b-s2",
        sku: "400198",
        name: "DH-IPC-HFW2531SP-S-0280B-S2",
        thumbnail: null,
        thumbnailFit: "contain",
        publicationState: "published",
      },
    }} />);
    expect(screen.getByRole("link", { name: "DH-IPC-HFW2531SP-S-0280B-S2" })).toHaveAttribute("href", "/cabinet/catalog/dh-ipc-hfw2531sp-s-0280b-s2");
  });

  it("keeps the existing cart line indicator when adding more units", () => {
    render(<OpportunityCard opportunity={{ ...base, product: { ...base.product!, alreadyInCart: true } }} />);
    expect(screen.getByText("Уже в корзине")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "В корзину" })).toBeInTheDocument();
  });

  it("does not offer an unavailable repeat product as an actionable purchase", () => {
    render(<OpportunityCard opportunity={{ ...base, product: { ...base.product!, availableQuantity: 0 } }} />);
    expect(screen.queryByRole("button", { name: "В корзину" })).not.toBeInTheDocument();
  });

  it.each([1, null])("keeps a priced product eligible for server confirmation when stock is %s", (availableQuantity) => {
    render(<OpportunityCard opportunity={{ ...base, type: "watched_product_back_in_stock", product: { ...base.product!, availableQuantity } }} />);
    expect(screen.getByRole("button", { name: "В корзину" })).toBeEnabled();
  });

  it("shows low stock as factual availability context", () => {
    render(<OpportunityCard opportunity={{ ...base, product: { ...base.product!, availableQuantity: 3 } }} />);
    expect(screen.getByText("Мало: 3 шт.")).toBeInTheDocument();
  });

  it("renders confirmed arrival without relying on color", () => {
    const { container } = render(<OpportunityCard opportunity={{ ...base, type: "relevant_product_arrival_confirmed", reasonCode: "confirmed_arrival", reasonMetadata: { expectedDate: "2026-08-17", expectedQuantity: 140 }, secondaryReasons: ["repeat_purchase", "relevant_merchandising"], product: { ...base.product!, availableQuantity: 0, expectedArrivalDate: "2026-08-17", expectedArrivalQuantity: 140 } }} />);
    expect(screen.getByRole("button", { name: "В корзину" })).toBeEnabled();
    expect(screen.queryByText(/Поступление 140 шт/)).toBeNull();
    expect(container.querySelectorAll("time[datetime='2026-08-17']")).toHaveLength(1);
    expect(container.querySelector('[data-opportunity-status]')).toHaveTextContent("Ожидается поступление");
    expect(container.querySelector('[data-opportunity-identity]')).toHaveTextContent("SKU 400123 · Camera");
    expect(container.querySelector('[data-opportunity-tags]')).toHaveTextContent("Покупали ранее");
    expect(container.querySelector('[data-opportunity-tags]')).toHaveTextContent("Предложение Novotech");
    expect(container.querySelector('[data-opportunity-price]')).toHaveTextContent("97,44 USD");
    expect(container.querySelector('[data-opportunity-availability]')).toHaveTextContent("17 авг. · 140 шт.");
  });

  it("leaves no tag placeholder and safely wraps a long product model", () => {
    const longName = "DH-SDT3E410-8P-MB-A-PV1-VERY-LONG-COMMERCIAL-MODEL";
    const { container } = render(<OpportunityCard opportunity={{ ...base, secondaryReasons: [], product: { ...base.product!, name: longName } }} />);
    expect(container.querySelector('[data-opportunity-tags]')).toBeNull();
    expect(screen.getByRole("link", { name: longName })).toHaveClass("[overflow-wrap:anywhere]");
    expect(container.querySelector('[data-opportunity-identity]')?.textContent?.indexOf("SKU 400123")).toBeLessThan(container.querySelector('[data-opportunity-identity]')?.textContent?.indexOf(longName) ?? -1);
  });

  it("renders template readiness as a separate actionable opportunity", () => {
    render(<OpportunityCard opportunity={{ ...base, product: null, template: { id: "template-1", name: "Monthly CCTV" }, type: "purchase_template_ready", reasonCode: "template_fully_ready", reasonMetadata: { itemCount: 8 }, sourceType: "purchase_template", sourceId: "template-1" }} />);
    expect(screen.getByText("Все 8 позиций комплекта доступны.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Открыть комплекты/ })).toHaveAttribute("href", "/cabinet/purchase-templates/template-1");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it.each(["ru", "ro"] as const)("suppresses only zero expected counts and keeps compact kit geometry in %s", (locale) => {
    const opportunity = { ...base, product: null, template: { id: "template-1", name: "test" }, type: "purchase_template_ready" as const, reasonCode: "template_mostly_ready", reasonMetadata: { itemCount: 14, availableCount: 13, expectedCount: 0 } };
    const { container, rerender } = render(<OpportunityCard locale={locale} opportunity={opportunity} />);
    expect(screen.getByText(locale === "ru" ? "13 из 14 позиций доступны" : "13 din 14 poziții disponibile")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/0 ожидаются|0 așteptate/);
    expect(container.querySelector('[data-opportunity-card]')).toHaveClass("self-start", "p-3");
    expect(container.querySelector('.aspect-\\[4\\/3\\]')).toBeNull();
    rerender(<OpportunityCard locale={locale} opportunity={{ ...opportunity, reasonMetadata: { ...opportunity.reasonMetadata, expectedCount: 1 } }} />);
    expect(screen.getByText(locale === "ru" ? /1 ожидаются/ : /1 așteptate/)).toBeInTheDocument();
  });

  it("renders the canonical medium thumbnail from the product reference", () => {
    render(<OpportunityCard opportunity={{
      ...base,
      product: {
        ...base.product!,
        reference: {
          productId: "product-1",
          slug: "camera",
          sku: "400123",
          name: "Camera",
          thumbnail: "/products/camera.jpg",
          thumbnailFit: "contain",
          publicationState: "published",
        },
      },
    }} />);
    expect(screen.getByRole("img", { name: "Camera, 400123" })).toHaveAttribute("src", expect.stringContaining("camera.jpg"));
    expect(screen.getByRole("img", { name: "Camera, 400123" })).toHaveAttribute("data-product-thumbnail", "md");
  });

  it("uses the controlled placeholder for an unmapped product image", () => {
    render(<OpportunityCard opportunity={base} />);
    expect(screen.getByRole("img", { name: "Camera, 400123" })).toHaveAttribute("src", expect.stringContaining("/product-placeholder.svg"));
  });
});
