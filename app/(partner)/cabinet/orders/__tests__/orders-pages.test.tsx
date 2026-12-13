import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import OrderDetailPage from "../[id]/page";
import OrdersPage from "../page";
import { getOrdersCopy } from "@/src/modules/partner-locale";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  getReconciliationState: vi.fn(),
  refresh: vi.fn(),
  routerRefresh: vi.fn(),
  replace: vi.fn(),
  notFound: vi.fn(),
}));

vi.mock("@/src/modules/orders/actions", () => ({
  getPartnerOrderHistoryAction: mocks.get,
  refreshPartnerOrderHistoryAction: mocks.refresh,
}));
vi.mock("@/src/modules/orders/actions/order-history-list.actions", () => ({
  listPartnerOrderHistoryAction: mocks.list,
}));
vi.mock("@/src/modules/orders/actions/order.actions", () => ({
  getPartnerOrderReconciliationStateAction: mocks.getReconciliationState,
  refreshPartnerOrderHistoryAction: mocks.refresh,
}));
vi.mock("@/src/modules/purchasing-lists/components", () => ({
  SaveAsPurchasingListButton: () => <button type="button">Save as list</button>,
}));
vi.mock("@/src/modules/purchase-templates/components", () => ({
  SaveAsPurchaseTemplateButton: () => <button type="button">Save as template</button>,
}));
vi.mock("next/navigation", () => ({
  notFound: mocks.notFound,
  useRouter: () => ({ refresh: mocks.routerRefresh, replace: mocks.replace }),
}));

const summary = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  primaryLabel: "№ NSUU-001",
  statusLabel: "Подтверждён",
  statusCode: "open" as const,
  posted: true,
  canRepeat: true,
  documentDate: "2026-07-15T10:00:00Z",
  deliveryDate: "2026-08-01",
  documentTotal: "1 000,00 MDL",
  positionCount: 2,
  totalUnitCount: 5,
  lastSynchronizedAt: "2026-07-15T10:01:00Z",
  freshness: { status: "fresh", updatedAt: "2026-07-15T10:01:00Z", label: "Обновлено 8 минут назад", staleNotice: null },
};

