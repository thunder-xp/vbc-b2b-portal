import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { buildCatalogHref, parseCatalogAttributeFilters } from "../../services/catalog-sort-state";
import { parseCatalogRouteState } from "../../services/catalog-route-state";
import { buildCatalogProductHref, parseCatalogReturnTarget } from "../../services/catalog-return-target";
import { CatalogBreadcrumb } from "../CatalogBreadcrumb";
import { CatalogFilters } from "../CatalogFilters";
import { CatalogSearchRecovery } from "../CatalogSearchRecovery";
import { CatalogSearchDetails } from "../CatalogSearchDetails";

vi.mock("../../actions/list-products.action", () => ({ listCatalogProductsAction: vi.fn() }));

const resolution = "property_42aecb86-8fc1-11ec-ba8b-7239d3b7bd5c";
const categories = ["Video", "Cameras", "IP", "Exterior"].map((name, index) => ({
  id: String(index), name, slug: name, description: null, parentId: index ? String(index - 1) : null,
}));

describe("professional catalog URL context", () => {
  it("counts recognized constraints and uses labeled units in Romanian search cards", () => {
    render(<>
      <CatalogFilters locale="ro" recognizedCount={2} search="Cameră IP 4MP" />
      <CatalogSearchDetails compact locale="ro" product={{
        category: null, name: "IPC", shortDescription: null, keyCharacteristics: [
          { key: resolution, label: "Разрешение-MPx", value: "4" },
          { key: "property_c2344c2e-8fed-11ec-ba8b-7239d3b7bd5c", label: "Передача-данных", value: "PoE" },
        ],
      }} />
    </>);
    expect(screen.getByRole("button", { name: "Filtre (2)" })).toBeInTheDocument();
    expect(screen.getByText("Rezoluție: 4 MP · Transmisie de date: PoE")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Șterge toate" })).toHaveAttribute("href", "/cabinet/catalog?view=all");
  });

  it("keeps valid ranges through sort, product and return links and rejects non-numeric/internal ranges", () => {
    const state = parseCatalogRouteState({
      "attr.price_min": "15,50",
      "attr.price_max": "300",
      [`attr.min_${resolution}`]: "4",
      [`attr.max_${resolution}`]: "NaN",
      "attr.min_property_cb442472-ac8c-11f1-639c-bc2411369b92": "4",
      "attr.max_unknown": "18",
    });
    expect(state.mode).toBe("discovery");
    expect(state.attributeFilters).toEqual({ price_min: ["15.50"], price_max: ["300"], [`min_${resolution}`]: ["4"] });
    const href = buildCatalogHref({ ...state, sort: "price_asc", search: "Cameră IP", page: 2 });
    const productUrl = new URL(buildCatalogProductHref("model", href), "https://portal.local");
    const returnHref = parseCatalogReturnTarget(productUrl.searchParams.get("returnTo") ?? "");
    expect(returnHref).toEqual(href);
    expect(parseCatalogAttributeFilters(Object.fromEntries(new URL(returnHref, "https://portal.local").searchParams))).toEqual(state.attributeFilters);
    expect(parseCatalogAttributeFilters({ "attr.price_min": "-10", "attr.price_max": "1e10" })).toEqual({});
  });

  it("preserves search and sort through all breadcrumb levels, including a cyclic parent reference", () => {
    render(<CatalogBreadcrumb
      categories={categories.map((item) => item.parentId ? item : { ...item, parentId: "3" })}
      context={{ search: "HDW", sort: "price_desc", categoryId: "3", page: 5 }}
      selectedId="3"
    />);
    expect(screen.getByText("Exterior")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Video" })).toHaveAttribute("href", "/cabinet/catalog?category=0&search=HDW&sort=price_desc");
    expect(screen.getByRole("link", { name: "Весь каталог" })).toHaveAttribute("href", "/cabinet/catalog?search=HDW&view=all&sort=price_desc");
  });

  it("keeps category, price and query across brand changes and clears constraints without losing text", () => {
    render(<CatalogFilters
      attributeFilters={{ price_min: ["15"] }}
      brands={[{ id: "brand", name: "Dahua" }]}
      categoryId="ip"
      facets={[{ key: resolution, label: "Resolution", values: [{ value: "4", selected: false, count: 3 }] }]}
      locale="ro"
      search="camera"
      showPriceRange
      totalCount={3}
    />);
    expect(screen.getByRole("link", { name: "Dahua" })).toHaveAttribute("href", "/cabinet/catalog?brand=brand&category=ip&search=camera&attr.price_min=15");
    expect(screen.getByLabelText("Prețul dvs., USD · De la")).toHaveValue("15");
    const range = screen.getByRole("form", { name: "Rezoluție, MP" }) as HTMLFormElement;
    const params = new FormData(range);
    expect(params.get("search")).toBe("camera");
    expect(params.get("attr.price_min")).toBe("15");
    expect(params.has(`attr.min_${resolution}`)).toBe(true);
    expect(document.querySelector("a[href='/cabinet/catalog?search=camera']")).toBeInTheDocument();
    const trigger = screen.getByRole("button", { name: "Filtre (2)" });
    fireEvent.click(trigger);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(screen.getByRole("button", { name: "Vezi rezultatele (3)" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });

  it("does not show restricted price or stock filters or steal focus on Escape", () => {
    render(<><input aria-label="Search" /><CatalogFilters showAvailability={false} showPriceRange={false} /></>);
    expect(screen.queryByText("Ваша цена, USD")).toBeNull();
    expect(screen.queryByText("Наличие")).toBeNull();
    const search = screen.getByRole("textbox");
    search.focus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(search).toHaveFocus();
  });

  it("preserves the original zero-result query and offers only governed recovery paths", () => {
    render(<CatalogSearchRecovery
      categories={categories}
      locale="ro"
      parsed={{ chips: [], text: "camra", correction: "camera", categoryHints: ["Cameras"], nearModel: null }}
      state={{ search: "camra", availability: "expected", page: 3 }}
    />);
    expect(screen.getByText("«camra»")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /scrieți/ })).toHaveAttribute("href", "/cabinet/catalog?search=camera&availability=expected");
    expect(screen.getByRole("link", { name: /Caută fără filtre/ })).toHaveAttribute("href", "/cabinet/catalog?search=camra");
    expect(screen.getByRole("link", { name: /Categorie · Cameras/ })).toHaveAttribute("href", "/cabinet/catalog?category=1");
    expect(screen.getByRole("link", { name: /ajutor/ })).toHaveAttribute("href", "/contacts?lang=ro");
    expect(screen.queryByText("Modele apropiate")).toBeNull();
  });
});
