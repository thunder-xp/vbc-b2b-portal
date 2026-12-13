import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PartnerLocaleProvider } from "../../../partner-locale";
import { PartnerCartLink } from "../../../partner-cabinet/components/PartnerCartLink";
import type { CartWorkspaceDto } from "../../services/cart.service";
import { AddToCartButton } from "../AddToCartButton";
import { CartDestination, CartManager, CartSelector, CartTransfer } from "../CartWorkspaceControls";
import { CartWorkspaceProvider } from "../CartWorkspaceProvider";
import { notifyAuthoritativeCartCount } from "../cart-badge-events";

const actions = vi.hoisted(() => ({
  addToCartAction: vi.fn(), getCartWorkspaceAction: vi.fn(), selectProjectCartAction: vi.fn(),
  createProjectCartAction: vi.fn(), renameProjectCartAction: vi.fn(), archiveProjectCartAction: vi.fn(),
  transferCartItemAction: vi.fn(), refresh: vi.fn(),
}));
vi.mock("../../actions/cart.actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: actions.refresh }) }));
vi.mock("../../../behavior-analytics/components/BehaviorViewEvent", () => ({ recordBehaviorInteraction: vi.fn() }));

const main = { id: "main", name: null, isDefault: true, positionCount: 1, totalUnitCount: 3, submitting: false };
const shop = { ...main, id: "shop", name: "Магазин", isDefault: false, totalUnitCount: 5 };
const both = { activeCartId: shop.id, carts: [main, shop] };
const ok = (data: CartWorkspaceDto) => ({ success: true, data });

function renderWorkspace(initial: CartWorkspaceDto = both, locale: "ru" | "ro" = "ru") {
  return render(<PartnerLocaleProvider locale={locale}><CartWorkspaceProvider initial={initial}>
    <CartSelector />
    <PartnerCartLink cartLabel="Корзина" positionsLabel="шт." initialCount={0} />
    <CartManager />
    <CartDestination />
    <AddToCartButton compact fromSearch productId="sku-1" />
    <CartTransfer disabled={false} itemId="line-1" />
  </CartWorkspaceProvider></PartnerLocaleProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/cabinet/catalog?search=camera&sort=price&category=ip");
});

describe("partner project carts", () => {
  it("pins a pending quick add to the visible project, filters stale badge events and switches without navigation", async () => {
    let finish!: () => void;
    actions.addToCartAction.mockReturnValue(new Promise((resolve) => {
      finish = () => resolve({ success: true, data: 6 });
    }));
    actions.selectProjectCartAction.mockResolvedValue(ok({ ...both, activeCartId: main.id }));
    renderWorkspace();
    const selector = screen.getByLabelText("Активная корзина", { selector: "select" });
    fireEvent.click(screen.getByRole("button", { name: "В корзину · Магазин" }));
    expect(actions.addToCartAction).toHaveBeenCalledExactlyOnceWith("sku-1", 1, shop.id);
    expect(selector).toBeDisabled();
    fireEvent.change(selector, { target: { value: main.id } });
    expect(actions.selectProjectCartAction).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(screen.getByRole("button", { name: "В корзину · Магазин" })).toHaveAttribute("data-cart-confirmed", "true");
    expect(screen.getByText("Добавлено в корзину · Магазин")).toHaveClass("sr-only");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Корзина: 6 шт." })).toBeVisible();
    fireEvent.change(selector, { target: { value: main.id } });
    await waitFor(() => expect(selector).toHaveValue(main.id));
    expect(actions.selectProjectCartAction).toHaveBeenCalledExactlyOnceWith(main.id);
    act(() => notifyAuthoritativeCartCount(100, shop.id));
    expect(screen.getByRole("link", { name: "Корзина: 3 шт." })).toBeVisible();
    expect(window.location.search).toBe("?search=camera&sort=price&category=ip");
    expect(actions.refresh).not.toHaveBeenCalled();
    expect(actions.getCartWorkspaceAction).not.toHaveBeenCalled();
  });

  it("materialises an empty default once, then sends its concrete id", async () => {
    actions.addToCartAction.mockResolvedValue({ success: true, data: 1 });
    actions.getCartWorkspaceAction.mockResolvedValue(ok({ activeCartId: main.id, carts: [main] }));
    renderWorkspace({ activeCartId: null, carts: [] });
    const button = screen.getByRole("button", { name: "В корзину" });
    await act(async () => { fireEvent.click(button); });
    await act(async () => { fireEvent.click(button); });
    expect(actions.addToCartAction.mock.calls).toEqual([["sku-1", 1, null], ["sku-1", 1, main.id]]);
    expect(actions.getCartWorkspaceAction).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Архивировать корзину" })).toBeNull();
  });

  it("creates, renames and confirms archival of a non-empty cart, protecting the default", async () => {
    window.history.replaceState({}, "", "/cabinet/cart");
    actions.createProjectCartAction.mockResolvedValue(ok(both));
    actions.renameProjectCartAction.mockResolvedValue(ok({ ...both, carts: [main, { ...shop, name: "Склад" }] }));
    actions.archiveProjectCartAction.mockResolvedValue(ok({ activeCartId: main.id, carts: [main] }));
    renderWorkspace({ activeCartId: main.id, carts: [main] });
    fireEvent.click(screen.getByText("Создать корзину"));
    expect(screen.getByText("Сохранить")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Название объекта"), { target: { value: " Магазин " } });
    fireEvent.click(screen.getByText("Сохранить"));
    const rename = await screen.findByRole("button", { name: "Переименовать корзину" });
    await waitFor(() => expect(rename).toBeEnabled());
    fireEvent.click(rename);
    expect(actions.createProjectCartAction).toHaveBeenCalledExactlyOnceWith("Магазин");
    fireEvent.change(screen.getByLabelText("Название объекта"), { target: { value: "Склад" } });
    fireEvent.click(screen.getByText("Сохранить"));
    const archive = await screen.findByRole("button", { name: "Архивировать корзину" });
    await waitFor(() => expect(archive).toBeEnabled());
    fireEvent.click(archive);
    expect(actions.renameProjectCartAction).toHaveBeenCalledExactlyOnceWith(shop.id, "Склад");
    expect(screen.getByText("Склад · 1 поз.", { selector: "strong" })).toBeVisible();
    expect(actions.archiveProjectCartAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Архивировать"));
    await waitFor(() => expect(screen.queryByLabelText("Выбрать корзину")).toBeNull());
    expect(actions.archiveProjectCartAction).toHaveBeenCalledExactlyOnceWith(shop.id, true);
    expect(screen.queryByText("Архивировать")).toBeNull();
    expect(actions.refresh).not.toHaveBeenCalled();
  });

  it.each([["move", "Mută"], ["copy", "Copiază"]])("sends only the item and destination for %s", async (mode, label) => {
    actions.transferCartItemAction.mockResolvedValue(ok(both));
    renderWorkspace(both, "ro");
    fireEvent.click(screen.getByRole("button", { name: "Copiază sau mută" }));
    expect(screen.getByLabelText("Coș destinație")).toHaveValue(main.id);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: label })); });
    expect(actions.transferCartItemAction).toHaveBeenCalledExactlyOnceWith("line-1", main.id, mode);
    expect(screen.getByText(/în coș · Principal/)).toBeVisible();
  });

  it("keeps the confirmed destination after a denied switch", async () => {
    actions.selectProjectCartAction.mockResolvedValue({ success: false });
    renderWorkspace();
    const selector = screen.getByLabelText("Выбрать корзину");
    await act(async () => { fireEvent.change(selector, { target: { value: main.id } }); });
    expect(selector).toHaveValue(shop.id);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(actions.refresh).not.toHaveBeenCalled();
  });
});
