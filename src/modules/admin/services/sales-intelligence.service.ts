import "server-only";
import { display, type Display } from "../sales-labels";
import type {
  Fact,
  Match,
  Snapshot,
} from "../repositories/supabase/sales-intelligence.repository";
import type {
  SalesReport,
  Value,
  Segment,
  Comparison,
  Locale,
  Reconciliation,
  PartnerRow,
} from "../types/sales-intelligence";
import { shift, type salesPeriod } from "./sales-period";

type Range = ReturnType<typeof salesPeriod>;
const ratio = (a: Value, b: Value) => (a === null || !b ? null : a / b);
const pct = (a: Value, b: Value) => {
  const v = ratio(a, b);
  return v === null ? null : 100 * v;
};
const sum = (values: Value[]) =>
  values.some((v) => v === null)
    ? null
    : values.reduce<number>((s, n) => s + Math.round(n! * 10000), 0) / 10000;
function compare(current: Value, previous: Value, points = false): Comparison {
  const delta =
    current === null || previous === null ? null : current - previous;
  return { current, previous, change: points ? delta : pct(delta, previous) };
}
function stats(rows: Fact[]) {
  const buyers = rows
    .filter((x) => x.orders > 0)
    .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0));
  const orders = rows.reduce((n, x) => n + x.orders, 0);
  const amount = sum(buyers.map((x) => x.amount));
  const active = rows.filter((x) => x.active).length;
  const share = (a: number, b?: number) =>
    pct(sum(buyers.slice(a, b).map((x) => x.amount)), amount);
  return {
    orders,
    amount,
    active,
    buyers: buyers.length,
    conversion: pct(buyers.length, active),
    viewed: rows.filter((x) => x.viewed).length,
    repeat: buyers.filter((x) => x.orders >= 2).length,
    average: ratio(amount, orders),
    frequency: ratio(orders, buyers.length),
    largest: share(0, 1),
    concentration: {
      first: share(0, 1),
      next: share(1, 3),
      others: share(3),
      top: share(0, 3),
    },
    cart: rows.filter((x) => x.cart).length || null,
    checkout: rows.filter((x) => x.checkout).length || null,
  };
}
function cohort(rows: Fact[], days: number) {
  const window = days * 86400;
  const eligible = rows.filter(
    (x) => x.observed !== null && x.observed >= window,
  );
  const buyers = eligible.filter(
    (x) => x.elapsed !== null && x.elapsed >= 0 && x.elapsed < window,
  ).length;
  return {
    eligible: eligible.length,
    buyers,
    percent: pct(buyers, eligible.length),
  };
}
function reconcile(
  snapshot: Snapshot,
  f: Display,
  companyNames: Map<string, string>,
): Reconciliation {
  const { matches, sync } = snapshot;
  const linked = matches.filter((m) => m.link !== "missing"),
    missing = matches.filter((m) => m.link === "missing");
  const invoices = matches.filter((m) => m.invoiced);
  const linkedAmount = linked.length ? sum(linked.map((x) => x.amount)) : null,
    historicalAmount = linked.length
      ? sum(linked.map((x) => x.history_amount))
      : null;
  const difference = (a: Value, b: Value) =>
    a === null || b === null ? null : Math.round((a - b) * 1e4) / 1e4;
  const diff = (x: Match) => difference(x.history_amount, x.amount);
  const differentOrders = linked.filter(
    (x) => diff(x) !== null && diff(x) !== 0,
  ).length;
  const incomplete =
    linkedAmount === null || historicalAmount === null || missing.length > 0;
  const { t, locale } = f;
  const platform = locale === "ru" ? "Новая B2B" : "B2B nou";
  const legacy = locale === "ru" ? "Старая B2B" : "B2B vechi";
  const source = (code: string | null) =>
    code === "partner_platform"
      ? platform
      : code === "legacy_b2b"
        ? legacy
        : code === "internal_1c"
          ? "1C"
          : t.unknown;
  const counts = new Map<string, number>();
  for (const m of linked)
    counts.set(source(m.technical), (counts.get(source(m.technical)) ?? 0) + 1);
  return {
    historyImport:
      sync === "completed"
        ? "succeeded"
        : sync === "failed"
          ? "failed"
          : sync === "running"
            ? "pending"
            : "unknown",
    status:
      sync === "failed"
        ? "critical"
        : !matches.length
          ? "unknown"
          : incomplete || differentOrders
            ? "partial"
            : "matched",
    materialMismatch: differentOrders > 0 ? true : incomplete ? null : false,
    linked: linked.length,
    linkedShare: pct(linked.length, matches.length),
    missing: missing.length,
    missingAmount: sum(missing.map((x) => x.amount)),
    invoiced: linked.length ? invoices.length : null,
    invoicedCompanies: linked.length
      ? new Set(invoices.map((x) => x.company_id)).size
      : null,
    direct: linked.filter((x) => x.link === "direct").length,
    additional: linked.filter((x) => x.link === "additional").length,
    technical: Array.from(counts, ([label, count]) => ({
      label,
      count,
      share: pct(count, linked.length),
    })),
    attributed: linked.length
      ? [{ label: platform, count: linked.length, share: 100 }]
      : [],
    linkedAmount,
    historicalAmount,
    difference: difference(historicalAmount, linkedAmount),
    differentOrders:
      linkedAmount === null || historicalAmount === null
        ? null
        : differentOrders,
    // A delivery note does not prove net shipments after returns.
    netShipments: null,
    diagnostics: matches.map((m, i) => ({
      id: String(i),
      order: m.num,
      company: companyNames.get(m.company_id) ?? "—",
      technical: m.technical ? source(m.technical) : null,
      attribution: m.link === "missing" ? null : platform,
      difference: diff(m),
      reason:
        m.link === "missing"
          ? t.unmatched
          : m.link === "direct"
            ? t.direct
            : t.additional,
    })),
  };
}

