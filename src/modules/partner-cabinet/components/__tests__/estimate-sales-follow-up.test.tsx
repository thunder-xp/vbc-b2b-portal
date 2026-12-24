import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { WorkspaceHomeDto } from "../../services";
import { DashboardContinuation } from "../DashboardContinuation";

const cart = vi.hoisted(() => ({ active: null as null | { id: string; submitting: boolean; positionCount: number }, name: "", busy: false }));
vi.mock("../../../orders/components/CartWorkspaceProvider", () => ({ useCartWorkspace: () => cart }));

type Opportunity = NonNullable<WorkspaceHomeDto["estimateSalesOpportunities"]>[number];

const base: Opportunity = {
  id: "awaiting_customer:version-1",
  type: "awaiting_customer",
  priority: 4,
  estimateId: "estimate-1",
  versionId: "version-1",
  estimateNumber: "KP-1",
  proposalName: "Office CCTV",
  customerName: "Client SRL",
  projectName: "Office",
  amount: 30696,
  currency: "MDL",
  waitingSince: "2026-09-01T10:00:00Z",
  validUntil: "2026-09-15T10:00:00Z",
  followUpState: "sent_opened_no_response",
  action: "resend",
  href: "/cabinet/estimates/estimate-1?proposalAction=resend&version=version-1#estimate-order-conversion",
};

function workspace(items: Opportunity[]): WorkspaceHomeDto {
  return {
    identity: { firstName: "Partner", greeting: "Partner" },
    company: { name: "Partner SRL", role: "owner", priceType: null },
    capabilities: {
      navigation: [{ key: "proposals", label: "Сметы и КП", icon: "proposals", href: "/cabinet/estimates", availability: "available" }],
      productCard: {
        showPrice: false, showStock: false, showExactQuantity: false, showWarehouseAvailability: false,
        showExpectedArrival: false, showProjectPriceEligibility: false, showTechnicalDocuments: false,
        showCompatibility: false, canAddToSpecification: false, canAddToOrder: false, canAddToProject: false,
      },
      canCreateCommercialProposal: true, canViewEstimates: true, canSendProposal: true, canConvertEstimates: true,
      canUseWarranty: false, canViewKnowledgeBase: false, canViewDashboardDocuments: false,
      canViewCompetitiveIntelligence: false, canManageCompetitiveIntelligence: false,
    },
    attentionItems: [],
    estimateSalesOpportunities: items,
    orderSummary: { active: 0, confirmed: 0, attention: 0, portalProcessing: 0, recent: [] },
    shipmentSummary: { overdue: 0, today: 0, nextThreeDays: 0, later: 0, items: [] },
    quickActions: [], continuationItems: [], reorderProducts: [], reorderProductTotalCount: 0,
    discoveryProducts: [], specialOfferProducts: [], recentDocuments: [],
    financeControl: null, financeSummary: null, financeGuidance: null, salesAnalytics: null, companySummary: null,
    commercialConfigurationMissing: false, purchasingDynamics: null, commercialFreshness: [],
  };
}

