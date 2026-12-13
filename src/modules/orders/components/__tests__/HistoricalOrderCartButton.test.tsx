import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), submit: vi.fn() }));
vi.mock("../../actions/reorder.actions", () => ({
  getQuickReorderPreviewAction: mocks.preview, addQuickReorderToCartAction: mocks.submit,
}));
vi.mock("../CartWorkspaceProvider", () => ({
  useCartWorkspace: () => ({
    workspace: { activeCartId: "selected-project" }, busy: false,
    add: (call: (cartId: string) => Promise<boolean>) => call("selected-project"),
  }),
}));
vi.mock("../CartWorkspaceControls", () => ({ CartManager: () => <div>Object A</div> }));
import { HistoricalOrderCartButton, OrderLineSelection } from "../HistoricalOrderCartButton";

const orderId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const lineId = "11111111-1111-4111-8111-111111111111";
const token = "a".repeat(64);

describe("review before adding historical purchases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    mocks.preview.mockResolvedValue({ success: true, data: {
      orderId, orderLabel: "NSUU", commercialMode: "full",
      lines: [{ lineId, sku: "400", productName: "Camera", historicalQuantity: 2, availableStock: 4,
        canSelect: true, selectedByDefault: true, status: "available", confirmationToken: token,
        currentUnitPrice: { formatted: "99 MDL" }, historicalUnitPrice: { formatted: "80 MDL" } }],
    } });
    mocks.submit.mockResolvedValue({ success: true, data: {
      cartId: "selected-project", repeated: false, added: 1, updated: 0, changedPrice: 0, missingPrice: 0,
      attention: 0, unavailable: 0, inactive: 0, skipped: 0, items: [],
    } });
  });

  it("previews the whole order, then pins the target and omits historical commercial values", async () => {
    render(<HistoricalOrderCartButton orderId={orderId} locale="ru" />);
    await userEvent.click(screen.getByRole("button", { name: "Повторить весь заказ" }));
    expect(await screen.findByText("99 MDL")).toBeVisible();
    expect(screen.getByText("80 MDL")).toBeVisible();
    expect(mocks.preview).toHaveBeenCalledWith(orderId, undefined);
    expect(mocks.submit).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "В корзину" });
    await userEvent.dblClick(button);
    await waitFor(() => expect(mocks.submit).toHaveBeenCalledOnce());
    const data = mocks.submit.mock.calls[0][1] as FormData;
    expect(data.get("expectedCartId")).toBe("selected-project");
    expect(JSON.parse(String(data.get("lines")))).toEqual([{ lineId, quantity: 2, confirmationToken: token }]);
    expect(button).toBeDisabled();
  });

  it("previews only the selected historical line and never posts on preview failure", async () => {
    mocks.preview.mockResolvedValueOnce({ success: false });
    render(<OrderLineSelection>
      <HistoricalOrderCartButton orderId={orderId} locale="ru" />
      <HistoricalOrderCartButton orderId={orderId} lineId={lineId} locale="ru" productName="Camera" />
    </OrderLineSelection>);
    await userEvent.click(screen.getByRole("checkbox", { name: /Camera/ }));
    await userEvent.click(screen.getByRole("button", { name: /Повторить выбранные/ }));
    expect(mocks.preview).toHaveBeenCalledWith(orderId, [lineId]);
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("opens an individual purchase from My Products without taking historical terms", async () => {
    render(<HistoricalOrderCartButton orderId={orderId} locale="ro" lineId={lineId} single />);
    await userEvent.click(screen.getByRole("button", { name: "Cumpără din nou" }));
    expect(mocks.preview).toHaveBeenCalledWith(orderId, [lineId]);
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});
