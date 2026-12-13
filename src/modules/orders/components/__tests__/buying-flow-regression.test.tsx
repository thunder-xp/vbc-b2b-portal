import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CatalogQuantityCartAction } from "../../../catalog/components/CatalogQuantityCartAction";
import { addToCartAction } from "../../actions/cart.actions";
import { recordBehaviorInteraction } from "../../../behavior-analytics/components/BehaviorViewEvent";
import { OrderSubmitForm } from "../OrderSubmitForm";

vi.mock("../../actions/cart.actions", () => ({ addToCartAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../../actions/order.actions", () => ({ submitCartOrderAction: vi.fn() }));
vi.mock("../../../behavior-analytics/components/BehaviorViewEvent", () => ({ recordBehaviorInteraction: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
});

const productId = "11111111-1111-4111-8111-111111111111";

describe("partner buying-flow interaction boundaries", () => {
  it("uses labelled touch-sized quantity and cart controls", () => {
    render(<CatalogQuantityCartAction productId={productId} />);
    expect(screen.getByRole("spinbutton", { name: "Количество товара" })).toHaveClass("h-11");
    expect(screen.getByRole("button", { name: "В корзину" })).toHaveClass("h-11");
  });

  it("validates direct quantity entry without silently replacing it", () => {
    render(<CatalogQuantityCartAction productId={productId} />);
    const quantity = screen.getByRole("spinbutton", { name: "Количество товара" });
    fireEvent.change(quantity, { target: { value: "0" } });
    expect(quantity).toHaveValue(0);
    expect(quantity).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Введите целое количество от 1 до 9999.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "В корзину" })).toBeDisabled();
  });

  it("adds the chosen quantity on the server and records only confirmed writes", async () => {
    const added = vi.fn();
    window.addEventListener("novotech:live-selection-add", added);
    vi.mocked(addToCartAction).mockResolvedValueOnce({ success: true, data: 3, message: "OK", errorCode: null });
    render(<CatalogQuantityCartAction productId={productId} />);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "В корзину" }));
    expect(await screen.findByText(/Добавлено в корзину/)).toBeInTheDocument();
    expect(addToCartAction).toHaveBeenCalledWith(productId, 3, null);
    expect(recordBehaviorInteraction).toHaveBeenCalledWith(expect.objectContaining({ eventName: "product_added_to_cart", quantity: 3 }));
    expect(added).not.toHaveBeenCalled();
    window.removeEventListener("novotech:live-selection-add", added);
  });

  it("presents a named review form and a single dominant submit action", () => {
    render(<OrderSubmitForm submissionKey="55555555-5555-4555-8555-555555555555" />);
    expect(screen.getByRole("form", { name: "Проверка заказа" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Отправить заказ" })).toHaveLength(1);
  });
});
