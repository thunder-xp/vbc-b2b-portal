import { ArrowRight, ChevronRight, Truck } from "lucide-react";
import {
  formatPartnerDate,
  formatPartnerRelativeDate,
  getOrdersCopy,
  orderStatusLabel,
  partnerText,
  type PartnerLocale,
} from "../../partner-locale";
import { compactActionClassName } from "../../platform-ui/action-styles";
import type { WorkspaceHomeDto } from "../services";
import { DashboardTrackedLink } from "./DashboardTrackedLink";
import { partnerNavigationIcons } from "./partner-navigation-icons";

export function DashboardFulfilment({ locale, workspace }: { locale: PartnerLocale; workspace: WorkspaceHomeDto }) {
  const navigation = workspace.capabilities.navigation.filter((item) => item.availability === "available");
  const orders = navigation.find((item) => item.key === "orders")?.href;
  if (!orders) return null;
  const reservations = navigation.find((item) => item.key === "reservations")?.href;
  return (
    <div className="min-w-0 divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white px-4" data-dashboard-section="fulfilment">
      <OrdersSection href={orders} locale={locale} summary={workspace.orderSummary} />
      <ShipmentsSection href={reservations} locale={locale} summary={workspace.shipmentSummary} />
    </div>
  );
}

function OrdersSection({ href, locale, summary }: {
  href: string;
  locale: PartnerLocale;
  summary: WorkspaceHomeDto["orderSummary"];
}) {
  const Icon = partnerNavigationIcons.orders;
  const copy = getOrdersCopy(locale);
  return (
    <section aria-labelledby="dashboard-orders" className="py-3" data-dashboard-overview-card="orders">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-950" id="dashboard-orders">
          <Icon aria-hidden="true" className="size-5 shrink-0 text-emerald-700" />{partnerText(locale, "dashboard.orders")}
        </h2>
        <DashboardTrackedLink className={compactActionClassName.textLink} dataActionLevel="text-link" eventName="dashboard_order_opened" href={href} sourceSurface="dashboard_orders">
          {partnerText(locale, "dashboard.allOrders")}<ArrowRight aria-hidden="true" className="size-3.5" />
        </DashboardTrackedLink>
      </div>
      {summary.recent.length || summary.active || summary.confirmed || summary.attention || summary.portalProcessing ? (
        <>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-zinc-50 p-2">
            <Metric label={partnerText(locale, "dashboard.active")} value={summary.active} />
            <Metric label={partnerText(locale, "dashboard.confirmed")} value={summary.confirmed} />
            <Metric label={partnerText(locale, "dashboard.needsAttention")} value={summary.attention} />
            <Metric label={partnerText(locale, "dashboard.processing")} value={summary.portalProcessing} />
          </dl>
          <ul className="mt-1 divide-y divide-zinc-100">
            {summary.recent.slice(0, 2).map((order) => (
              <li key={order.id}>
                <DashboardTrackedLink className={rowClass} eventName="dashboard_order_opened" href={order.href} sourceSurface="dashboard_orders">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-x-2 text-sm font-semibold text-zinc-950">
                      <span>{order.number || partnerText(locale, "dashboard.processing")}{order.isTest ? <TestBadge locale={locale} /> : null}</span>
                      {order.formattedTotal ? <span className="text-xs tabular-nums">{order.formattedTotal}</span> : null}
                    </span>
                    <span className="mt-1 block text-xs text-zinc-600">
                      {formatDate(order.date, locale)} · {orderStatusLabel(order.statusCode, copy)} · {order.positionCount} {partnerText(locale, "dashboard.positionsShort")}
                    </span>
                    {order.plannedDate ? (
                      <span className="mt-1 block text-xs text-zinc-600">{partnerText(locale, "dashboard.plannedShipment")} · {formatDate(order.plannedDate, locale)}</span>
                    ) : null}
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-emerald-700" />
                </DashboardTrackedLink>
              </li>
            ))}
          </ul>
        </>
      ) : <p className="mt-1 text-sm text-zinc-600">{partnerText(locale, "dashboard.noOrders")}</p>}
    </section>
  );
}

