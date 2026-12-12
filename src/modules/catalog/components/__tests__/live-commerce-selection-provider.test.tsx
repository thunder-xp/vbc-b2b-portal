import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  refresh: vi.fn(),
  push: vi.fn(),
  createKit: vi.fn(),
}));

vi.mock("../../../orders/actions/cart.actions", () => ({ addSelectionToCartAction: mocks.addToCart }));
vi.mock("../../actions/live-commerce-selection.action", () => ({ refreshLiveCommerceSelectionAction: mocks.refresh }));
vi.mock("../../../purchasing-lists/actions", () => ({ createLiveCommerceKitAction: mocks.createKit }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("next/link", () => ({ default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("../ProductThumbnail", () => ({ ProductThumbnail: ({ alt }: { alt: string }) => <span aria-label={alt} role="img" /> }));

import { emitLiveCommerceSelectionAdd, LIVE_COMMERCE_SELECTION_STORAGE_KEY, type LiveCommerceSelectionProduct } from "../../services/live-commerce-selection";
import { LiveCommerceSelectionProvider } from "../LiveCommerceSelectionProvider";
import { QuickActionsMenu } from "../../../partner-cabinet/components/QuickActionsMenu";

const product: LiveCommerceSelectionProduct = {
  id: "11111111-1111-4111-8111-111111111111",
  sku: "400540",
  name: "DH-C4K-P",
  slug: "dh-c4k-p",
  imageUrl: null,
  partnerPrice: { amount: 52.9, currencyCode: "USD", formattedAmount: "$52.90", lastUpdatedAt: null },
  stock: { status: "in_stock", label: "Available", exactAvailableQuantity: 487, lastUpdatedAt: null },
};

function Workspace({ withQuickActions = false }: { withQuickActions?: boolean }) {
  return <LiveCommerceSelectionProvider canAddToCart canCreateEstimate canSaveAsKit><button onClick={() => emitLiveCommerceSelectionAdd({ product, quantity: 2 })} type="button">Add camera</button>{withQuickActions ? <QuickActionsMenu actions={[{ key: "cart", href: "/cabinet/cart", label: "Открыть корзину" }]} /> : null}</LiveCommerceSelectionProvider>;
}

describe("LiveCommerceSelectionProvider", () => {
  beforeEach(() => {
    sessionStorage.clear();
    mocks.addToCart.mockReset().mockResolvedValue({ success: true, data: { cartId: "cart-1", added: 1, updated: 0, priceChanged: 0, missingPrice: 0 }, message: "ok" });
    mocks.refresh.mockReset().mockResolvedValue({ success: true, data: [product], message: "ok" });
    mocks.push.mockReset();
    mocks.createKit.mockReset().mockResolvedValue({ success: true, data: { id: "kit-1", saved: 1, skipped: 0 } });
  });

  it("persists, merges, edits, and removes a temporary selection", async () => {
    const user = userEvent.setup();
    render(<Workspace />);
    await user.click(screen.getByRole("button", { name: "Add camera" }));
    await user.click(screen.getByRole("button", { name: "Add camera" }));
    expect(await screen.findByText(/1 товаров/)).toBeInTheDocument();
    expect(screen.getByText(/4 шт/)).toBeInTheDocument();
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(LIVE_COMMERCE_SELECTION_STORAGE_KEY) ?? "[]")[0]).toMatchObject({ id: product.id, quantity: 4 }));

    await user.click(screen.getByRole("button", { name: "Открыть" }));
    const quantity = await screen.findByRole("spinbutton", { name: `Количество: ${product.name}` });
    fireEvent.change(quantity, { target: { value: "7" } });
    expect(quantity).toHaveValue(7);
    await user.click(screen.getByRole("button", { name: `Удалить: ${product.name}` }));
    expect(screen.queryByTestId("live-selection-bar")).not.toBeInTheDocument();
  });

  it("sends one bounded Cart mutation and clears after success", async () => {
    const user = userEvent.setup();
    render(<Workspace />);
    await user.click(screen.getByRole("button", { name: "Add camera" }));
    await user.click(screen.getByRole("button", { name: "Открыть" }));
    await user.click(await screen.findByRole("button", { name: "В корзину" }));
    await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledWith([{ productId: product.id, quantity: 2, snapshotPartnerPrice: 52.9 }], null));
    expect(mocks.push).toHaveBeenCalledWith("/cabinet/cart");
    expect(sessionStorage.getItem(LIVE_COMMERCE_SELECTION_STORAGE_KEY)).toBeNull();
  });

  it("keeps the mobile bar safe-area aware and exposes the standard Estimate route", async () => {
    const user = userEvent.setup();
    render(<Workspace />);
    await user.click(screen.getByRole("button", { name: "Add camera" }));
    expect(screen.getByTestId("live-selection-bar")).toHaveClass("bottom-[max(0.75rem,env(safe-area-inset-bottom))]");
    await user.click(screen.getByRole("button", { name: "Открыть" }));
    expect(await screen.findByRole("link", { name: "Создать КП" })).toHaveAttribute("href", "/cabinet/estimates/new?source=selection");
  });

  it("uses the governed drawer action hierarchy, readable quantity, and destructive clear treatment", async () => {
    const user = userEvent.setup();
    render(<Workspace />);
    await user.click(screen.getByRole("button", { name: "Add camera" }));
    await user.click(screen.getByRole("button", { name: "Открыть" }));

    const panel = await screen.findByTestId("live-selection-panel");
    const quantity = within(panel).getByRole("spinbutton", { name: `Количество: ${product.name}` });
    const close = within(panel).getByRole("button", { name: "Закрыть подборку" });
    const clear = within(panel).getByRole("button", { name: "Очистить подборку" });
    const actions = [...panel.querySelectorAll("footer button, footer a")].map((element) => element.textContent?.trim());

    expect(quantity).toHaveClass("bg-white", "text-zinc-950", "focus:text-zinc-950");
    expect(close).toHaveClass("hover:bg-zinc-100", "focus-visible:ring-2");
    expect(actions.slice(0, 4)).toEqual(["В корзину", "Создать КП", "Сохранить комплект", "Очистить подборку"]);
    expect(within(panel).getByRole("button", { name: "В корзину" })).toHaveClass("bg-emerald-700");
    expect(within(panel).getByRole("link", { name: "Создать КП" })).toHaveClass("border-zinc-300", "bg-white");
    expect(clear).toHaveClass("text-red-700", "hover:bg-red-50");
    expect(clear.querySelector(".lucide-trash-2")).not.toBeNull();
  });

  it("hides the overlay without clearing and reopens it from local Quick Actions state", async () => {
    const user = userEvent.setup();
    render(<Workspace withQuickActions />);
    await user.click(screen.getByRole("button", { name: "Add camera" }));
    await user.click(screen.getByRole("button", { name: "Закрыть подборку" }));
    expect(screen.queryByTestId("live-selection-bar")).not.toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem(LIVE_COMMERCE_SELECTION_STORAGE_KEY) ?? "[]")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Быстрые действия" }));
    const openSelection = screen.getByRole("menuitem", { name: "Открыть подборку" });
    expect(openSelection).toBeEnabled();
    await user.click(openSelection);
    expect(await screen.findByTestId("live-selection-panel")).toBeInTheDocument();
  });

  it("saves the current selection with quantities and asks only for a kit name", async () => {
    const user = userEvent.setup();
    render(<Workspace />);
    await user.click(screen.getByRole("button", { name: "Add camera" }));
    await user.click(screen.getByRole("button", { name: "Открыть" }));
    await user.click(await screen.findByRole("button", { name: "Сохранить комплект" }));
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    await user.type(screen.getByRole("textbox", { name: "Название комплекта" }), "CCTV test kit");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(mocks.createKit).toHaveBeenCalledWith({ name: "CCTV test kit", items: [{ productId: product.id, quantity: 2 }] }));
  });
});
