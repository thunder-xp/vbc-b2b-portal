import { describe, it, expect } from "vitest";
import { salesAccess, salesPath } from "../../sales-access";
import { buildAdminNavigation } from "../../navigation/admin-navigation";
import type {
  Snapshot,
  Fact,
} from "../../repositories/supabase/sales-intelligence.repository";
import { salesReport } from "../sales-intelligence.service";
import { salesPeriod } from "../sales-period";
import { reconciliationTone } from "../../types/sales-intelligence";
import { series } from "../../components/sales-intelligence/Trend";

const range = salesPeriod({}, new Date("2026-12-23T22:10:00Z"));
function row(id: string, patch: Partial<Fact>): Fact {
  return {
    id,
    name: "QA " + id,
    manager: null,
    momentum: null,
    curr: true,
    active: true,
    viewed: true,
    cart: false,
    gap: false,
    checkout: false,
    completed: 0,
    orders: 0,
    amount: 0,
    observed: 86400,
    elapsed: null,
    ...patch,
  };
}
function snapshot(): Snapshot {
  const facts = [
    row("a", { orders: 1, amount: 11.5, elapsed: 100 }),
    row("b", { momentum: "high_risk", gap: true, cart: true }),
    row("c", { completed: 1, momentum: "slowing" }),
    row("d", { observed: 86000 }),
  ];
  return {
    asOf: "2026-12-24T00:00:00Z",
    previousFrom: "2026-10-25",
    previousTo: "2026-11-23",
    sync: "completed",
    facts: [
      ...facts,
      ...facts.map((f) =>
        row(f.id, {
          curr: false,
          orders: f.id === "b" ? 1 : 0,
          amount: f.id === "b" ? 5 : 0,
        }),
      ),
    ],
    matches: [
      {
        company_id: "a",
        num: "QA",
        technical: "legacy_b2b",
        link: "additional",
        amount: 11.5,
        history_amount: 11.5,
        invoiced: true,
      },
    ],
    days: [
      { day: "2026-12-01", amount: 11.5, orders: 1 },
      { day: "2026-11-01", amount: 5, orders: 1 },
    ],
  };
}
describe("B2B Sales Intelligence", () => {
  it("takes complete local calendar days, including leap day and DST boundaries", () => {
    expect(range).toEqual({
      from: "2026-11-24",
      to: "2026-12-23",
      period: "30",
    });
    expect(
      salesPeriod({ period: "lastMonth" }, new Date("2024-03-15")),
    ).toMatchObject({ from: "2024-02-01", to: "2024-02-29" });
    expect(
      salesPeriod({ period: "7" }, new Date("2026-03-29T21:15:00Z")),
    ).toMatchObject({ from: "2026-03-23", to: "2026-03-29" });
    expect(
      salesPeriod({ period: "custom", from: "2024-01-01", to: "2026-01-01" })
        .period,
    ).toBe("30");
  });
  it("requires platform admin plus every grant, including for navigation", () => {
    const rights = [
      "admin.analytics.view",
      "admin.orders.view",
      "admin.companies.view",
      "admin.finance.view",
    ];
    const visible = (platform: boolean, p: string[]) =>
      buildAdminNavigation(p, platform).some((g) =>
        g.items.some((i) => i.href === salesPath),
      );
    expect(visible(true, rights)).toBe(true);
    expect(visible(false, rights)).toBe(false);
    for (const dropped of rights) {
      const limited = rights.filter((p) => p !== dropped);
      expect(salesAccess(true, limited)).toBe(false);
      expect(visible(true, limited)).toBe(false);
    }
  });
  it("keeps the import label separate from attributable sales and never claims revenue", () => {
    const r = salesReport(snapshot(), range, "ru");
    expect(r.reconciliation.technical[0].label).toBe("Старая B2B");
    expect(r.reconciliation.attributed[0].label).toBe("Новая B2B");
    expect(r.reconciliation.netShipments).toBeNull();
    expect(reconciliationTone(r)).toBe("matched");
    r.reconciliation.historyImport = "failed";
    expect(reconciliationTone(r)).toBe("critical");
  });
  it("keeps risk inside lost demand and computes retention by identity", () => {
    const r = salesReport(snapshot(), range, "ro");
    expect(r.counts).toMatchObject({
      history: 1,
      noHistory: 2,
      risk: 1,
      emptySearch: 1,
      cart: 1,
      retained: 0,
      lost: 1,
      added: 1,
    });
    expect(r.retention).toBe(0);
    expect(r.metrics.conversion.current).toBe(25);
    expect(r.events.checkout.current).toBeNull();
    expect(r.partialTelemetry).toBe(true);
    expect(r.cohorts[0].current).toMatchObject({ eligible: 3, buyers: 1 });
    expect(r.cohorts[1].current.percent).toBeNull();
    expect(r.cohorts).toHaveLength(2);
    expect(r.concentration.top).toBe(100);
  });
  it("never counts purchases before first view and only matures complete windows", () => {
    const data = snapshot();
    data.facts[0].elapsed = -100;
    data.facts[0].observed = 30 * 86400;
    const report = salesReport(data, range, "ru");
    expect(report.cohorts.at(-1)).toMatchObject({
      window: 30,
      current: { eligible: 1, buyers: 0 },
    });
  });
  it("does not turn a missing amount or an incomplete match into zero", () => {
    const data = snapshot();
    data.facts[0].amount = null;
    data.matches[0].link = "missing";
    data.matches[0].history_amount = null;
    const r = salesReport(data, range, "ru");
    expect(r.metrics.amount.current).toBeNull();
    expect(r.metrics.amount.change).toBeNull();
    expect(r.reconciliation.difference).toBeNull();
    expect(reconciliationTone(r)).toBe("partial");
  });
  it("aligns ordinal days and preserves gaps in both line and cumulative plots", () => {
    const r = salesReport(snapshot(), range, "ru");
    expect(r.days).toHaveLength(30);
    expect(r.days[0].previous?.date).toBe("2026-10-25");
    if (r.days[1].current) r.days[1].current.amount = null;
    expect(series(r.days, "amount", true).lines).toHaveLength(2);
    expect(series(r.days, "amount", false).current.at(-1)).toBeNull();
    expect(series(r.days, "orders", false).current.at(-1)).toBe(1);
  });
});
