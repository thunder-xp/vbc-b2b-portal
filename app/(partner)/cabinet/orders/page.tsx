import Link from "next/link";
import { purchaseHistoryCopy } from "@/src/modules/partner-locale/purchase-history-copy";

import { withRoutePerformance } from "@/src/lib/performance/request-diagnostics";
import { BehaviorViewEvent } from "@/src/modules/behavior-analytics/components";
import { listPartnerOrderHistoryAction } from "@/src/modules/orders/actions/order-history-list.actions";
import { OrderDetailIntentLink } from "@/src/modules/orders/components/OrderDetailIntentLink";
import { OrderHistoryRefreshButton } from "@/src/modules/orders/components/OrderHistoryRefreshButton";
import { NumberedPagination } from "@/src/modules/platform-ui";
import { PartnerFeedback } from "@/src/modules/partner-cabinet/components";
import {
  formatPartnerDate,
  formatPartnerRelativeAge,
  getOrdersCopy,
  orderStatusLabel,
} from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";

const FILTERS = ["all", "processing", "open", "preorder", "test", "completed"] as const;

type OrdersPageProps = {
  searchParams: Promise<{
    from?: string;
    to?: string;
    status?: string | string[];
    query?: string | string[];
    page?: string | string[];
  }>;
};

export default async function OrdersPage({ searchParams }: OrdersPageProps) {
  return withRoutePerformance("orders", () => renderOrdersPage({ searchParams }));
}

