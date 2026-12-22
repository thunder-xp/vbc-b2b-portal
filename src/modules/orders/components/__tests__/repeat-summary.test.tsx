import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PartnerLocaleProvider } from "../../../partner-locale";
import { PartnerCartLink } from "../../../partner-cabinet/components/PartnerCartLink";
import { CartWorkspaceProvider } from "../CartWorkspaceProvider";
import { RepeatSummary } from "../RepeatSummary";

const actions = vi.hoisted(() => ({
  repeatBatchAction: vi.fn(), getCartWorkspaceAction: vi.fn(),
  push: vi.fn(), refresh: vi.fn(), finishBatch: vi.fn(),
}));
const items = [{ id: "p", name: "Model", sku: "SKU1", quantity: 4 }];
let selected = items;
vi.mock("../../actions/cart.actions", () => actions);
vi.mock("../../actions/repeat-batch.action", () => actions);
vi.mock("../../actions/repeat-preview.action", () => ({ inspectRepeatSelection: async () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => actions }));
vi.mock("../../../catalog/components/LiveCommerceSelectionProvider", () => ({
  useLiveCommerceSelection: () => ({
    scope: "scope", items: selected, beginBatch: () => true, finishBatch: actions.finishBatch,
  }),
}));

const workspace = (positionCount: number, totalUnitCount: number) => {
  const cart = { id: "a", name: "Project", positionCount, totalUnitCount, submitting: false, isDefault: false };
  return { activeCartId: cart.id, carts: [cart, { ...cart, id: "b", name: "Other" }] };
};
const review = (before: number) => ({
  state: "review", intent: { key: "key", proof: "proof" },
  rows: [{ id: "p", sku: "SKU1", price: 10, before, added: 4, after: before + 4 }],
});
function setup() {
  render(<PartnerLocaleProvider locale="ru"><CartWorkspaceProvider initial={workspace(0, 0)}>
    <PartnerCartLink cartLabel="Корзина" positionsLabel="шт." initialCount={0} />
    <RepeatSummary prices={new Map([["p", 10]])} show canReview onDenied={vi.fn()} />
  </CartWorkspaceProvider></PartnerLocaleProvider>);
  fireEvent.click(screen.getByText("Проверить подбор"));
}
beforeEach(() => {
  selected = items;
  vi.resetAllMocks();
  actions.repeatBatchAction.mockResolvedValueOnce(review(0));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => vi.unstubAllGlobals());

it("hides stale counts until reconciliation and keeps positions, units and reviewed line distinct", async () => {
  let complete!: () => void;
  actions.getCartWorkspaceAction.mockReturnValue(new Promise(resolve => {
    complete = () => resolve({ success: true, data: workspace(2, 7) });
  }));
  actions.repeatBatchAction.mockResolvedValueOnce({ state: "changed" }).mockResolvedValueOnce(review(1));
  setup();
  fireEvent.click(await screen.findByText("Добавить в корзину"));
  await waitFor(() => expect(actions.getCartWorkspaceAction).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent(/^Project$/);
  expect(screen.getByRole("link", { name: "Корзина" })).toBeVisible();
  await act(async () => complete());
  expect(await screen.findByText("Подтвердить и добавить")).toBeEnabled();
  expect(screen.getByRole("option", { selected: true })).toHaveTextContent(/Project · 2/);
  expect(screen.getByRole("link", { name: "Корзина: 7 шт." })).toBeVisible();
  expect(screen.getByText(/сейчас 1.*ещё 4, станет 5/).parentElement).toHaveAttribute("role", "alert");
  expect(actions.push).not.toHaveBeenCalled();
});

it("retains the confirmed state through selection clearing and delayed navigation", async () => {
  actions.finishBatch.mockImplementation(() => { selected = []; });
  actions.repeatBatchAction.mockResolvedValueOnce({ state: "applied" });
  actions.getCartWorkspaceAction.mockResolvedValue({ success: true, data: workspace(1, 4) });
  setup();
  const button = await screen.findByText("Добавить в корзину");
  fireEvent.click(button);
  fireEvent.click(button);
  expect(await screen.findByText("Добавлено. Открываем корзину…")).toBeVisible();
  expect(screen.getByRole("link", { name: "Открыть корзину" })).toHaveAttribute("href", "/cabinet/cart");
  expect(actions.push).toHaveBeenCalledExactlyOnceWith("/cabinet/cart");
  expect(actions.repeatBatchAction).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("К добавлению")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});