describe("DashboardContinuation sales follow-up context", () => {
  it("keeps a first estimate and catalog accessible without inventing a task", () => {
    const data = workspace([]);
    data.capabilities.navigation.push({ key: "catalog", icon: "catalog", label: "Catalog", href: "/cabinet/catalog", availability: "available" });
    const { rerender } = render(<DashboardContinuation workspace={data} locale="ro" />);
    expect(screen.getByRole("link", { name: "Deviz nou" })).toHaveAttribute("href", "/cabinet/estimates/new");
    expect(screen.getByRole("link", { name: "Deschide catalogul" })).toHaveAttribute("href", "/cabinet/catalog");
    expect(screen.queryByText("KP-1")).toBeNull();
    data.capabilities.canCreateCommercialProposal = false;
    rerender(<DashboardContinuation workspace={data} locale="ru" />);
    expect(screen.queryByRole("link", { name: "Новая смета" })).toBeNull();
    expect(screen.getByRole("link", { name: "Открыть каталог" })).toBeVisible();
  });

  it("does not add follow-up validity context to existing opportunity types", () => {
    render(<DashboardContinuation workspace={workspace([{ ...base, type: "ready_to_send", priority: 3, followUpState: null, action: "open_and_send", validUntil: "2035-12-31T10:00:00Z" }])} locale="ru" />);
    expect(document.body.textContent).not.toContain("2035");
  });

  it("renders compact truthful opened and not-opened signals without delivery PII", () => {
    const { rerender } = render(<DashboardContinuation workspace={workspace([base])} locale="ru" />);
    expect(screen.getByText(/Клиент открыл предложение/)).toBeInTheDocument();
    expect(screen.getByText("KP-1")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/30.*696.*MDL/);
    expect(screen.getByRole("link", { name: "Отправить повторно" })).toHaveAttribute("href", base.href);
    expect(document.body.textContent).not.toContain("client@example.com");

    rerender(<DashboardContinuation workspace={workspace([{ ...base, followUpState: "sent_not_opened" }])} locale="ru" />);
    expect(screen.getByText(/Предложение ещё не открыто/)).toBeInTheDocument();
  });

  it("renders Romanian follow-up and an honest expired update action", () => {
    render(<DashboardContinuation workspace={workspace([{ ...base, followUpState: "expired_sent", action: "update", validUntil: "2026-08-20T10:00:00Z", href: "/cabinet/estimates/estimate-1#estimate-order-conversion" }])} locale="ro" />);
    expect(screen.getByText(/Perioada de valabilitate a ofertei a expirat/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Actualizează oferta" })).toHaveAttribute("href", "/cabinet/estimates/estimate-1#estimate-order-conversion");
    expect(screen.queryByText(/valabilă până la/)).not.toBeInTheDocument();
  });

  it("only resumes the matched cart and immediately follows an active cart change", () => {
    const data = workspace([{ ...base, type: "resume_checkout", resumeCartId: "a", followUpState: null, action: "resume_checkout", href: "/cabinet/cart" }]);
    data.capabilities.navigation.push({ key: "cart", icon: "cart", label: "Cart", href: "/cabinet/cart", availability: "available" });
    data.capabilities.productCard.canAddToOrder = true;
    const view = () => <DashboardContinuation locale="ru" workspace={data} />;
    cart.active = { id: "a", positionCount: 2, submitting: false };
    const { rerender } = render(view());
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Продолжить заказ" })).toHaveAttribute("href", "/cabinet/cart");
    cart.active.id = "b";
    cart.name = "Другой проект";
    rerender(view());
    expect(screen.getByText("Другой проект")).toBeVisible();
    expect(screen.queryByText("KP-1")).toBeNull();
    cart.busy = true;
    rerender(view());
    expect(screen.queryByRole("link", { name: /Продолжить/ })).toBeNull();
    cart.busy = false;
    cart.active.submitting = true;
    rerender(view());
    expect(screen.queryByRole("link", { name: /Продолжить/ })).toBeNull();
    cart.active.submitting = false;
    cart.active.positionCount = 0;
    rerender(view());
    expect(screen.queryByRole("link", { name: /Продолжить/ })).toBeNull();
    cart.active = null;
  });

  it("preserves the accepted proposal anchor, deduplicates drafts and protects hidden estimates", () => {
    const href = "/cabinet/estimates/estimate-1#estimate-order-conversion";
    const data = workspace([{ ...base, type: "accepted_ready_to_order", followUpState: null, action: "continue_order", href }]);
    data.continuationItems = [{ id: base.estimateId, kind: "estimate", title: "Duplicate", href, detail: "", updatedAt: "" }];
    const { rerender } = render(<DashboardContinuation workspace={data} locale="ru" />);
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(document.querySelector('a[href*="estimate-order-conversion"]')).toHaveAttribute("href", href);
    data.capabilities.canViewEstimates = false;
    rerender(<DashboardContinuation workspace={data} locale="ru" />);
    expect(document.querySelector("[data-dashboard-section]")).toBeNull();
  });
});