async function renderOrdersPage({ searchParams }: OrdersPageProps) {
  const [params, locale] = await Promise.all([
    searchParams,
    getPartnerLocale(),
  ]);
  const copy = getOrdersCopy(locale);
  const labels = purchaseHistoryCopy(locale);
  const filters = FILTERS.map(
    (value) =>
      [
        value,
        (
          {
            all: copy.all,
            processing: copy.active,
            open: copy.confirmed,
            preorder: copy.readyToShip,
            test: copy.needsClarification,
            completed: copy.completed,
          } as const
        )[value],
      ] as const,
  );
  const status = scalar(params.status);
  const query = scalar(params.query);
  const page = scalar(params.page);
  const result = await listPartnerOrderHistoryAction({
    filter: status,
    search: query,
    from: scalar(params.from),
    to: scalar(params.to),
    page,
  });
  if (!result.success) {
    return <PartnerFeedback kind="error">{copy.loadError}</PartnerFeedback>;
  }

  const { from, to, search, filter, page: current } = result.data;
  function linkFor(status: string, page = 1) {
    const url = new URLSearchParams();
    if (status !== "all") url.set("status", status);
    if (search) url.set("query", search);
    if (from) url.set("from", from);
    if (to) url.set("to", to);
    if (page > 1) url.set("page", String(page));
    return url.size ? "/cabinet/orders?" + url.toString() : "/cabinet/orders";
  }
  const context = linkFor(filter, current);
  const back = context.includes("?") ? "?back=" + encodeURIComponent(context) : "";
  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <BehaviorViewEvent
        dedupeKey={`orders:${result.data.filter}:${result.data.search}:${from}:${to}:${result.data.page}`}
        eventName="order_list_viewed"
        resultCount={result.data.orders.length}
        route="/cabinet/orders"
        sourceSurface="order_history"
      />
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between" data-partner-page-header>
        <div>
          <h1 className="text-2xl font-semibold">{copy.title}</h1>
          <p className="mt-0.5 text-xs text-zinc-600" data-order-freshness>
            {result.data.freshness.updatedAt
              ? <>{copy.ordersUpdated} <time dateTime={result.data.freshness.updatedAt}>{formatPartnerRelativeAge(result.data.freshness.updatedAt, locale)}</time></>
              : copy.updateTimeUnknown}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link className="inline-flex min-h-11 items-center rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800" href="/cabinet/repeat-purchase" prefetch={false}>{labels.products}</Link>
          <OrderHistoryRefreshButton hasCachedOrders={result.data.total > 0} />
        </div>
      </header>

      {result.data.bootstrapState &&
      result.data.bootstrapState.status !== "succeeded" ? (
        <PartnerFeedback
          kind="warning"
          title={result.data.bootstrapState.status.startsWith("failed")
            ? copy.historyUpdating
            : copy.historySyncing}
        >
          {result.data.bootstrapState.status.startsWith("failed")
            ? copy.currentOrdersAvailable
            : copy.historyPending}
        </PartnerFeedback>
      ) : null}

      <div className="flex min-w-0 flex-col gap-3">
        <div
          className="flex min-w-0 flex-wrap gap-1.5"
          aria-label={copy.state}
          data-partner-tabs
        >
          {filters.map(([value, label]) => (
            <Link
              aria-current={result.data.filter === value ? "page" : undefined}
              className={
                result.data.filter === value
                  ? "whitespace-nowrap rounded-md bg-emerald-700 px-3 py-2 text-sm font-semibold text-white"
                  : "whitespace-nowrap rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
              }
              href={linkFor(value)}
              data-partner-tab
              key={value}
              prefetch={false}
            >
              {label}
            </Link>
          ))}
        </div>
        <form className="flex min-w-0 flex-wrap items-end gap-2" role="search" method="get" key={context}>
          <input name="status" type="hidden" value={result.data.filter} />
          <input
            className="h-11 min-w-0 flex-[1_1_16rem] rounded-md border border-zinc-300 bg-white px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
            defaultValue={result.data.search}
            name="query"
            placeholder={labels.search}
            aria-label={labels.search}
            maxLength={100}
            type="search"
          />
          {(["from", "to"] as const).map((key) => (
            <label key={key} className="min-w-0 flex-[1_1_7.5rem] text-xs font-medium text-zinc-600 lg:max-w-44">
              {labels[key]}
              <input name={key} type="date" className="mt-1 block h-11 w-full min-w-0 rounded-md border border-zinc-300 bg-white px-2 text-sm text-zinc-900" defaultValue={result.data[key]} />
            </label>
          ))}
          <button
            className="h-11 rounded-md bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800"
            type="submit"
          >
            {copy.search}
          </button>
          {back && <Link className="inline-flex min-h-11 items-center px-2 text-sm text-emerald-800" href="/cabinet/orders" prefetch={false}>{labels.reset}</Link>}
        </form>
      </div>

      {result.data.orders.length === 0 ? (
        <div className="rounded-md border border-dashed border-zinc-300 bg-white p-8 text-center">
          {result.data.syncState?.status === "failed" &&
          result.data.total === 0 ? (
            <>
              <h2 className="font-semibold">{copy.sourceFailed}</h2>
              <p className="mt-2 text-sm text-zinc-600">
                {copy.retryOrContact}
              </p>
            </>
          ) : (
            <>
              <h2 className="font-semibold">{copy.notFound}</h2>
              <p className="mt-2 text-sm text-zinc-600">{copy.adjustSearch}</p>
            </>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-md border border-zinc-200 bg-white">
          <div className="hidden grid-cols-[minmax(120px,1.4fr)_minmax(70px,0.85fr)_minmax(84px,1fr)_minmax(75px,1fr)_minmax(80px,1fr)_minmax(70px,1fr)_minmax(80px,1fr)_minmax(110px,1.2fr)] gap-3 border-b border-zinc-200 bg-zinc-50 px-4 py-3 text-xs font-semibold uppercase text-zinc-500 xl:grid">
            <span>{copy.order}</span>
            <span>{copy.created}</span>
            <span>{copy.status}</span>
            <span>{copy.total}</span>
            <span>{copy.plannedShipment}</span>
            <span>{copy.composition}</span>
            <span>{copy.updated}</span>
            <span>{copy.actions}</span>
          </div>
          <ul className="divide-y divide-zinc-200">
            {result.data.orders.map((order) => (
              <li
                className="grid gap-2 p-4 xl:grid-cols-[minmax(120px,1.4fr)_minmax(70px,0.85fr)_minmax(84px,1fr)_minmax(75px,1fr)_minmax(80px,1fr)_minmax(70px,1fr)_minmax(80px,1fr)_minmax(110px,1.2fr)] xl:items-center xl:gap-3"
                key={order.id}
              >
                <OrderDetailIntentLink
                  className="grid min-w-0 grid-cols-2 items-center gap-x-3 gap-y-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 xl:contents"
                  href={`/cabinet/orders/${order.id}${back}`}
                >
                  <span className="min-w-0 break-words font-semibold text-zinc-950">
                    {order.primaryLabel}
                    {order.companyName && <span className="mt-1 block break-words text-xs font-normal text-zinc-600">{order.companyName}</span>}
                    {order.projectName && <span className="block break-words text-xs text-emerald-800">{labels.object} · {order.projectName}</span>}
                  </span>
                  <span className="text-sm text-zinc-600 max-xl:text-right">
                    {formatDate(order.documentDate, locale)}
                  </span>
                  <span className="text-sm font-medium text-zinc-700">
                    {orderStatusLabel(order.statusCode, copy)}
                  </span>
                  <span className="text-sm font-semibold text-zinc-950 max-xl:text-right">
                    {order.documentTotal ?? copy.hiddenCommercial}
                  </span>
                  <span className={order.deliveryDate ? "text-xs text-zinc-600 xl:text-sm" : "hidden text-sm text-zinc-600 xl:inline"}>
                    <span className="xl:hidden">{copy.plannedShipment} · </span>
                    {order.deliveryDate
                      ? formatDate(order.deliveryDate, locale)
                      : copy.notSpecified}
                  </span>
                  <span className="text-sm text-zinc-600">
                    {order.positionCount} {copy.positions} ·{" "}
                    {order.totalUnitCount} {copy.units}
                  </span>
                  <span className="hidden text-sm text-zinc-500 xl:inline">
                    {formatDateTime(order.lastSynchronizedAt, locale)}
                  </span>
                </OrderDetailIntentLink>
                <div className="flex flex-wrap items-center gap-2">
                {order.canRepeat && <Link
                  className="inline-flex min-h-11 w-fit items-center rounded-md border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 hover:border-emerald-600 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                  href={`/cabinet/orders/${order.id}/reorder${back}`}
                  prefetch={false}
                >
                  {copy.repeat}
                </Link>}
                {!!order.documentCount && <Link className="min-h-9 content-center text-sm font-medium text-emerald-800 underline" prefetch={false} href={`/cabinet/orders/${order.id}${back}#documents`}>{labels.documents} · {order.documentCount}</Link>}
                </div>
              </li>
            ))}
          </ul>
          <div className="px-4 pb-4">
            <NumberedPagination
              ariaLabel={copy.pages}
              currentPage={result.data.page}
              hrefForPage={(targetPage) =>
                linkFor(filter, targetPage)
              }
              locale={locale}
              totalPages={result.data.totalPages}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function scalar(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

function formatDate(value: string, locale: "ru" | "ro"): string {
  return formatPartnerDate(value, locale, { dateStyle: "medium", timeZone: "Europe/Chisinau" });
}

function formatDateTime(value: string, locale: "ru" | "ro"): string {
  return formatPartnerDate(value, locale, {
    dateStyle: "short",
    timeStyle: "short", timeZone: "Europe/Chisinau",
  });
}
