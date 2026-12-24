// Display contract. Only authorized, scoped data may cross the server/client boundary.
export type Locale = "ru" | "ro";
export type Value = number | null;
export type Comparison = { current: Value; previous: Value; change: Value };
export type Measure = "amount" | "orders";
export type SeriesDay = { date: string; amount: Value; orders: Value };
export type DayPair = { current: SeriesDay | null; previous: SeriesDay | null };
export const periods = [
  "7",
  "14",
  "30",
  "today",
  "yesterday",
  "90",
  "month",
  "lastMonth",
  "custom",
] as const;
export type Period = (typeof periods)[number];
export const tabs = [
  "overview",
  "conversion",
  "partners",
  "retention",
  "reconciliation",
] as const;
export type Tab = (typeof tabs)[number];
export const reach = [
  "access",
  "active",
  "viewed",
  "buyers",
  "repeat",
] as const;
export const demand = ["history", "noHistory", "risk"] as const;
export const stages = [
  "active",
  "viewed",
  "cart",
  "checkout",
  "confirmed",
  "repeat",
] as const;
export type Segment =
  | (typeof reach)[number]
  | (typeof demand)[number]
  | "emptySearch"
  | "cart"
  | "noViews"
  | "idle"
  | "retained"
  | "lost"
  | "lostViewed"
  | "lostIdle"
  | "added";
export type PartnerRow = {
  id: string;
  name: string;
  manager: string | null;
  previousOrders: Value;
  orders: Value;
  amount: Value;
  share: Value;
  change: Value;
  momentum: string | null;
  segments: Segment[];
  // Localized and redacted on the server for this viewer.
  details: { label: string; value: string | null }[];
};
type Cohort = { eligible: Value; buyers: Value; percent: Value };
export type Reconciliation = {
  status: "matched" | "partial" | "critical" | "unknown";
  historyImport: "succeeded" | "failed" | "pending" | "unknown";
  materialMismatch: boolean | null;
  linked: Value;
  linkedShare: Value;
  missing: Value;
  missingAmount: Value;
  invoiced: Value;
  invoicedCompanies: Value;
  direct: Value;
  additional: Value;
  technical: { label: string; count: Value; share: Value }[];
  attributed: { label: string; count: Value; share: Value }[];
  linkedAmount: Value;
  historicalAmount: Value;
  difference: Value;
  differentOrders: Value;
  netShipments: Value;
  diagnostics:
    | {
        id: string;
        order: string;
        company: string;
        technical: string | null;
        attribution: string | null;
        difference: Value;
        reason: string;
      }[]
    | null;
};
export type SalesReport = {
  period: Period;
  current: { from: string; to: string };
  previous: { from: string; to: string };
  asOf: string;
  metrics: Record<
    Measure | "buyers" | "conversion" | "average" | "frequency" | "largest",
    Comparison
  >;
  days: DayPair[];
  counts: Record<Segment, Value>;
  reachShare: Record<(typeof reach)[number], Value>;
  conversionShare: Record<Exclude<(typeof reach)[number], "access">, Value>;
  concentration: { first: Value; next: Value; others: Value; top: Value };
  cohorts: { window: 1 | 7 | 30; current: Cohort; previous: Cohort }[];
  events: Record<(typeof stages)[number], Comparison>;
  partialTelemetry: boolean;
  retention: Value;
  // A null collection denotes unavailable or restricted drill-down, never an empty result.
  partners: PartnerRow[] | null;
  reconciliation: Reconciliation;
};

export function reconciliationTone(report: SalesReport) {
  const r = report.reconciliation;
  if (r.historyImport === "failed" || r.status === "critical")
    return "critical";
  if (
    r.materialMismatch ||
    r.status === "partial" ||
    r.historyImport === "pending" ||
    (r.missing ?? 0) > 0
  )
    return "partial";
  if (
    r.status !== "matched" ||
    r.historyImport !== "succeeded" ||
    r.materialMismatch !== false ||
    r.missing !== 0 ||
    !r.linked ||
    r.linked !== report.metrics.orders.current
  )
    return "unknown";
  return "matched";
}
