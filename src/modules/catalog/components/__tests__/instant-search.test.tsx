import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PublicRetailSearchForm } from "../../../public-retail/components/PublicRetailSearchForm";
import { CatalogSearch } from "../CatalogSearch";
import { CartSelector } from "../../../orders/components/CartWorkspaceControls";
import { CartWorkspaceProvider } from "../../../orders/components/CartWorkspaceProvider";
import { RESTRICTED_PRODUCT_CARD_CAPABILITIES } from "../product-card.model";

const { add, measure, refresh, select } = vi.hoisted(() => ({ add: vi.fn(), measure: vi.fn(), refresh: vi.fn(), select: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next/link", () => ({ default: ({ children, href, onClick }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href} onClick={(event) => { event.preventDefault(); onClick?.(event); }}>{children}</a> }));
vi.mock("../ProductThumbnail", () => ({ ProductThumbnail: () => null }));
vi.mock("../../services/search-measurement", () => ({ measureSearch: measure }));
vi.mock("../../../orders/actions/cart.actions", () => ({ addToCartAction: add, selectProjectCartAction: select }));
vi.mock("../../../behavior-analytics/components/BehaviorViewEvent", () => ({ recordBehaviorInteraction: measure }));

const disk = {
  id: "disk", name: "WD40", sku: "160016", slug: "wd40", imageUrl: null, brand: "WD",
  category: { id: "drives", name: "HDD" },
  shortDescription: "Жесткий диск", keyCharacteristics: [{ label: "Объём", value: "4 TB" }],
  commercialView: {
    partnerPrice: { currencyCode: "USD", amount: 70, formattedAmount: "$70.00" },
    retailPrice: { currencyCode: "MDL", amount: 1500, formattedAmount: "1500 MDL" },
    stock: { status: "in_stock", exactAvailableQuantity: 5 },
  },
};
const capabilities = { ...RESTRICTED_PRODUCT_CARD_CAPABILITIES, canAddToOrder: true, showPrice: true, showStock: true, showExactQuantity: true, showPartnerPrice: true, showRetailPrice: true };
const response = (name = disk.name) => ({ ok: true, json: async () => ({ success: true, data: [{ ...disk, name }] }) });
const tick = (ms = 200) => act(() => vi.advanceTimersByTimeAsync(ms));
function type(value: string) {
  const field = screen.getByRole("searchbox");
  fireEvent.change(field, { target: { value } });
  return field;
}

describe("shared catalog suggestions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response()));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("cancels the pending term during composition and queries only the committed value", async () => {
    render(<CatalogSearch />);
    const field = type("IP");
    fireEvent.compositionStart(field);
    type("IP ка");
    await tick(300);
    expect(fetch).not.toHaveBeenCalled();
    type("IP камера");
    fireEvent.compositionEnd(field);
    await tick();
    expect(fetch).toHaveBeenCalledOnce();
    expect(new URL(String(vi.mocked(fetch).mock.calls[0][0]), "https://example.test").searchParams.get("q")).toBe("IP камера");
  });

  it("debounces typing, preserves filters and keeps short manual submissions native", async () => {
    render(<CatalogSearch hiddenFields={[{ name: "search", value: "old" }, { name: "brand", value: "wd" }]} sort="price_desc" />);
    const field = type("4");
    await tick();
    expect(fetch).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(field, { key: "Enter" })).toBe(true);
    expect(screen.getByRole("search")).toHaveAttribute("action", "/cabinet/catalog");
    type("HD");
    await tick(150);
    type("HDD");
    await tick(159);
    expect(fetch).not.toHaveBeenCalled();
    await tick(1);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith("/api/catalog/search?brand=wd&sort=price_desc&q=HDD", expect.objectContaining({ cache: "no-store" }));
    expect(measure).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "HDD" })).toHaveAttribute("href", "/cabinet/catalog?brand=wd&sort=price_desc&search=HDD&category=drives");
    expect(screen.getByRole("link", { name: /WD40/ })).toHaveAttribute("href", "/cabinet/catalog/wd40");
    expect(screen.queryByText("$70.00")).toBeNull();
    expect(screen.queryByText(/В наличии/)).toBeNull();
    expect(screen.queryByRole("button", { name: "В корзину" })).toBeNull();
  });

  it("ignores a late response even if transport does not respect abort, then reopens an identical query", async () => {
    let resolve!: (response: unknown) => void;
    const first = new Promise((done) => { resolve = done; });
    vi.mocked(fetch).mockReturnValueOnce(first as Promise<Response>);
    render(<CatalogSearch />);
    type("WD30");
    await tick();
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
    type("WD40");
    expect(signal?.aborted).toBe(true);
    await tick();
    await act(async () => { resolve(response("WD30")); });
    expect(screen.getByText("WD40")).toBeVisible();
    expect(screen.queryByText("WD30")).toBeNull();
    type("");
    expect(screen.queryByText("WD40")).toBeNull();
    type("WD40");
    await tick();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(screen.getByText("WD40")).toBeVisible();
  });

  it("supports keyboard navigation and closes with Escape without clearing the query", async () => {
    render(<CatalogSearch />);
    const field = type("HDD");
    field.focus();
    await tick();
    fireEvent.keyDown(field, { key: "ArrowDown" });
    const category = screen.getByRole("link", { name: "HDD" });
    expect(category).toHaveFocus();
    fireEvent.keyDown(category, { key: "ArrowDown" });
    const product = screen.getByRole("link", { name: /WD40/ });
    expect(product).toHaveFocus();
    fireEvent.keyDown(product, { key: "Escape" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("HDD");
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("shows only retail price and stock status when exact numbers and partner price are hidden", async () => {
    render(<CatalogSearch capabilities={{ ...capabilities, showExactQuantity: false, showPartnerPrice: false }} />);
    type("WD40");
    await tick();
    expect(screen.getByText("1500 MDL")).toBeVisible();
    expect(screen.getByText("В наличии")).toBeVisible();
    expect(screen.queryByText("$70.00")).toBeNull();
    expect(screen.queryByText(/5 шт/)).toBeNull();
  });

  it("renders permitted commercial fields and adds one unit through the existing cart action", async () => {
    add.mockResolvedValue({ success: true, data: 1 });
    render(<CatalogSearch capabilities={capabilities} />);
    type("WD40");
    await tick();
    expect(screen.getByText("Жесткий диск")).toBeVisible();
    expect(screen.getByText(/4 TB/)).toBeVisible();
    expect(screen.getByText("$70.00")).toBeVisible();
    expect(screen.getByText("1500 MDL")).toBeVisible();
    expect(screen.getByText("В наличии: 5 шт.")).toHaveClass("whitespace-normal");
    expect(screen.getByText("В наличии: 5 шт.")).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "В корзину" })); });
    expect(add).toHaveBeenCalledExactlyOnceWith("disk", 1, null);
    expect(measure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      eventName: "product_added_to_cart", productId: "disk", sourceSurface: "catalog_search",
    }));
    fireEvent.click(screen.getByRole("link", { name: /WD40/ }));
    expect(measure).toHaveBeenCalledWith("suggestion_selected", { productId: "disk", latencyMs: expect.any(Number) });
    expect(measure).toHaveBeenCalledTimes(2); // one add and one selection
  });

  it("keeps the query, filters and cached suggestions when choosing another destination", async () => {
    const main = { id: "main", name: null, isDefault: true, submitting: false, positionCount: 1, totalUnitCount: 1 };
    const carts = [main, { ...main, id: "yard", name: "Двор", isDefault: false }];
    select.mockResolvedValue({ success: true, data: { activeCartId: "yard", carts } });
    add.mockResolvedValue({ success: true, data: 2 });
    render(<CartWorkspaceProvider initial={{ activeCartId: "main", carts }}>
      <CartSelector />
      <CatalogSearch capabilities={capabilities} hiddenFields={[{ name: "brand", value: "wd" }]} sort="price_desc" />
    </CartWorkspaceProvider>);
    const field = type("WD40");
    await tick();
    await act(async () => { fireEvent.change(screen.getByLabelText("Активная корзина"), { target: { value: "yard" } }); });
    expect(field).toHaveValue("WD40");
    const form = new FormData(screen.getByRole("search") as HTMLFormElement);
    expect(form.get("brand")).toBe("wd");
    expect(form.get("sort")).toBe("price_desc");
    expect(screen.getByText("Активная корзина · Двор")).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "В корзину · Двор" })); });
    expect(add).toHaveBeenCalledExactlyOnceWith("disk", 1, "yard");
    expect(fetch).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("keeps global workspace submission and routes full product search to catalog", async () => {
    render(<CatalogSearch workspace={{ label: "Поиск", placeholder: "Поиск" }} />);
    type("HDD");
    await tick();
    expect(screen.getByRole("search")).toHaveAttribute("action", "/cabinet/search");
    expect(screen.getByRole("searchbox")).toHaveAttribute("name", "q");
    expect(screen.getByRole("link", { name: "Все результаты в каталоге" })).toHaveAttribute("href", "/cabinet/catalog?search=HDD");
  });

  it("isolates public suggestions, preserves RO and never renders partner controls or pricing", async () => {
    render(<PublicRetailSearchForm locale="ro" />);
    type("disc dur");
    await tick();
    expect(fetch).toHaveBeenCalledWith("/api/public-retail/search?lang=ro&view=all&q=disc+dur", expect.anything());
    expect(screen.getByRole("heading", { name: "Categorii" })).toBeVisible();
    expect(screen.getByRole("link", { name: /WD40/ })).toHaveAttribute("href", "/products/wd40?lang=ro");
    expect(screen.queryByText("$70.00")).toBeNull();
    expect(screen.queryByText(/5 шт/)).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
