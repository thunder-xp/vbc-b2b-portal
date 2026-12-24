import styles from "./ProductCard.module.css";
import type { ProductCommercialViewDto } from "../../pricing-inventory";
import { formatPartnerDate, getCatalogCopy, type PartnerLocale } from "../../partner-locale";

type StockView = Pick<NonNullable<ProductCommercialViewDto["stock"]>, "status" | "exactAvailableQuantity"> & {
  expectedArrival?: { expectedDate: string | null } | null;
};

export function ProductAvailabilityBlock({ strip, compact, locale = "ru", stock }: { strip?: boolean; compact?: boolean; locale?: PartnerLocale; stock?: ProductCommercialViewDto["stock"] | StockView | null }) {
  const tone = availabilityToneForStatus(stock?.status);
  const label = availabilityLabel(stock, locale);

  if (strip) return <div data-product-availability data-stock={stock?.status ?? "pending"} className={styles.stock}><span>{label}</span></div>;

  return (
    <div data-product-availability className={`flex min-w-0 items-center py-1.5 ${compact ? "max-w-[46%] shrink-0 gap-1 px-1.5" : "h-full gap-2 px-2"} ${tone.container}`}>
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${tone.indicator}`} />
      <span className={`${compact ? "whitespace-normal text-pretty [overflow-wrap:anywhere]" : "truncate whitespace-nowrap"} text-xs font-semibold leading-4 ${tone.text}`} title={label}>
        {label}
      </span>
    </div>
  );
}

function availabilityLabel(stock: StockView | null | undefined, locale: PartnerLocale): string {
  const copy = getCatalogCopy(locale);
  if (!stock) return copy.availabilityPending;
  const quantity = stock.exactAvailableQuantity;
  const unit = locale === "ro" ? "buc." : "шт.";
  switch (stock.status) {
    case "in_stock":
      return quantity === null ? copy.inStock : `${copy.inStock}: ${quantity} ${unit}`;
    case "low_stock":
      return quantity === null ? copy.lowStock : `${copy.remaining}: ${quantity} ${unit}`;
    case "expected": {
      const date = stock.expectedArrival?.expectedDate;
      return date
        ? `${copy.expectedArrival} · ${formatPartnerDate(date, locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`
        : copy.expectedArrival;
    }
    case "out_of_stock":
      return copy.outOfStock;
    default:
      return copy.availabilityPending;
  }
}

export function availabilityToneForStatus(status: StockView extends infer T ? T extends { status: infer S } ? S | undefined : undefined : undefined) {
  switch (status) {
    case "in_stock":
      return { container: "bg-emerald-50/60", indicator: "bg-emerald-600", text: "text-emerald-900" };
    case "low_stock":
      return { container: "bg-amber-50/60", indicator: "bg-amber-600", text: "text-amber-950" };
    case "expected":
      return { container: "bg-sky-50/60", indicator: "bg-sky-600", text: "text-sky-950" };
    case "out_of_stock":
      return { container: "bg-rose-50/60", indicator: "bg-rose-600", text: "text-rose-950" };
    default:
      return { container: "bg-zinc-50", indicator: "bg-zinc-500", text: "text-zinc-700" };
  }
}
