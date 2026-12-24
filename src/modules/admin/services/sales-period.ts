import { periods, type Period } from "../types/sales-intelligence";

export function shift(date: string, n: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function valid(value: string | undefined): value is string {
  return (
    !!value &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    shift(value, 0) === value
  );
}
export function salesPeriod(
  input: { period?: string; from?: string; to?: string },
  now = new Date(),
) {
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Chisinau",
  }).format(now);
  const period: Period = periods.find((p) => p === input.period) ?? "30";
  const yesterday = shift(today, -1),
    first = today.slice(0, 8) + "01";
  if (
    period === "custom" &&
    valid(input.from) &&
    valid(input.to) &&
    input.from <= input.to &&
    input.to <= today &&
    input.from >= shift(input.to, -365)
  )
    return { period, from: input.from, to: input.to };
  if (period === "today" || period === "yesterday") {
    const day = period === "today" ? today : yesterday;
    return { period, from: day, to: day };
  }
  if (period === "month") return { period, from: first, to: today };
  if (period === "lastMonth") {
    const to = shift(first, -1);
    return { period, from: to.slice(0, 8) + "01", to };
  }
  const safe: Period = period === "custom" ? "30" : period;
  return { period: safe, from: shift(today, -Number(safe)), to: yesterday };
}