describe("partner order history pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.refresh.mockResolvedValue({ success: true, data: null, errorCode: null, message: "" });
  });

  it("renders posted 1C history with exact state and current MDL total", async () => {
    mocks.list.mockResolvedValue({
      success: true,
      data: { orders: [summary], filter: "all", search: "", page: 1, totalPages: 1, total: 1, syncState: null, freshness: summary.freshness },
      errorCode: null,
      message: "",
    });

    render(await OrdersPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole("link", { name: /NSUU-001/ })).toHaveAttribute("href", `/cabinet/orders/${summary.id}`);
    expect(screen.getByText(getOrdersCopy("ru").statusOpen)).toBeInTheDocument();
    expect(screen.getByText("1 000,00 MDL")).toBeInTheDocument();
    expect(screen.getByText(/2 поз.*5 ед/)).toBeInTheDocument();
    expect(screen.getByText("Планируемая отгрузка")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Повторить заказ" })).toHaveAttribute("href", `/cabinet/orders/${summary.id}/reorder`);
  });

  it("does not expose the internal number as the primary label for an unposted order", async () => {
    mocks.list.mockResolvedValue({
      success: true,
      data: { orders: [{ ...summary, primaryLabel: "Заказ обрабатывается", statusLabel: "Обрабатывается", posted: false }], filter: "processing", search: "", page: 1, totalPages: 1, total: 1, syncState: null, freshness: summary.freshness },
      errorCode: null,
      message: "",
    });

    render(await OrdersPage({ searchParams: Promise.resolve({ status: "processing" }) }));

    expect(screen.getByText("Заказ обрабатывается")).toBeInTheDocument();
    expect(screen.queryByText("№ NSUU-001")).not.toBeInTheDocument();
  });

  it("keeps distinct row identities when two 1C refs share the same display number", async () => {
    const second = {
      ...summary,
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    };
    mocks.list.mockResolvedValue({
      success: true,
      data: { orders: [summary, second], filter: "all", search: "", page: 1, totalPages: 1, total: 2, syncState: null, freshness: summary.freshness },
      errorCode: null,
      message: "",
    });

    render(await OrdersPage({ searchParams: Promise.resolve({}) }));

    const links = screen.getAllByRole("link", { name: /NSUU-001/ });
    expect(links).toHaveLength(2);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `/cabinet/orders/${summary.id}`,
      `/cabinet/orders/${second.id}`,
    ]);
  });

  it("distinguishes a failed empty refresh from a valid no-orders state", async () => {
    mocks.list.mockResolvedValue({
      success: true,
      data: {
        orders: [],
        filter: "all",
        search: "",
        page: 1,
        totalPages: 1,
        total: 0,
        syncState: { status: "failed" },
        freshness: summary.freshness,
      },
      errorCode: null,
      message: "",
    });

    render(await OrdersPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole("heading", { name: "Не удалось получить заказы из 1С" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Заказы не найдены" })).not.toBeInTheDocument();
  });

  it("renders historical detail without requiring a portal snapshot", async () => {
    mocks.get.mockResolvedValue({
      success: true,
      data: {
        ...summary,
        companyName: "ALERT-SS SRL",
        canRepeat: false,
        originType: "internal_1c",
        originLabel: "Заказ из истории Novotech",
        lines: [{ productName: "Camera", sku: "400691", quantity: 2, unitPrice: "500,00 MDL", lineTotal: "1 000,00 MDL" }],
        timeline: [{ label: "Импортирован из истории 1С", occurredAt: "2026-07-15T10:01:00Z" }],
        portalSnapshot: null,
        documents: [],
      },
      errorCode: null,
      message: "",
    });

    render(await OrderDetailPage({ params: Promise.resolve({ id: summary.id }) }));

    expect(screen.getByRole("heading", { name: "№ NSUU-001" })).toBeInTheDocument();
    expect(screen.queryByText("Заказ из истории Novotech")).not.toBeInTheDocument();
    expect(screen.getByText("Camera")).toBeInTheDocument();
    expect(screen.queryByText("Снимок при отправке из платформы")).not.toBeInTheDocument();
    expect(screen.getByText("Планируемая отгрузка")).toBeInTheDocument();
    expect(screen.getByTestId("order-metadata-row")).toHaveTextContent("Итого");
    expect(screen.getByTestId("order-metadata-row")).toHaveTextContent("Статус");
    expect(screen.getByTestId("order-metadata-row")).toHaveTextContent("Дата заказа");
    expect(screen.getByTestId("order-metadata-row")).toHaveTextContent("Планируемая отгрузка");
    expect(screen.queryByText("ALERT-SS SRL")).not.toBeInTheDocument();
    expect(screen.getByTestId("order-metadata-row")).toHaveTextContent("1 000,00 MDL");
    expect(screen.getByRole("heading", { name: "Состав" })).toBeInTheDocument();
    expect(screen.queryByText("Текущий состав в 1С")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Повторить весь заказ" })).not.toBeInTheDocument();
  });

  it("renders a confirmed-not-created attempt as a preserved-cart recovery state", async () => {
    mocks.get.mockResolvedValue({
      success: true,
      data: {
        ...summary,
        id: "944d1410-c695-4fc8-ac16-601d92b8115f",
        primaryLabel: "Заказ партнёра",
        statusLabel: "Статус уточняется",
        statusCode: "unknown",
        posted: false,
        portalSubmissionState: "confirmed_not_created",
        companyName: "IACUBOI VASILE",
        originType: "partner_platform",
        originLabel: null,
        lines: [{ productName: "Camera", sku: "400691", quantity: 4, unitPrice: "500,00 MDL", lineTotal: "2 000,00 MDL" }],
        timeline: [],
        portalSnapshot: null,
        documents: [],
      },
      errorCode: null,
      message: "",
    });

    render(await OrderDetailPage({
      params: Promise.resolve({ id: "944d1410-c695-4fc8-ac16-601d92b8115f" }),
    }));

    expect(screen.getByText("Заказ не был создан в 1С. Корзина сохранена — можно повторить отправку.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Вернуться в корзину" }))
      .toHaveAttribute("href", "/cabinet/cart");
    expect(screen.getByRole("heading", { name: "Состав сохранённой корзины" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Заказ принят" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Купить снова" })).not.toBeInTheDocument();
  });

  it("shows confirmed portal lines independently of the current price and without guessing VAT", async () => {
    mocks.get.mockResolvedValue({
      success: true,
      data: {
        ...summary, statusCode: "completed", originType: "partner_platform", portalSubmissionState: "confirmed_created",
        lines: [{ lineId: "line-1", productName: "Camera", sku: "400691", quantity: 2, unitPrice: "500,00 MDL",
          lineTotal: "1 000,00 MDL", current: { price: "610,00 MDL", stock: 4, status: "available", canRepeat: true, analogs: [] } }],
        timeline: [], portalSnapshot: null, documents: [],
      },
    });
    const { container } = render(await OrderDetailPage({ params: Promise.resolve({ id: summary.id }) }));
    expect(screen.getByRole("heading", { name: "Состав" })).toBeInTheDocument();
    expect(screen.getByText("Camera")).toBeInTheDocument();
    expect(container.querySelector("[data-historical-price]")).toHaveTextContent("500,00 MDL");
    expect(container.querySelector("[data-current-price]")).toHaveTextContent("610,00 MDL");
    expect(screen.queryByText(/НДС/)).toBeNull();
    expect(screen.getByRole("button", { name: "Повторить весь заказ" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: /Camera/ })).toBeEnabled();
  });

  it("retains the product search, date range and status in links to details and pagination", async () => {
    mocks.list.mockResolvedValue({ success: true, data: {
      orders: [{ ...summary, documentCount: 2 }], filter: "completed", search: "Q-21",
      from: "2026-07-01", to: "2026-07-10", page: 1, totalPages: 2, total: 26, freshness: summary.freshness,
    } });
    render(await OrdersPage({ searchParams: Promise.resolve({ query: "Q-21", from: "2026-07-01", to: "2026-07-10", status: "completed" }) }));
    const href = screen.getByRole("link", { name: /NSUU-001/ }).getAttribute("href")!;
    expect(new URL(href, "https://example.com").searchParams.get("back")).toBe("/cabinet/orders?status=completed&query=Q-21&from=2026-07-01&to=2026-07-10");
    expect(screen.getByRole("link", { name: /Документы/ })).toHaveAttribute("href", href + "#documents");
  });

  it("returns safe not-found behavior for an inaccessible deleted order", async () => {
    mocks.get.mockResolvedValue({ success: false, data: null, errorCode: "NOT_FOUND", message: "" });
    mocks.notFound.mockImplementation(() => { throw new Error("NEXT_NOT_FOUND"); });

    await expect(OrderDetailPage({ params: Promise.resolve({ id: summary.id }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
