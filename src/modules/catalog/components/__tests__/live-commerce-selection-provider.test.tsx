import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addToCart: vi.fn(),
  refresh: vi.fn(),
  restore: vi.fn(),
  push: vi.fn(),
  createKit: vi.fn(),
}));

vi.mock("../../../orders/actions/cart.actions", () => ({ addSelectionToCartAction: mocks.addToCart }));
vi.mock("../../actions/live-commerce-selection.action", () => ({ refreshLiveCommerceSelectionAction: (...args: unknown[]) => mocks.restore.getMockImplementation() ? mocks.restore(...args) : mocks.refresh(...args) }));
vi.mock("../../../purchasing-lists/actions", () => ({ createLiveCommerceKitAction: mocks.createKit }));
vi.mock("next/navigation", () => ({ usePathname: () => "/cabinet/repeat-purchase", useRouter: () => ({ push: mocks.push }) }));
vi.mock("next/link", () => ({
  default: ({ children, prefetch, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) =>
    <a {...props} data-prefetch={prefetch}>{children}</a>,
}));
vi.mock("../ProductThumbnail", () => ({ ProductThumbnail: ({ alt }: { alt: string }) => <span aria-label={alt} role="img" /> }));

import { emitLiveCommerceSelectionAdd, LIVE_COMMERCE_SELECTION_STORAGE_KEY, type LiveCommerceSelectionProduct } from "../../services/live-commerce-selection";
import { LiveCommerceSelectionProvider, useLiveCommerceSelection } from "../LiveCommerceSelectionProvider";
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

const scopedKey = LIVE_COMMERCE_SELECTION_STORAGE_KEY + ":owner";

function Workspace({ withQuickActions = false }: { withQuickActions?: boolean }) {
  return <LiveCommerceSelectionProvider scope="owner" canAddToCart canCreateEstimate canSaveAsKit><button onClick={() => emitLiveCommerceSelectionAdd({ product, quantity: 2 })} type="button">Add camera</button>{withQuickActions ? <QuickActionsMenu actions={[{ key: "cart", href: "/cabinet/cart", label: "Открыть корзину" }]} /> : null}</LiveCommerceSelectionProvider>;
}

const second = { ...product, id: "22222222-2222-4222-8222-222222222222", name: "Camera B", sku: "400541" };

async function openSavedSelection(products = [product]) {
  sessionStorage.setItem(scopedKey, JSON.stringify(products.map((item) => ({ ...item, quantity: 2 }))));
  mocks.restore.mockImplementation(async () => ({ success: true, data: products }));
  render(<Workspace />);
  await screen.findByRole("button", { name: "Открыть" });
  mocks.restore.mockReset();
  fireEvent.click(await screen.findByRole("button", { name: "Открыть" }));
  return within(await screen.findByTestId("live-selection-panel"));
}

describe("LiveCommerceSelectionProvider", () => {
  beforeEach(() => {
    mocks.restore.mockReset();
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
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(scopedKey) ?? "[]")[0]).toMatchObject({ id: product.id, quantity: 4 }));

    await user.click(screen.getByRole("button", { name: "Открыть" }));
    const quantity = await screen.findByRole("spinbutton", { name: `Количество: ${product.name}` });
    fireEvent.change(quantity, { target: { value: "7" } });
    expect(quantity).toHaveValue(7);
    await user.click(screen.getByRole("button", { name: `Удалить: ${product.name}` }));
    expect(screen.queryByTestId("live-selection-bar")).not.toBeInTheDocument();
  });

  it("refreshes prices without overwriting edits or restoring a removed product", async () => {
    const read = Promise.withResolvers<unknown>();
    mocks.refresh.mockReturnValueOnce(read.promise);
    const panel = await openSavedSelection([product, second]);
    expect(panel.getByRole("button", { name: "В корзину" })).toBeDisabled();
    fireEvent.change(panel.getByRole("spinbutton", { name: `Количество: ${product.name}` }), { target: { value: "7" } });
    fireEvent.click(panel.getByRole("button", { name: `Удалить: ${second.name}` }));
    const updated = { ...product, partnerPrice: { ...product.partnerPrice!, amount: 40, formattedAmount: "$40.00" } };
    await act(async () => read.resolve({ success: true, data: [second, updated] }));
    expect(panel.getByRole("spinbutton")).toHaveValue(7);
    expect(panel.queryByText(second.name)).not.toBeInTheDocument();
    fireEvent.click(panel.getByRole("button", { name: "В корзину" }));
    await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledWith([{ productId: product.id, quantity: 7, snapshotPartnerPrice: 40 }], null));
  });

  it("ignores old responses after reopening or clearing the selection", async () => {
    const first = Promise.withResolvers<unknown>();
    const last = Promise.withResolvers<unknown>();
    mocks.refresh.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ success: true, data: [product] }).mockReturnValueOnce(last.promise);
    const panel = await openSavedSelection();
    fireEvent.click(panel.getByRole("button", { name: "Закрыть подборку" }));
    fireEvent.click(screen.getByRole("button", { name: "Открыть" }));
    const next = within(screen.getByTestId("live-selection-panel"));
    await waitFor(() => expect(next.getByRole("button", { name: "В корзину" })).toBeEnabled());
    await act(async () => first.resolve({ success: true, data: [] }));
    expect(next.getByRole("button", { name: "В корзину" })).toBeEnabled();
    fireEvent.click(next.getByRole("button", { name: "Закрыть подборку" }));
    fireEvent.click(screen.getByRole("button", { name: "Открыть" }));
    fireEvent.click(screen.getByRole("button", { name: "Очистить подборку" }));
    await act(async () => last.resolve({ success: true, data: [product] }));
    expect(screen.queryByTestId("live-selection-bar")).toBeNull();
    expect(sessionStorage.getItem(scopedKey)).toBeNull();
  });

  it("keeps an omitted product unpriced and blocks the transfer until removal or refresh", async () => {
    const panel = await openSavedSelection([product, second]);
    await panel.findByRole("button", { name: "Повторить" });
    expect(panel.getByText(second.name)).toBeInTheDocument();
    expect(panel.getByText("Цена недоступна")).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "В корзину" })).toBeDisabled();
    fireEvent.click(panel.getByRole("button", { name: `Удалить: ${second.name}` }));
    expect(panel.getByRole("button", { name: "В корзину" })).toBeEnabled();
    expect(mocks.addToCart).not.toHaveBeenCalled();
  });

  it("retries only the failed read, retaining quantities after a network error", async () => {
    mocks.refresh.mockRejectedValueOnce(new Error("offline"));
    const panel = await openSavedSelection();
    const retry = await panel.findByRole("button", { name: "Повторить" });
    fireEvent.change(panel.getByRole("spinbutton"), { target: { value: "4" } });
    expect(panel.getByRole("button", { name: "В корзину" })).toBeDisabled();
    fireEvent.click(retry);
    await waitFor(() => expect(panel.getByRole("button", { name: "В корзину" })).toBeEnabled());
    expect(panel.getByRole("spinbutton")).toHaveValue(4);
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
    expect(mocks.addToCart).not.toHaveBeenCalled();
  });

  it("keeps one write in flight and only consumes quantities acknowledged by the cart", async () => {
    const write = Promise.withResolvers<unknown>();
    mocks.addToCart.mockReturnValueOnce(write.promise);
    const panel = await openSavedSelection();
    const send = panel.getByRole("button", { name: "В корзину" });
    await waitFor(() => expect(send).toBeEnabled());
    act(() => { send.click(); send.click(); });
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    expect(panel.getByRole("spinbutton")).toBeDisabled();
    expect(panel.getByRole("button", { name: "Очистить подборку" })).toBeDisabled();
    act(() => emitLiveCommerceSelectionAdd({ product, quantity: 3 }));
    await act(async () => write.resolve({ success: true, data: { totalUnitCount: 2 } }));
    expect(JSON.parse(sessionStorage.getItem(scopedKey)!)).toMatchObject([{ id: product.id, quantity: 3 }]);
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  it("keeps the selection without replaying a write when acknowledgement is lost", async () => {
    mocks.addToCart.mockRejectedValueOnce(new Error("offline"));
    const panel = await openSavedSelection();
    const send = panel.getByRole("button", { name: "В корзину" });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await panel.findByText(/Проверьте корзину/);
    expect(panel.getByRole("spinbutton")).toHaveValue(2);
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("sends one bounded Cart mutation and clears after success", async () => {
    const user = userEvent.setup();
    render(<Workspace />);
    await user.click(screen.getByRole("button", { name: "Add camera" }));
    await user.click(screen.getByRole("button", { name: "Открыть" }));
    await user.click(await screen.findByRole("button", { name: "В корзину" }));
    await waitFor(() => expect(mocks.addToCart).toHaveBeenCalledWith([{ productId: product.id, quantity: 2, snapshotPartnerPrice: 52.9 }], null));
    expect(mocks.push).toHaveBeenCalledWith("/cabinet/cart");
    expect(sessionStorage.getItem(scopedKey)).toBeNull();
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
    expect(JSON.parse(sessionStorage.getItem(scopedKey) ?? "[]")).toHaveLength(1);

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

function Probe() {
  const { items, setQuantity } = useLiveCommerceSelection();
  return <button onClick={() => setQuantity(product, 4)}>{items[0]?.quantity ?? "empty"}</button>;
}

it("isolates restore before render, ignores legacy data and pending replies after a tenant switch", async () => {
  sessionStorage.clear();
  mocks.refresh.mockReset();
  sessionStorage.setItem("novotech:live-commerce-selection:v1", JSON.stringify([{ ...product, quantity: 2 }]));
  const show = (scope: string) => <LiveCommerceSelectionProvider key={scope} scope={scope} canAddToCart canCreateEstimate canSaveAsKit><Probe /></LiveCommerceSelectionProvider>;
  const view = render(show("owner"));
  expect(mocks.refresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("empty"));
  fireEvent.click(screen.getByText("4"));
  expect(JSON.parse(sessionStorage.getItem(scopedKey)!)).toEqual([{ id: product.id, quantity: 4, preview: true }]);
  view.rerender(show("employee"));
  expect(screen.getByText("empty")).toBeVisible();
  const read = Promise.withResolvers<unknown>();
  mocks.refresh.mockReturnValueOnce(read.promise);
  view.rerender(show("owner"));
  expect(screen.getByText("empty")).toBeVisible();
  view.rerender(show("employee"));
  await act(async () => read.resolve({ success: true, data: [product] }));
  expect(screen.getByText("empty")).toBeVisible();
  mocks.refresh.mockResolvedValue({ success: true, data: [product] });
  view.rerender(show("owner"));
  await screen.findByText("4");
  fireEvent.click(screen.getByRole("button", { name: "Открыть" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "В корзину" })).toBeDisabled());
});
