import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { resolveWorkspaceCapabilities } from "../../../partner-cabinet/services";
import { PartnerCardInput } from "../PartnerCardInput";
import { ProductCard } from "../ProductCard";

vi.mock("../../../orders/components/AddToCartButton", () => ({
  AddToCartButton: ({ selectedQuantity, productId }: { selectedQuantity: number; productId: string }) =>
    <button type="button" data-quantity={selectedQuantity} data-product={productId}>В корзину</button>,
}));
vi.mock("../../../purchasing-lists/components/AddToPurchasingListButton", () => ({
  AddToPurchasingListButton: () => <button type="button">Save to list</button>,
}));
vi.mock("../../../purchasing-lists/components/FavoriteProductButton", () => ({
  FavoriteProductButton: () => <button type="button">Favorite</button>,
}));
vi.mock("../ProductSpecificationAction", () => ({
  ProductSpecificationAction: () => <button type="button">Estimate</button>,
}));
vi.mock("../ProductComparisonAction", () => ({
  ProductComparisonAction: () => <button type="button">Compare</button>,
}));

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("../../../orders/components", () => ({ AddToCartButton: () => <button type="button">В корзину</button> }));

const product = { id: "product-1", sku: "NV-100", name: "IP Camera", slug: "ip-camera", shortDescription: "Professional camera", imageUrl: null, brand: null, category: { id: "category-1", parentId: null, name: "4-5 MPX", slug: "4-5-mpx", description: null }, keyCharacteristics: [{ label: "Channels", value: "4" }, { label: "Enabled", value: "Да" }], datasheet: null };
const commercialView = { productId: "product-1", partnerPrice: { currencyCode: "USD", amount: 45.81, formattedAmount: "$45.81" }, partnerPriceMdl: { currencyCode: "MDL", amount: 800, formattedAmount: "800 MDL" }, retailPrice: { currencyCode: "MDL", amount: 920, formattedAmount: "920 MDL" }, msrpPriceUsd: { currencyCode: "USD", amount: 60, formattedAmount: "$60.00" }, stock: { status: "expected" as const, label: "Ожидается", exactAvailableQuantity:0,exactPhysicalQuantity:0,exactReservedQuantity:0,exactIncomingQuantity:12,expectedArrival:null,hasVariantStock:false,lastUpdatedAt: "2026-07-11T00:00:00.000Z" }, isDemoData: false };

