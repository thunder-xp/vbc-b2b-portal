import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ProductActions } from "../ProductActions";

vi.mock("../../../orders/components/CartWorkspaceControls", () => ({
  CartDestination: () => <span data-cart-destination>Активная корзина</span>,
}));
vi.mock("../CatalogQuantityCartAction", () => ({
  CatalogQuantityCartAction: () => <button type="button">В корзину</button>,
}));
vi.mock("../../../purchasing-lists/components/FavoriteProductButton", () => ({
  FavoriteProductButton: ({ compact }: { compact?: boolean }) => <button data-compact={compact} type="button">Избранное</button>,
}));
vi.mock("../ProductSpecificationAction", () => ({
  ProductSpecificationAction: ({ compact }: { compact?: boolean }) => <button data-compact={compact} type="button">В смету</button>,
}));
vi.mock("../ProductComparisonAction", () => ({
  ProductComparisonAction: ({ compact }: { compact?: boolean }) => <button data-compact={compact} type="button">В сравнение</button>,
}));

describe("ProductActions layout", () => {
  it("gives the quantity and CTA their own row without repeating the header cart", () => {
    render(<ProductActions commercialView={{partnerPrice:{amount:100}} as never} canAddToOrder canManagePurchasingLists categoryId="category-1" companyId="company-1" product={{ id: "product-1", sku: "400540", name: "Camera", slug: "camera", imageUrl: null } as never} userId="user-1" />);

    expect(screen.getByLabelText("Действия с товаром")).toHaveClass("grid", "grid-cols-1");
    expect(document.querySelector("[data-cart-destination]")).toBeNull();
    expect(screen.getByLabelText("Дополнительные действия")).toHaveClass("min-h-11", "items-center");
    expect(screen.getByRole("button", { name: "В корзину" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Избранное" })).toHaveAttribute("data-compact", "true");
    expect(screen.getByRole("button", { name: "В смету" })).toHaveAttribute("data-compact", "true");
    expect(screen.getByRole("button", { name: "В сравнение" })).toHaveAttribute("data-compact", "true");
  });
});