function ShipmentsSection({ href, locale, summary }: {
  href?: string | null;
  locale: PartnerLocale;
  summary: WorkspaceHomeDto["shipmentSummary"];
}) {
  const copy = getOrdersCopy(locale);
  return (
    <section aria-labelledby="dashboard-shipments" className="py-3" data-dashboard-overview-card="shipment">
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-950" id="dashboard-shipments">
          <Truck aria-hidden="true" className="size-5 shrink-0 text-emerald-700" />{partnerText(locale, "dashboard.shipments")}
        </h2>
        {href ? (
          <DashboardTrackedLink className={compactActionClassName.textLink} dataActionLevel="text-link" eventName="dashboard_shipment_opened" href={href} sourceSurface="dashboard_shipments">
            {partnerText(locale, "dashboard.allShipments")}<ArrowRight aria-hidden="true" className="size-3.5" />
          </DashboardTrackedLink>
        ) : null}
      </div>
      {summary.items.length || summary.overdue || summary.today || summary.nextThreeDays || summary.later ? (
        <>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-zinc-50 p-2">
            <Metric label={partnerText(locale, "dashboard.overdue")} value={summary.overdue} />
            <Metric label={partnerText(locale, "dashboard.today")} value={summary.today} />
            <Metric label={partnerText(locale, "dashboard.threeDays")} value={summary.nextThreeDays} />
            <Metric label={partnerText(locale, "dashboard.later")} value={summary.later} />
          </dl>
          <ul className="mt-1 divide-y divide-zinc-100">
            {summary.items.slice(0, 2).map((shipment) => (
              <li key={shipment.id}>
                <DashboardTrackedLink className={rowClass} eventName="dashboard_shipment_opened" href={shipment.href} sourceSurface="dashboard_shipments">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-x-2 text-sm font-semibold text-zinc-950">
                      <span data-overview-primary>{formatDate(shipment.plannedDate, locale)}</span>
                      <span className="text-xs text-zinc-600" data-overview-secondary>{shipment.orderNumber}{shipment.isTest ? <TestBadge locale={locale} /> : null}</span>
                    </span>
                    <span className="mt-1 block text-xs text-zinc-600">
                      {formatPartnerRelativeDate(shipment.plannedDate, locale)} · {orderStatusLabel(shipment.statusCode, copy)} · {shipment.positionCount} {partnerText(locale, "dashboard.positionsShort")} · {shipment.totalUnits} {partnerText(locale, "dashboard.unitsShort")}
                    </span>
                    {shipment.pendingDateChange ? <span className="mt-1 block text-xs text-amber-800">{partnerText(locale, "dashboard.dateChangePending")}</span> : null}
                  </span>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-emerald-700" />
                </DashboardTrackedLink>
              </li>
            ))}
          </ul>
        </>
      ) : <p className="mt-1 text-sm text-zinc-600">{partnerText(locale, "dashboard.noShipments")}</p>}
    </section>
  );
}

const rowClass = "flex min-h-11 items-center gap-1 rounded-md py-2 [overflow-wrap:anywhere] hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-emerald-500";

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-1 text-xs">
      <dt className="text-zinc-600 [overflow-wrap:anywhere]">{label}</dt>
      <dd className="font-semibold tabular-nums text-zinc-950" data-overview-primary>{value}</dd>
    </div>
  );
}

function TestBadge({ locale }: { locale: PartnerLocale }) {
  return <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-900">{partnerText(locale, "dashboard.test")}</span>;
}

function formatDate(value: string, locale: PartnerLocale) {
  return Number.isFinite(Date.parse(value))
    ? formatPartnerDate(value, locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    : partnerText(locale, "dashboard.datePending");
}