describe("ProductCard workspace context", () => {
  it("shows authorized one-click cart, raw product number and bounded search details only inside search", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view"])).productCard;
    const result = { ...product, sku: "00-Nv-100", brand: { id: "brand", slug: "brand", description: null, logoUrl: null, name: "Dahua" } };
    const { rerender } = render(<ProductCard capabilities={{ ...capabilities, canAddToOrder: true }} commercialView={commercialView} product={result} searchResult />);
    expect(screen.getByText("Professional camera")).toBeInTheDocument();
    expect(screen.getByText("00-Nv-100")).toHaveAttribute("data-product-number");
    expect(screen.queryByText(/SKU|Dahua/)).toBeNull();
    expect(screen.getAllByRole("button", { name: "В корзину" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "В корзину" })).toHaveAttribute("data-quantity", "1");
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByText("4")).toBeInTheDocument();
    rerender(<ProductCard capabilities={capabilities} commercialView={commercialView} product={result} searchResult />);
    expect(screen.queryByRole("button", { name: "В корзину" })).not.toBeInTheDocument();
    expect(screen.queryByText("$45.81")).not.toBeInTheDocument();
  });

  it("presents scoped and retail prices with public business labels", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "pricing.partner_price.view", "pricing.retail_price.view", "stock.view"])).productCard;
    const { container } = render(<ProductCard capabilities={capabilities} commercialView={commercialView} product={product} />);
    expect(screen.queryByText("Ваша цена")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Ваша цена: $45.81")).toBeInTheDocument();
    expect(screen.getByLabelText("Эквивалент вашей цены в MDL: 800 MDL")).toBeInTheDocument();
    expect(screen.getByText("Розничная цена")).toBeInTheDocument();
    expect(screen.getByLabelText("Розничная цена: 920 MDL")).toBeInTheDocument();
    expect(screen.getByText("MSRP")).toBeInTheDocument();
    expect(screen.getByText("$60.00")).toBeInTheDocument();
    expect(container.textContent).not.toContain("GOLD");
    expect(container.textContent).not.toContain("999");
  });

  it("uses the compact partner-only price presentation only for co-buy cards", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "pricing.partner_price.view", "pricing.retail_price.view", "stock.view"])).productCard;
    const { container, rerender } = render(<ProductCard capabilities={capabilities} commercialView={commercialView} product={product} variant="cobuy" />);

    expect(screen.getByText("$45.81")).toBeInTheDocument();
    expect(screen.getByText("800 MDL")).toBeInTheDocument();
    expect(screen.queryByText("920 MDL")).not.toBeInTheDocument();
    expect(screen.queryByText("$60.00")).not.toBeInTheDocument();
    expect(container.querySelector("article > div:last-child")).toHaveClass("p-2.5");

    rerender(<ProductCard capabilities={capabilities} commercialView={commercialView} product={product} />);
    expect(screen.getByText("920 MDL")).toBeInTheDocument();
    expect(screen.getByText("$60.00")).toBeInTheDocument();
  });

  it("does not use retail as fallback when partner price is missing", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "pricing.partner_price.view", "pricing.retail_price.view"])).productCard;
    render(<ProductCard capabilities={capabilities} commercialView={{ ...commercialView, partnerPrice: null }} product={product} />);
    expect(screen.getByText("920 MDL")).toBeInTheDocument();
    expect(screen.getByText("Цена уточняется")).toBeInTheDocument();
    expect(screen.queryByText("$45.81")).not.toBeInTheDocument();
    expect(screen.queryByText("800 MDL")).not.toBeInTheDocument();
  });

  it("renders one full-width retail hierarchy when partner pricing is not permitted", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "pricing.retail_price.view"])).productCard;
    render(<ProductCard capabilities={capabilities} commercialView={commercialView} product={product} />);
    expect(screen.queryByText("Ваша цена")).not.toBeInTheDocument();
    expect(screen.queryByText("$45.81")).not.toBeInTheDocument();
    expect(screen.queryByText("800 MDL")).not.toBeInTheDocument();
    expect(screen.getByText("Розничная цена")).toBeInTheDocument();
    expect(screen.getByLabelText("Розничная цена: 920 MDL")).toBeInTheDocument();
  });

  it("does not duplicate an already-MDL partner price", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "pricing.partner_price.view"])).productCard;
    render(<ProductCard capabilities={capabilities} commercialView={{ ...commercialView, partnerPrice: { currencyCode: "MDL", amount: 800, formattedAmount: "800 MDL" } }} product={product} />);
    expect(screen.getAllByText("800 MDL")).toHaveLength(1);
    expect(screen.queryByLabelText(/Эквивалент вашей цены/)).not.toBeInTheDocument();
  });

  it("reports an unavailable MDL equivalent without inventing a value", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "pricing.partner_price.view"])).productCard;
    render(<ProductCard capabilities={capabilities} commercialView={{ ...commercialView, partnerPriceMdl: null }} product={product} />);
    expect(screen.getByText("$45.81")).toBeInTheDocument();
    expect(screen.getByText("Цена в MDL временно недоступна")).toBeInTheDocument();
    expect(screen.queryByText("800 MDL")).not.toBeInTheDocument();
  });

  it("keeps partner price when retail is missing", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "pricing.partner_price.view", "pricing.retail_price.view"])).productCard;
    render(<ProductCard capabilities={capabilities} commercialView={{ ...commercialView, retailPrice: null }} product={product} />);
    expect(screen.getByText("$45.81")).toBeInTheDocument();
    expect(screen.getByText("Цена уточняется")).toBeInTheDocument();
  });

  it("renders the projected product image and isolates the missing-image fallback", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view"])).productCard;
    const imageUrl = "https://firebasestorage.googleapis.com/v0/b/novotech-systems-5449b.appspot.com/o/products%2Fcamera_thumb.png?alt=media&token=public-token";
    const { rerender } = render(<ProductCard capabilities={capabilities} product={{ ...product, imageUrl }} />);
    expect(screen.getByRole("img", { name: "IP Camera" })).toHaveAttribute("src", expect.stringContaining("camera_thumb.png"));
    expect(screen.getByRole("img", { name: "IP Camera" })).toHaveClass("object-contain", "object-center");

    const cropImageUrl = imageUrl.replace("camera_thumb.png", "camera_crop_thumb.png");
    rerender(<ProductCard capabilities={capabilities} product={{ ...product, imageUrl: cropImageUrl }} />);
    expect(screen.getByRole("img", { name: "IP Camera" })).toHaveClass("object-contain", "object-center");

    rerender(<ProductCard capabilities={capabilities} product={{ ...product, id: "product-2", imageUrl: null }} />);
    expect(screen.getByRole("img", { name: "IP Camera" })).toHaveAttribute("src", expect.stringContaining("/product-placeholder.svg"));
    expect(screen.getByRole("img", { name: "IP Camera" })).toHaveClass("object-contain", "p-8");
  });

  it("overlays merchandising badges inside the fixed image region", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view"])).productCard;
    const { container } = render(<ProductCard capabilities={capabilities} product={{ ...product, merchandisingLabels: ["NEW", "HOT"] }} />);
    const imageLink = screen.getByRole("img", { name: "IP Camera" }).closest("a");
    const overlay = container.querySelector<HTMLElement>(".absolute.left-2.top-2");
    const media = container.querySelector<HTMLElement>("[data-product-card-media]");

    expect(media).toContainElement(imageLink);
    expect(media).toContainElement(overlay);
    expect(overlay).toHaveClass("pointer-events-none", "z-10", "max-w-[calc(100%-1rem)]");
    expect(overlay?.querySelectorAll("span")).toHaveLength(2);
    expect(media).toContainElement(screen.getByText(product.sku));
  });

  it("removes low-value listing metadata and raw attribute chips", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view"])).productCard;
    const { container } = render(<ProductCard capabilities={capabilities} product={product} />);
    expect(container.textContent).not.toContain("Бренд не указан");
    expect(container.textContent).not.toContain("4-5 MPX");
    expect(screen.queryByText("4")).not.toBeInTheDocument();
    expect(screen.queryByText("Да")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Подробнее" })).toBeNull();
    expect(screen.getAllByRole("link", { name: product.name })).toHaveLength(2);
  });

  it("does not render commercial values when permissions deny them", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view"])).productCard;
    render(<ProductCard capabilities={capabilities} commercialView={commercialView} product={product} />);
    expect(screen.queryByText("$45.81")).not.toBeInTheDocument();
    expect(screen.queryByText("Ожидается")).not.toBeInTheDocument();
  });
  it("switches modality once per workspace and removes listeners on unmount", () => {
    const { unmount } = render(<PartnerCardInput />);
    const root = document.documentElement;
    const input = (type: string, pointerType: string) =>
      window.dispatchEvent(Object.assign(new Event(type), { pointerType, isPrimary: true }));
    input("pointerover", "mouse");
    expect(root.dataset.cardInput).toBe("mouse");
    input("pointerdown", "touch");
    expect(root.dataset.cardInput).toBe("touch");
    input("pointermove", "mouse");
    expect(root.dataset.cardInput).toBe("mouse");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    expect(root.dataset.cardInput).toBe("keyboard");
    unmount();
    input("pointerover", "mouse");
    expect(root.dataset.cardInput).toBeUndefined();
  });

  it("renders a text-only stock strip and keeps model endings and raw SKU", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "stock.view"])).productCard;
    const name = "DH-IPC-HDBW2431RP-ZAS-27135-S2";
    const { container } = render(<ProductCard capabilities={capabilities} commercialView={commercialView} product={{...product, name, sku: "00-Nv-1"}} />);
    expect(container.querySelector("[data-card-title]")).toHaveTextContent(name);
    expect(container.querySelector("[data-product-card-media] [data-product-number]")).toHaveTextContent(/^00-Nv-1$/);
    expect(container.querySelector('[data-stock="expected"]')).toHaveTextContent(/К поступлению/);
    expect(container.querySelector("[data-product-availability] [aria-hidden]")).toBeNull();
    expect(container.querySelector("[data-card-actions]")).toBeNull();
  });

  it("shows exact public stock quantity",()=>{const capabilities=resolveWorkspaceCapabilities(new Set(["catalog.view","stock.view"])).productCard;render(<ProductCard capabilities={capabilities} commercialView={{...commercialView,stock:{...commercialView.stock,status:"in_stock",label:"В наличии: 12 шт.",exactAvailableQuantity:12}}} product={product}/>);expect(screen.getByText("В наличии: 12 шт.")).toBeInTheDocument();});
  it("shows the localized confirmed supplier arrival date",()=>{const capabilities=resolveWorkspaceCapabilities(new Set(["catalog.view","stock.view"])).productCard;render(<ProductCard capabilities={capabilities} commercialView={{...commercialView,stock:{...commercialView.stock,status:"expected",label:"Ожидается к поступлению\n1 августа 2026 г.",expectedArrival:{expectedQuantity:5,expectedDate:"2026-08-01",sourceStatus:"confirmed_supply"}}}} product={product}/>);expect(screen.getByText(/К поступлению/)).toBeInTheDocument();expect(screen.getByText(/1 августа 2026 г\./)).toBeInTheDocument();});
  it("rebuilds availability presentation for Romanian instead of reusing the Russian DTO label",()=>{const capabilities=resolveWorkspaceCapabilities(new Set(["catalog.view","stock.view"])).productCard;render(<ProductCard capabilities={capabilities} commercialView={{...commercialView,stock:{...commercialView.stock,status:"expected",label:"Ожидается к поступлению\n1 августа 2026 г.",expectedArrival:{expectedQuantity:5,expectedDate:"2026-08-01",sourceStatus:"confirmed_supply"}}}} locale="ro" product={product}/>);expect(screen.getByText(/Recepție estimată/)).toBeInTheDocument();expect(screen.getByText(/1 august 2026/)).toBeInTheDocument();expect(screen.queryByText(/Ожидается к поступлению/)).not.toBeInTheDocument();});
  it("moves Favorite and Compare into the image top-right without duplicate estimate or footer actions", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "purchasing_lists.manage", "specifications.manage"])).productCard;
    const { container } = render(<ProductCard capabilities={capabilities} companyId="company-1" product={{ ...product, merchandisingLabels: ["NEW"] }} userId="user-1" />);
    const media = container.querySelector<HTMLElement>("[data-product-card-media]");
    const imageActions = container.querySelector<HTMLElement>("[data-product-card-image-actions]");

    expect(media).toContainElement(imageActions);
    expect(imageActions).toHaveClass("absolute", "right-2", "top-2", "z-20", "flex-col");
    expect(imageActions).toContainElement(screen.getByRole("button", { name: "Favorite" }));
    expect(imageActions).toContainElement(screen.getByRole("button", { name: "Compare" }));
    expect(media?.querySelector(".absolute.left-2.top-2")).toHaveClass("max-w-[calc(100%-4.5rem)]");
    expect(screen.queryByRole("button", { name: "Estimate" })).not.toBeInTheDocument();
    expect(container.querySelector('[aria-label="Дополнительные действия"]')).not.toBeInTheDocument();
  });

  it("keeps the canonical image action order and removes list-chooser card duplication", () => {
    const capabilities = resolveWorkspaceCapabilities(new Set(["catalog.view", "purchasing_lists.manage"])).productCard;
    render(<ProductCard capabilities={capabilities} companyId="company-1" product={product} userId="user-1" />);
    const actions = screen.getByLabelText("Действия с товаром");

    expect(actions.children[0]).toHaveTextContent("Favorite");
    expect(actions.children[1]).toHaveTextContent("Compare");
    expect(actions).not.toHaveTextContent("Estimate");
  });
});
