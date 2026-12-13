import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { WorkspaceHomeDto } from "../../services";
import { DashboardFulfilment } from "../DashboardFulfilment";
import { DashboardOverviewCards } from "../DashboardOverviewCards";

function dashboard(): WorkspaceHomeDto {
  const attentionItems = ["A", "B", "C"].map((id) => ({
    id, kind: "shipment_overdue", title: "Old text", consequence: "Old text",
    href: `/cabinet/orders/${id}`, occurredAt: "2026-09-01", sourceFingerprint: id,
    dismissPolicy: "until_source_change", severity: "warning", orderNumber: id,
    plannedDate: "2026-09-01", isTest: false, ctaLabel: "Old text",
  } as const));
  return {
    capabilities: {
      navigation: [{ key: "orders", label: "Заказы", icon: "orders", href: "/cabinet/orders", availability: "available" }],
    },
    attentionItems,
    orderSummary: {
      active: 3, confirmed: 1, attention: 2, portalProcessing: 0,
      recent: [{
        id: "1", number: "NS-1", statusCode: "open", href: "/cabinet/orders/1",
        date: "2026-09-03", plannedDate: null, positionCount: 4, isTest: true, formattedTotal: "22,00 USD",
      }],
    },
    shipmentSummary: {
      overdue: 0, today: 0, nextThreeDays: 1, later: 0,
      items: [{
        id: "2", orderNumber: "NS-2", statusCode: "preorder", href: "/cabinet/orders/2",
        plannedDate: "2026-09-05", positionCount: 3, totalUnits: 12, isTest: false, pendingDateChange: true,
      }],
    },
  } as WorkspaceHomeDto;
}

describe("dashboard attention and fulfilment", () => {
  it("respects order and reservation capabilities independently", () => {
    const data = dashboard();
    const { container, rerender } = render(<DashboardFulfilment locale="ro" workspace={data} />);
    expect(screen.queryByRole("link", { name: "Toate livrările" })).toBeNull();
    expect(screen.getByRole("link", { name: /NS-1/ })).toHaveTextContent("Confirmată");
    expect(screen.getByRole("link", { name: /NS-1/ })).toHaveTextContent("22,00 USD");
    expect(screen.getByRole("link", { name: /NS-2/ })).toHaveTextContent("reprogramarea este în curs de examinare");
    expect(screen.getByRole("link", { name: /NS-2/ })).toHaveAttribute("href", "/cabinet/orders/2");
    data.capabilities.navigation.push({ key: "reservations", icon: "reservations", label: "Резервы", href: "/cabinet/reservation-requests", availability: "available" });
    rerender(<DashboardFulfilment locale="ru" workspace={data} />);
    expect(screen.getByRole("link", { name: "Все отгрузки" })).toHaveAttribute("href", "/cabinet/reservation-requests");
    data.capabilities.navigation = [];
    rerender(<DashboardFulfilment locale="ru" workspace={data} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("orders attention by the service response, exposes the rest on demand and omits inaccessible destinations", () => {
    const data = dashboard();
    const { container, rerender } = render(<DashboardOverviewCards locale="ro" workspace={data} />);
    const links = screen.getAllByRole("link", { name: "Deschide comanda", hidden: true });
    expect(links.map((link) => link.getAttribute("href"))).toEqual(data.attentionItems.map((item) => item.href));
    expect(links[2].closest("details")).not.toHaveAttribute("open");
    expect(container).not.toHaveTextContent("Old text");
    expect(container).toHaveTextContent("Livrarea comenzii A este întârziată");
    data.capabilities.navigation = [];
    rerender(<DashboardOverviewCards locale="ro" workspace={data} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(container).not.toHaveTextContent("Livrarea comenzii");
  });
});
