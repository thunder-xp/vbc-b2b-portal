import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getIdentity: vi.fn(),
  getProduct: vi.fn(),
  getCommercial: vi.fn(),
  getRetailHistory: vi.fn(),
  getWorkspace: vi.fn(),
  getRelationSections: vi.fn(),
  getRelationSummary: vi.fn(),
  getCompetitive: vi.fn(),
  getCompetitorPricing: vi.fn(),
  getCoBuy: vi.fn(),
  getKnowledge: vi.fn(),
  listFavorites: vi.fn(),
}));

const renderScope = vi.hoisted(() => new Map<unknown, Map<string, unknown>>());
// jsdom has no RSC cache dispatcher. Model the request boundary of one deep link.
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  cache: (load: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
    const key = JSON.stringify(args);
    const entries = renderScope.get(load) ?? new Map<string, unknown>();
    renderScope.set(load, entries);
    if (!entries.has(key)) entries.set(key, load(...args));
    return entries.get(key);
  },
}));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), useSearchParams: () => new URLSearchParams(location.search) }));
vi.mock("@/src/modules/catalog/actions", () => ({ getProductMerchandisingLabelsAction: async () => ({success:true, data:[]}) }));
vi.mock("next/link", () => ({ default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => <a href={href} {...props}>{children}</a> }));
vi.mock("@/src/modules/catalog/actions/product-page.action", () => ({
  getCatalogProductRouteIdentityAction: mocks.getIdentity,
  getCatalogProductDetailByIdAction: mocks.getProduct,
}));
vi.mock("@/src/modules/pricing-inventory/actions", () => ({ getProductCommercialViewsAction: mocks.getCommercial, getRetailPriceHistoryAction: mocks.getRetailHistory }));
vi.mock("@/src/modules/partner-cabinet/actions", () => ({ getPartnerWorkspaceContextAction: mocks.getWorkspace }));
vi.mock("@/src/modules/purchasing-lists/actions", () => ({ listFavoriteProductIdsAction: mocks.listFavorites }));
vi.mock("@/src/modules/product-relations", () => ({
  getProductRelationSectionsAction: mocks.getRelationSections,
  getProductRelationSummaryAction: mocks.getRelationSummary,
  ProductRelationSectionsView: ({ sections }: { sections: { analogs: unknown[]; related: unknown[] } }) => <div>Relations {sections.analogs.length}/{sections.related.length}</div>,
}));
vi.mock("@/src/modules/product-cobuy", () => ({
  getProductCoBuyRecommendationsAction: mocks.getCoBuy,
  DeferredProductCoBuySection: () => (
    <div data-testid="product-cobuy-section">Co-buy</div>
  ),
}));
vi.mock("@/src/modules/knowledge-base/actions", () => ({
  getProductKnowledgeAction: mocks.getKnowledge,
}));
vi.mock("@/src/modules/knowledge-base/landing-components", () => ({
  KnowledgeCardView: ({ article }: { article: { id: string } }) => (
    <div>Knowledge {article.id}</div>
  ),
}));
vi.mock("@/src/modules/behavior-analytics/components", () => ({
  BehaviorViewEvent: ({ eventName }: { eventName: string }) => (
    <span data-event-name={eventName} data-testid="behavior-event" />
  ),
}));
vi.mock("@/src/modules/catalog/components/ProductImageGallery", () => ({ ProductImageGallery: () => <div>Gallery</div> }));
vi.mock("@/src/modules/orders/components/AddToCartButton", () => ({ AddToCartButton: () => <button type="button">В корзину</button> }));
vi.mock("@/src/modules/catalog/components/ProductActions", () => ({ ProductActions: () => <button type="button">В корзину</button> }));
vi.mock("@/src/modules/catalog/components/ExpandableDescription", () => ({ ExpandableDescription: ({ text }: { text: string }) => <p>{text}</p> }));
vi.mock("@/src/modules/competitive-intelligence", () => ({ PartnerProductCompetitiveIntelligenceService: class { getPartnerProduct = mocks.getCompetitive; } }));
vi.mock("@/src/modules/competitive-intelligence/components", () => ({ ProductCompetitiveIntelligence: () => <div>Own competitive observations</div> }));
vi.mock("@/src/modules/competitive-intelligence/retail-pricing.service", () => ({ CompetitorRetailPricingService: class { getProductPricing = mocks.getCompetitorPricing; } }));