export function salesReport(
  snapshot: Snapshot,
  range: Range,
  locale: Locale,
): SalesReport {
  const f = display(locale),
    { t } = f;
  const current = snapshot.facts.filter((x) => x.curr),
    previous = snapshot.facts.filter((x) => !x.curr);
  const old = new Map(previous.map((x) => [x.id, x]));
  const a = stats(current),
    b = stats(previous);
  if (
    a.orders !== snapshot.matches.length ||
    current.length !== previous.length
  )
    throw Error("Inconsistent sales snapshot");
  const counts: SalesReport["counts"] = {
    access: 0,
    active: 0,
    viewed: 0,
    buyers: 0,
    repeat: 0,
    history: 0,
    noHistory: 0,
    risk: 0,
    emptySearch: 0,
    cart: 0,
    noViews: 0,
    idle: 0,
    retained: 0,
    lost: 0,
    lostViewed: 0,
    lostIdle: 0,
    added: 0,
  };
  const momentum: Record<string, string> =
    locale === "ru"
      ? {
          growth: "Рост",
          stable: "Стабильно",
          slowing: "Замедление",
          attention_required: "Внимание",
          high_risk: "Высокий риск",
          recovered: "Восстановление",
          insufficient_history: "Мало данных",
        }
      : {
          growth: "Creștere",
          stable: "Stabil",
          slowing: "Încetinire",
          attention_required: "Atenție",
          high_risk: "Risc ridicat",
          recovered: "Recuperare",
          insufficient_history: "Date insuficiente",
        };
  const partners: PartnerRow[] = current.map((x) => {
    const prior = old.get(x.id);
    if (!prior) throw Error("Missing comparison");
    const segments: Segment[] = [];
    function add(k: Segment) {
      segments.push(k);
      counts[k] = (counts[k] ?? 0) + 1;
    }
    add("access");
    if (x.active) add("active");
    if (x.viewed) add("viewed");
    if (x.orders) {
      add("buyers");
      add(prior.orders ? "retained" : "added");
      if (x.orders >= 2) add("repeat");
    } else {
      if (prior.orders) {
        add("lost");
        add(x.viewed ? "lostViewed" : "lostIdle");
      }
      if (x.viewed) {
        if (x.completed) add("history");
        else {
          add("noHistory");
          if (x.momentum === "slowing" || x.momentum === "high_risk")
            add("risk");
          if (x.gap) add("emptySearch");
          if (x.cart) add("cart");
        }
      } else add(x.active ? "noViews" : "idle");
    }
    return {
      id: x.id,
      name: x.name,
      manager: x.manager,
      previousOrders: prior.orders,
      orders: x.orders,
      amount: x.amount,
      share: pct(x.amount, a.amount),
      change: compare(x.amount, prior.amount).change,
      momentum: x.momentum ? (momentum[x.momentum] ?? null) : null,
      segments,
      details: [
        { label: t.previousOrders, value: f.num(prior.orders) },
        { label: t.currentOrders, value: f.num(x.orders) },
        { label: t.amount, value: f.mdl(x.amount) },
        { label: t.previous, value: f.mdl(prior.amount) },
        { label: t.share, value: f.pct(pct(x.amount, a.amount)) },
        { label: t.history, value: f.num(x.completed) },
      ],
    };
  });
  const byDate = new Map(snapshot.days.map((day) => [day.day, day]));
  const point = (date: string) => {
    const row = byDate.get(date);
    return row
      ? { date, orders: row.orders, amount: row.amount }
      : { date, orders: 0, amount: 0 };
  };
  const days: SalesReport["days"] = [];
  for (let date = range.from; date <= range.to; date = shift(date, 1))
    days.push({
      current: point(date),
      previous: point(shift(snapshot.previousFrom, days.length)),
    });
  const metrics = {
    amount: compare(a.amount, b.amount),
    orders: compare(a.orders, b.orders),
    buyers: compare(a.buyers, b.buyers),
    conversion: compare(a.conversion, b.conversion, true),
    average: compare(a.average, b.average),
    frequency: compare(a.frequency, b.frequency),
    largest: compare(a.largest, b.largest, true),
  };
  const shares = (n: number) => ({
    active: pct(a.active, n),
    viewed: pct(a.viewed, n),
    buyers: pct(a.buyers, n),
    repeat: pct(a.repeat, n),
  });
  const cohorts = ([1, 7, 30] as const)
    .map((window) => ({
      window,
      current: cohort(current, window),
      previous: cohort(previous, window),
    }))
    .filter(
      (c) => c.window !== 30 || c.current.eligible || c.previous.eligible,
    );
  return {
    period: range.period,
    current: { from: range.from, to: range.to },
    previous: { from: snapshot.previousFrom, to: snapshot.previousTo },
    asOf: snapshot.asOf,
    metrics,
    days,
    counts,
    reachShare: {
      access: pct(current.length, current.length),
      ...shares(current.length),
    },
    conversionShare: shares(a.active),
    concentration: a.concentration,
    cohorts,
    events: {
      active: compare(a.active, b.active),
      viewed: compare(a.viewed, b.viewed),
      cart: compare(a.cart, b.cart),
      checkout: compare(a.checkout, b.checkout),
      confirmed: metrics.buyers,
      repeat: compare(a.repeat, b.repeat),
    },
    partialTelemetry: [a.cart, b.cart, a.checkout, b.checkout].includes(null),
    retention: pct(counts.retained, b.buyers),
    partners,
    reconciliation: reconcile(
      snapshot,
      f,
      new Map(current.map((x) => [x.id, x.name])),
    ),
  };
}
