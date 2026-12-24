import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RESTRICTED_PRODUCT_CARD_CAPABILITIES } from "../product-card.model";
import { ProductList } from "../ProductList";
import { ProductGrid } from "../ProductGrid";
import { repeatPurchaseHref } from "../../../orders/components/repeat-purchase-query";
import type { CatalogProductCardDto } from "../../services";

vi.mock("next/link", () => ({ default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("../CatalogCardImage", () => ({ CatalogCardImage: ({ alt }: { alt: string }) => <span>{alt}</span> }));
vi.mock("../../../orders/components/AddToCartButton", () => ({ AddToCartButton: () => <button type="button">Direct order</button> }));
vi.mock("../CatalogQuantityCartAction", () => ({ CatalogQuantityCartAction: () => <div data-testid="quantity-cart"><input aria-label="Quantity" /><button type="button">Add to cart</button></div> }));
vi.mock("../../../purchasing-lists/components/FavoriteProductButton", () => ({ FavoriteProductButton: () => <button type="button">Favorite</button> }));
vi.mock("../ProductSpecificationAction", () => ({ ProductSpecificationAction: () => <button type="button">Estimate</button> }));
vi.mock("../ProductComparisonAction", () => ({ ProductComparisonAction: () => <button type="button">Compare</button> }));

const filterKey = "property_11111111-1111-4111-8111-111111111111";
const existingFilterKey = "property_22222222-2222-4222-8222-222222222222";
const catalogState = {
  attributeFilters: { [existingFilterKey]: ["IP65"] },
  availability: "in_stock" as const,
  categoryId: "category-1",
  explicitAll: true,
  page: 3,
  search: "camera",
  sort: "price_desc" as const,
};
const product: CatalogProductCardDto = {
  id: "product-1",
  sku: "400540",
  name: "Camera",
  slug: "camera",
  shortDescription: null,
  imageUrl: null,
  brand: null,
  category: { id: "category-1", parentId: null, name: "Cameras", slug: "cameras", description: null },
  keyCharacteristics: [
    { key: filterKey, label: "MicroSD", value: "256 GB", filterValue: "256 GB", isFilterable: true },
    { key: "legacy", label: "Unsupported", value: "Hidden", isFilterable: true },
    { label: "Not filterable", value: "Hidden", isFilterable: false },
  ],
  datasheet: null,
  merchandisingLabels: ["TOP", "NEW"],
};
const capabilities = {
  ...RESTRICTED_PRODUCT_CARD_CAPABILITIES,
  canAddToOrder: true,
  canAddToSpecification: true,
  canManagePurchasingLists: true,
};

describe("B2B catalog list row", () => {
  it.each(["grid", "list"])("keeps purchase context, checkout price and one review action in %s", (mode) => {
    const Presentation = mode === "grid" ? ProductGrid : ProductList;
    const target = repeatPurchaseHref({ period: 90, sort: "frequent", search: "camera", page: 3 });
    expect(target).toBe("/cabinet/repeat-purchase?period=90&search=camera&sort=frequent&page=3");
    render(<Presentation
      capabilities={{ ...capabilities, showPrice: true }}
      catalogState={catalogState}
      companyId={null}
      products={[product, { ...product, id: "legacy" }]}
      productSlots={{
        [product.id]: {
          actions: <button type="button">Review purchase</button>,
          commercial: <span>460 MDL</span>,
          context: <span>2 orders • 16 units</span>,
          favorite: false,
        },
        legacy: { context: null, actions: null, favorite: false, replacement: <article>Archived product</article> },
      }}
      returnTargetOverride={target}
      userId={null}
    />);
    expect(screen.getByText("2 orders • 16 units")).toBeInTheDocument();
    expect(screen.getByText("460 MDL")).toBeInTheDocument();
    expect(screen.getByText("Archived product")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review purchase" })).toBeInTheDocument();
    expect(screen.queryByTestId("quantity-cart")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Direct order" })).not.toBeInTheDocument();
    const url = new URL(screen.getAllByRole("link", { name: "Camera" })[0].getAttribute("href")!, "https://www.nsd.md");
    expect(url.searchParams.get("returnTo")).toBe(target);
  });

  it("renders accessible icon-only merchandising badges", () => {
    const { container } = renderList();

    for (const label of ["Популярное", "Новинки"]) {
      const badge = screen.getByLabelText(label);
      expect(badge.querySelector("svg")).toBeInTheDocument();
      expect(screen.getByText(label)).toHaveClass("sr-only");
    }
    expect(container.querySelectorAll('[data-testid="catalog-list-characteristics"]')).toHaveLength(1);
  });

  it("links only governed characteristics through the existing URL-backed filter state", () => {
    renderList();

    const chip = screen.getByRole("link", { name: "MicroSD: 256 GB" });
    const url = new URL(chip.getAttribute("href")!, "https://www.nsd.md");
    expect(url.pathname).toBe("/cabinet/catalog");
    expect(url.searchParams.get("category")).toBe("category-1");
    expect(url.searchParams.get("search")).toBe("camera");
    expect(url.searchParams.get("view")).toBe("all");
    expect(url.searchParams.get("sort")).toBe("price_desc");
    expect(url.searchParams.get("availability")).toBe("in_stock");
    expect(url.searchParams.get(`attr.${existingFilterKey}`)).toBe("IP65");
    expect(url.searchParams.get(`attr.${filterKey}`)).toBe("256 GB");
    expect(screen.queryByRole("link", { name: /Unsupported|Not filterable/ })).not.toBeInTheDocument();
  });

  it("renders at most four search chips and preserves governed display units", () => {
    renderList({
      ...product,
      keyCharacteristics: [
        { key: filterKey, label: "Resolution", value: "4 MP", isFilterable: true },
        ...Array.from({ length: 5 }, (_, index) => ({
          key: `property_${index + 2}1111111-1111-4111-8111-111111111111`,
          label: index === 0 ? "Light sensitivity" : index === 1 ? "Data transmission" : `Feature ${index}`,
          value: index === 2 ? "30 m" : `Value ${index}`,
          isFilterable: true,
        })),
      ],
    });

    expect(screen.getAllByTestId("catalog-list-characteristics")[0]?.querySelectorAll("a")).toHaveLength(4);
    expect(screen.getByRole("link", { name: "Feature 2: 30 m" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Feature 4: Value 4" })).not.toBeInTheDocument();
  });

  it("carries the exact catalog URL state into product links", () => {
    renderList();
    const productLink = screen.getByRole("link", { name: "Camera" });
    const productUrl = new URL(productLink.getAttribute("href")!, "https://www.nsd.md");
    const returnTarget = new URL(productUrl.searchParams.get("returnTo")!, "https://www.nsd.md");

    expect(returnTarget.pathname).toBe("/cabinet/catalog");
    expect(returnTarget.searchParams.get("page")).toBe("3");
    expect(returnTarget.searchParams.get("sort")).toBe("price_desc");
    expect(returnTarget.searchParams.get(`attr.${existingFilterKey}`)).toBe("IP65");
  });

  it("keeps selection and secondary controls in one deterministic action row", () => {
    renderList(product, true);

    const actions = screen.getByTestId("catalog-list-actions");
    expect(actions).toHaveClass(
      "items-center",
      "flex-wrap",
      "xl:max-[1439px]:col-span-4",
      "min-[1440px]:col-span-1",
      "min-[1440px]:col-start-5",
      "min-[1440px]:flex-nowrap",
    );
    expect(actions).toContainElement(screen.getByTestId("quantity-cart"));
    for (const label of ["Favorite", "Estimate", "Compare", "Add to cart"]) {
      expect(actions).toContainElement(screen.getByRole("button", { name: label }));
    }
  });

  it("offers details instead of an unpriced purchase action", () => {
    renderList();
    expect(screen.queryByTestId("quantity-cart")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Direct order" })).not.toBeInTheDocument();
  });

  it("omits empty badges and unsupported characteristic placeholders", () => {
    renderList({ ...product, keyCharacteristics: [], merchandisingLabels: [] });
    expect(screen.queryByTestId("catalog-list-characteristics")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Популярное")).not.toBeInTheDocument();
  });
});

function renderList(productOverride: CatalogProductCardDto = product, priced = false) {
  const commercialViews = priced ? { [productOverride.id]: {
    productId: productOverride.id, isDemoData: false, retailPrice: null, stock: null,
    partnerPrice: { amount: 460, currencyCode: "MDL", formattedAmount: "460 MDL" },
  } } : {};
  return render(<ProductList commercialViews={commercialViews} capabilities={{ ...capabilities, showPartnerPrice: priced }} catalogState={catalogState} companyId="company-1" products={[productOverride]} userId="user-1" />);
}
