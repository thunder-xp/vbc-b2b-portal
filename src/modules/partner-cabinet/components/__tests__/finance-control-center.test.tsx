import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { FinanceControl } from "../../../finance/types";
import { FinanceControlCenter } from "../FinanceControlCenter";

const row: FinanceControl["currencies"][number] = {
  currency: "MDL", debt: 5100, advance: 0, overdue: 720, contractCount: 2,
  nextPaymentAmount: 720, nextPaymentDueDate: "2026-12-15",
  limit: 25000, used: 6250, available: 18750, utilizationPercent: 25, overLimit: false,
};
const control: FinanceControl = {
  state: "synchronized_nonzero", synchronizedAt: "2026-12-13T08:00:00Z",
  stale: false, incomplete: false, creditConfirmed: true, currencies: [row],
};

describe("Contract finance in the workspace", () => {
  it("shows the approved settlement limit separately from debt, with an accessible utilization meter", () => {
    render(<FinanceControlCenter control={control} guidance={null} locale="ru" />);
    expect(screen.getByRole("progressbar", { name: "Использовано · MDL" })).toHaveValue(25);
    expect(screen.getByText(/25\s000,00\sMDL/)).toBeInTheDocument();
    expect(screen.getByText(/18\s750,00\sMDL/)).toBeInTheDocument();
    expect(screen.getByText(/5\s100,00\sMDL/)).toBeInTheDocument();
    expect(screen.getByText(/Договоров с лимитом · 2/)).toBeInTheDocument();
    expect(screen.getByText(/Платёж · 15/)).toBeInTheDocument();
    expect(screen.getByText(/Есть просроченный платёж/)).toBeInTheDocument();
    expect(screen.queryByText("Аванс")).toBeNull();
  });

  it("does not disguise an overrun or net other currencies against it", () => {
    const currencies = [
      { ...row, currency: "EUR", overLimit: true, used: 27000, available: 0, utilizationPercent: 108 },
      { ...row, currency: "USD", advance: 500, debt: 0, overdue: 0, nextPaymentAmount: null, nextPaymentDueDate: null },
    ];
    const { container } = render(<FinanceControlCenter control={{ ...control, currencies }} guidance={null} locale="ro" />);
    const euro = within(container.querySelector<HTMLElement>('[data-credit-currency="EUR"]')!);
    expect(euro.getByText("108%")).toBeInTheDocument();
    expect(euro.getByText(/Limită contractuală depășită/)).toBeInTheDocument();
    expect(euro.queryByText(/USD/)).toBeNull();
    expect(screen.getByText(/500,00\sUSD/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/[а-яА-Я]/);
  });

  it("shows a consolidated MDL approval without converting foreign debts or implying available credit", () => {
    const currencies = [row, {
      ...row, currency: "EUR", limitCurrency: "MDL", contractCount: 1, limit: 8000, debt: 125,
      overdue: 0, used: null, available: null, utilizationPercent: null,
      nextPaymentDueDate: null, nextPaymentAmount: null,
    }];
    const { container } = render(<FinanceControlCenter control={{ ...control, currencies,
      approvedCredit: { currency: "MDL", limit: 33000, contractCount: 3 } }} guidance={null} locale="ru" />);
    const combined = container.querySelector("[data-approved-credit]");
    expect(combined).toHaveTextContent(/33\s000,00\sMDL/);
    expect(combined).toHaveTextContent(/Договоров с лимитом · 3/);
    const euro = container.querySelector('[data-credit-currency="EUR"]')!;
    expect(euro).toHaveTextContent(/8\s000,00\sMDL/);
    expect(euro).toHaveTextContent(/125,00\s€/);
    expect(euro).toHaveTextContent("Остаток не рассчитан");
    expect(euro.querySelector("progress")).toBeNull();
  });

  it("preserves the sync time and displays missing stale figures without inventing zeroes", () => {
    const currencies = [{ ...row, debt: null, advance: null, overdue: null, used: null, available: null,
      utilizationPercent: null, nextPaymentAmount: null, nextPaymentDueDate: null, limit: null }];
    const guidance = {
      days: 120 as const, state: "unavailable" as const, fresh: false, nextDueDate: null,
      totals: [{ currency: "MDL", overdue: null, outstanding: null }],
      calendar: { startDate: "2026-12-01", endDate: "2026-12-31", today: "2026-12-15",
        todayPosition: 50, amountScaleMaximum: 0, axisLabels: [] },
      paymentGraph: [], periods: [],
    };
    const { container } = render(<FinanceControlCenter control={{ ...control, currencies,
      state: "failed_with_snapshot", stale: true }} guidance={guidance} locale="ru" />);
    const updated = container.querySelector("time");
    expect(updated).toHaveAttribute("datetime", control.synchronizedAt);
    expect(updated).toHaveTextContent("10:00");
    expect(container.querySelectorAll("[data-finance-currency] dd")).toHaveLength(2);
    container.querySelectorAll("[data-finance-currency] dd").forEach((cell) => expect(cell).toHaveTextContent("—"));
    expect(container.textContent).not.toMatch(/0,00|0%|Лимит не установлен|В выбранном периоде платежей нет/);
  });

  it("does not convert unverified usage, limits, or payment dates to zero", () => {
    const currencies = [{ ...row, limit: null, used: null, available: null, utilizationPercent: null,
      contractCount: null, nextPaymentAmount: null, nextPaymentDueDate: null }];
    render(<FinanceControlCenter control={{ ...control, currencies, incomplete: true, creditConfirmed: false }} guidance={null} locale="ru" />);
    expect(screen.getByRole("status")).toHaveTextContent(/Лимиты не подтверждены/);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText(/Остаток лимита|Договоров с лимитом|Платёж ·/)).toBeNull();
    expect(screen.getByText(/5\s100,00\sMDL/)).toBeInTheDocument();
  });
});