import ProductTabPage from "../page";
import ProductLayout from "../layout";

async function ProductDetailPage(props: Parameters<typeof ProductTabPage>[0]) {
  const tab = (await props.searchParams)?.tab;
  history.replaceState(null, "", "/?tab=" + (tab || "overview"));
  const children = await ProductTabPage(props);
  return ProductLayout({ params: props.params, children });
}

describe("product detail page data loading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    renderScope.clear();
    mocks.getIdentity.mockResolvedValue({ success: true, data: { id: "product-1", slug: "ip-camera" } });
    mocks.getProduct.mockResolvedValue({ success: true, data: product });
    mocks.getCommercial.mockResolvedValue({ success: true, data: [commercialView] });
    mocks.getRetailHistory.mockResolvedValue({ success: true, data: retailHistory });
    mocks.getWorkspace.mockResolvedValue({ success: true, data: { companyId: "company-1", capabilities: { productCard: { canAddToOrder: true }, canViewCompetitiveIntelligence: true } } });
    mocks.getCompetitive.mockResolvedValue({ canManage: true, competitors: [], observations: [], summary: { observationCount: 0 } });
    mocks.getCompetitorPricing.mockResolvedValue([]);
    mocks.listFavorites.mockResolvedValue({ success: true, data: [] });
    mocks.getRelationSummary.mockResolvedValue({ success: true, data: { hasAnalogs: true, hasRelated: true } });
    mocks.getRelationSections.mockResolvedValue({ success: true, data: { analogs: [{ id: "analog-1" }], related: [{ id: "related-1" }], synchronizedAt: null } });
    mocks.getCoBuy.mockResolvedValue({ success: true, data: [] });
    mocks.getKnowledge.mockResolvedValue({ success: true, data: [] });
  });

  it.each(["overview", "description", "characteristics", "datasheet", "pricing", "analytics", "analogs", "related"])(
    "keeps one authorized purchase rail and one co-buy read on %s",
    async (tab) => {
      render(await ProductDetailPage({ params: Promise.resolve({ slug: "ip-camera" }), searchParams: Promise.resolve({ tab }) }));
      expect(screen.getAllByRole("button", { name: "В корзину" })).toHaveLength(1);
      expect(screen.getAllByTestId("product-cobuy-section")).toHaveLength(1);
      expect(mocks.getCoBuy).toHaveBeenCalledOnce();
      expect(mocks.getCommercial).toHaveBeenCalledOnce();
      expect(mocks.getIdentity).toHaveBeenCalledOnce();
      expect(mocks.getWorkspace).toHaveBeenCalledOnce();
    },
  );

  it("loads current commercial data once for the initial Overview render", async () => {
    render(await ProductDetailPage({ params: Promise.resolve({ slug: "ip-camera" }), searchParams: Promise.resolve({}) }));
    expect(mocks.getCommercial).toHaveBeenCalledOnce();
    expect(mocks.getCommercial).toHaveBeenCalledWith(["product-1"]);
    expect(mocks.getRelationSummary).toHaveBeenCalledWith("product-1");
    expect(mocks.getRelationSections).not.toHaveBeenCalled();
    expect(mocks.getCoBuy).toHaveBeenCalledWith("product-1");
    expect(mocks.getCompetitorPricing).toHaveBeenCalledOnce();
    expect(mocks.getCompetitorPricing).toHaveBeenCalledWith("company-1", "product-1", commercialView);
    expect(screen.getByText("Ваша цена")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "В корзину" })).toBeInTheDocument();
    expect(
      screen.getAllByTestId("behavior-event").map((node) => node.dataset.eventName),
    ).toEqual(["product_viewed", "product_overview_viewed"]);
  });

  it("loads heavy relation enrichment only for the relations tab", async () => {
    render(await ProductDetailPage({ params: Promise.resolve({ slug: "ip-camera" }), searchParams: Promise.resolve({ tab: "relations" }) }));
    expect(mocks.getRelationSections).toHaveBeenCalledWith("product-1");
    expect(mocks.getRelationSummary).not.toHaveBeenCalled();
    expect(mocks.getCoBuy).toHaveBeenCalledOnce();
    expect(mocks.getCommercial).toHaveBeenCalledWith(["product-1"]);
    expect(mocks.getWorkspace).toHaveBeenCalledOnce();
    expect(mocks.listFavorites).not.toHaveBeenCalled();
    expect(screen.getByText("Relations 1/1")).toBeInTheDocument();
    expect(screen.getByText("Gallery")).toBeInTheDocument();
    expect(screen.queryByTestId("product-overview-tab")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("behavior-event").map((node) => node.dataset.eventName)).toEqual(["product_viewed", "product_relations_tab_viewed"]);
  });

  it("places one qualified co-buy section after the selected content", async () => {
    mocks.getCoBuy.mockResolvedValue({
      success: true,
      data: [{ id: "co-buy-1" }],
    });
    mocks.getKnowledge.mockResolvedValue({
      success: true,
      data: [{ id: "article-1" }],
    });

    render(await ProductDetailPage({
      params: Promise.resolve({ slug: "ip-camera" }),
      searchParams: Promise.resolve({}),
    }));

    const commerce = screen.getByTestId("product-overview-tab");
    const coBuy = await screen.findByTestId("product-cobuy-section");
    const knowledge = screen.getByText("Knowledge article-1");
    expect(
      commerce.compareDocumentPosition(coBuy) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      knowledge.compareDocumentPosition(coBuy) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("does not block the primary PDP on the deferred co-buy read", async () => {
    mocks.getCoBuy.mockReturnValue(new Promise(() => undefined));

    const page = await Promise.race([
      ProductDetailPage({
        params: Promise.resolve({ slug: "ip-camera" }),
        searchParams: Promise.resolve({}),
      }),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("PDP awaited the co-buy read")), 100);
      }),
    ]);

    expect(page).toBeTruthy();
    expect(mocks.getCoBuy).toHaveBeenCalledWith("product-1");
  });

  it("starts detail, commercial, and workspace reads together after route identity", async () => {
    let resolveProduct!: (value: { success: true; data: typeof product }) => void;
    mocks.getProduct.mockReturnValue(new Promise((resolve) => { resolveProduct = resolve; }));

    const page = ProductLayout({ children: null, params: Promise.resolve({ slug: "ip-camera" }) });

    await vi.waitFor(() => {
      expect(mocks.getProduct).toHaveBeenCalledWith("product-1", {
        includeAttributes: true,
        includeDocuments: false,
        includeImages: true,
      });
      expect(mocks.getCommercial).toHaveBeenCalledWith(["product-1"]);
      expect(mocks.getWorkspace).toHaveBeenCalledOnce();
    });
    resolveProduct({ success: true, data: product });
    render(await page);
  });

  it("loads only canonical RETAIL history for Pricing", async () => {
    render(await ProductDetailPage({ params: Promise.resolve({ slug: "ip-camera" }), searchParams: Promise.resolve({ tab: "pricing" }) }));
    expect(mocks.getCommercial).toHaveBeenCalledOnce();
    expect(mocks.getWorkspace).toHaveBeenCalledOnce();
    expect(mocks.getRelationSections).not.toHaveBeenCalled();
    expect(mocks.getRelationSummary).not.toHaveBeenCalled();
    expect(mocks.getRetailHistory).toHaveBeenCalledWith("product-1", "all");
    expect(screen.getByText("История розничной цены")).toBeInTheDocument();
    expect(screen.getAllByText("2 399,00 MDL")).not.toHaveLength(0);
  });

  it("loads one bounded competitive projection only for Analytics", async () => {
    render(await ProductDetailPage({ params: Promise.resolve({ slug: "ip-camera" }), searchParams: Promise.resolve({ tab: "analytics" }) }));
    expect(mocks.getWorkspace).toHaveBeenCalledOnce();
    expect(mocks.getCommercial).toHaveBeenCalledOnce();
    expect(mocks.getCompetitive).toHaveBeenCalledOnce();
    expect(mocks.getCompetitive).toHaveBeenCalledWith("company-1", "product-1");
    expect(mocks.getCompetitorPricing).not.toHaveBeenCalled();
    expect(mocks.getProduct).toHaveBeenCalledWith("product-1", {
      includeAttributes: true,
      includeDocuments: false,
      includeImages: true,
    });
    expect(screen.getByText("Gallery")).toBeInTheDocument();
    expect(screen.getByText("Own competitive observations")).toBeInTheDocument();
    expect(screen.getAllByTestId("behavior-event").map((node) => node.dataset.eventName)).toEqual(["product_viewed"]);
  });

  it("loads documents only for the Datasheet tab", async () => {
    render(await ProductDetailPage({ params: Promise.resolve({ slug: "ip-camera" }), searchParams: Promise.resolve({ tab: "datasheet" }) }));
    expect(mocks.getProduct).toHaveBeenCalledWith("product-1", {
      includeAttributes: true,
      includeDocuments: true,
      includeImages: false,
    });
    expect(screen.getByText("Инструкции для этого товара пока не опубликованы.")).toBeInTheDocument();
    expect(screen.queryByText("Центр документов")).not.toBeInTheDocument();
    expect(screen.queryByText("Дополнительные сертификаты и инструкции пока не опубликованы.")).not.toBeInTheDocument();
  });

  it("shares a single product and commerce read on direct Description links", async () => {
    render(await ProductDetailPage({
      params: Promise.resolve({ slug: "ip-camera" }),
      searchParams: Promise.resolve({ tab: "description" }),
    }));

    expect(mocks.getCommercial).toHaveBeenCalledOnce();
    expect(mocks.getWorkspace).toHaveBeenCalledOnce();
    expect(mocks.getProduct).toHaveBeenCalledWith("product-1", {
      includeAttributes: true,
      includeDocuments: false,
      includeImages: true,
    });
    expect(screen.getByText("Camera description")).toBeInTheDocument();
    expect(screen.getByText("Gallery")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "В корзину" })).toBeInTheDocument();
    expect(
      screen.getAllByTestId("behavior-event").map((node) => node.dataset.eventName),
    ).toEqual(["product_viewed", "product_description_viewed"]);
  });

  it("loads one bounded favorite state for actions on non-overview tabs", async () => {
    mocks.getWorkspace.mockResolvedValue({
      success: true,
      data: {
        companyId: "company-1",
        userId: "user-1",
        capabilities: {
          productCard: {
            canAddToOrder: true,
            canManagePurchasingLists: true,
          },
          canViewCompetitiveIntelligence: true,
        },
      },
    });

    render(await ProductDetailPage({
      params: Promise.resolve({ slug: "ip-camera" }),
      searchParams: Promise.resolve({ tab: "description" }),
    }));

    expect(mocks.getProduct).toHaveBeenCalledOnce();
    expect(mocks.listFavorites).toHaveBeenCalledOnce();
    expect(mocks.listFavorites).toHaveBeenCalledWith(["product-1"]);
    expect(mocks.getCommercial).toHaveBeenCalledOnce();
  });
});

const product = { id: "product-1", sku: "NV-100", name: "IP Camera", slug: "ip-camera", shortDescription: null, description: "Camera description", imageUrl: null, brand: null, category: null, keyCharacteristics: [], datasheet: null, images: [], documents: [] };
const commercialView = { productId: "product-1", partnerPrice: { currencyCode: "USD", amount: 48.95, formattedAmount: "$48.95", lastUpdatedAt: "2026-07-15T02:00:00Z" }, retailPrice: null, stock: null, isDemoData: false };
const retailHistory = { current: { amount: 2399, currency: "MDL", effectiveAt: "2026-07-12T00:00:00Z" }, points: [{ amount: 2399, currency: "MDL", effectiveAt: "2026-07-12T00:00:00Z", source: "initial_baseline" }], firstAt: "2026-07-12T00:00:00Z", lastAt: "2026-07-12T00:00:00Z", previousAmount: null, minimumAmount: 2399, maximumAmount: 2399, mode: "baseline_only", range: "12m", truncated: false, formattedCurrent: "2 399,00 MDL", formattedPrevious: null, formattedMinimum: "2 399,00 MDL", formattedMaximum: "2 399,00 MDL", formattedAbsoluteChange: null, formattedPercentageChange: null };
