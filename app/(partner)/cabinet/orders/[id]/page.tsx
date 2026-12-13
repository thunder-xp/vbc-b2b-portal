import Link from "next/link";
import { notFound } from "next/navigation";

import { BehaviorViewEvent } from "@/src/modules/behavior-analytics/components";
import { getPartnerOrderHistoryAction } from "@/src/modules/orders/actions";
import { SaveAsPurchasingListButton } from "@/src/modules/purchasing-lists/components";
import { RelatedDocuments } from "@/src/modules/documents/components";
import { ProductLineThumbnail } from "@/src/modules/catalog/components";
import { purchaseHistoryCopy } from "@/src/modules/partner-locale/purchase-history-copy";
import { PurchaseAlternatives } from "@/src/modules/orders/components/PurchaseAlternatives";
import { HistoricalOrderCartButton, OrderLineSelection } from "@/src/modules/orders/components/HistoricalOrderCartButton";
import { OrderReconciliationStatus } from "@/src/modules/orders/components/OrderReconciliationStatus";
import {
  formatPartnerDate,
  getOrdersCopy,
  orderEventLabel,
  orderStatusLabel,
} from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";

type OrderDetailPageProps = {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ submitted?: string | string[]; back?: string }>;
};

export default async function OrderDetailPage({
  params, searchParams,
}: OrderDetailPageProps) {
  const [resolvedParams, locale] = await Promise.all([
    params,
    getPartnerLocale(),
  ]);
  const { id } = resolvedParams;
  const copy = getOrdersCopy(locale);
  const result = await getPartnerOrderHistoryAction(id);
  if (!result.success) {
    if (result.errorCode === "NOT_FOUND") notFound();
    return (
      <p className="rounded-md border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
        {copy.detailLoadError}
      </p>
    );
  }
  const order = result.data;
  const portalSubmissionState = order.portalSubmissionState;
  const portalAttemptUnresolved = portalSubmissionState
    && portalSubmissionState !== "confirmed_created";
  const labels = purchaseHistoryCopy(locale);
  const back = (await searchParams)?.back;
  const fromProducts = typeof back === "string" && (back === "/cabinet/repeat-purchase" || back.startsWith("/cabinet/repeat-purchase?"));
  const historyHref = typeof back === "string" && (fromProducts || back.startsWith("/cabinet/orders?")) ? back : "/cabinet/orders";
  const canRepeat = order.canRepeat && !portalAttemptUnresolved;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <BehaviorViewEvent
        dedupeKey={`order:${order.id}`}
        eventName="order_opened"
        route="/cabinet/orders/detail"
        sourceSurface="order_detail"
      />
      {portalAttemptUnresolved ? (
        <OrderReconciliationStatus
          initialState={{
            orderId: order.id,
            state: portalSubmissionState,
            external1cNumber: null,
          }}
          surface="order"
        />
      ) : null}
      <OrderLineSelection key={order.id}>
      <section>
        <Link href={historyHref} prefetch={false} className="mb-2 inline-flex min-h-9 items-center text-sm font-medium text-emerald-800">← {fromProducts ? labels.products : labels.back}</Link>
        <h1 className="text-2xl font-semibold">{order.primaryLabel}</h1>
        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 sm:gap-x-6 lg:grid-cols-4" data-testid="order-metadata-row">
          <Metric label={copy.status} value={orderStatusLabel(order.statusCode, copy)} />
          <Metric label={copy.orderDate} value={formatDate(order.documentDate, locale)} />
          <Metric label={copy.plannedShipment} value={order.deliveryDate ? formatDate(order.deliveryDate, locale) : copy.notSpecified} />
          <Metric label={copy.total} value={order.documentTotal ?? "—"} />
        </dl>
        <div className="mt-5 flex flex-wrap gap-2">
          {canRepeat && <HistoricalOrderCartButton locale={locale} orderId={order.id} />}
          {!portalAttemptUnresolved ? <SaveAsPurchasingListButton orderId={order.id} source="order" /> : null}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">{portalAttemptUnresolved ? copy.preservedCartComposition : copy.composition}</h2>
        {order.lines.length ? <ul data-order-lines className="mt-3 divide-y divide-zinc-200 overflow-hidden rounded-md border border-zinc-200 bg-white">
          {order.lines.map((line, index) => {
            const now = line.current;
            const slug = now ? now.slug : line.product?.slug;
            const image = now ? now.imageUrl : line.product?.thumbnail;
            const identity = <>
              <ProductLineThumbnail imageUrl={image ?? null} productName={line.productName} />
              <span className="min-w-0 break-words">
                <strong className="font-semibold">{line.productName}</strong>
                {line.sku && <span className="mt-1 block text-xs text-zinc-600">SKU {line.sku}</span>}
                {now?.model && now.model !== line.productName && <span className="block text-xs text-zinc-600">{labels.current} · {now.model}</span>}
                {now?.sku && now.sku !== line.sku && <span className="block text-xs text-zinc-600">{labels.current} · SKU {now.sku}</span>}
              </span>
            </>;
            return <li className="grid min-w-0 grid-cols-2 items-center gap-3 p-3 text-sm lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)_auto] xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:p-4" key={line.lineId ?? index}>
              {slug ? <Link className="col-span-full flex min-w-0 items-center gap-3 text-zinc-950 hover:text-emerald-800 xl:col-span-1" href={`/cabinet/catalog/${slug}`} prefetch={false}>{identity}</Link>
                : <div className="col-span-full flex min-w-0 items-center gap-3 xl:col-span-1">{identity}</div>}
              <div className="min-w-0 self-stretch break-words tabular-nums" data-historical-price>
                <p className="mb-1 text-xs text-zinc-500">{labels.historical}</p>
                <p>{line.quantity} {copy.units} {line.unitPrice ? <>× {line.unitPrice}</> : copy.priceHidden}</p>
                {line.lineTotal && <strong>{line.lineTotal}</strong>}
                {line.vat && <p className="text-xs text-zinc-600">{labels.vat} {line.vat}</p>}
                {line.portalVat && <p className="text-xs text-zinc-600">{labels.submittedVat} {line.portalVat}</p>}
              </div>
              {now && <div className="min-w-0 self-stretch break-words border-l border-zinc-200 pl-3 tabular-nums" data-current-price>
                <p className="mb-1 text-xs text-zinc-500">{labels.current}</p>
                {now.price && <strong>{now.price}</strong>}
                <p className={now.status === "available" ? "text-xs text-emerald-800" : "text-xs text-amber-800"}>{labels[now.status]}{now.stock !== null && now.stock > 0 && <> · {now.stock} {copy.units}</>}</p>
                <PurchaseAlternatives current={now} locale={locale} />
              </div>}
              {canRepeat && line.lineId && now?.canRepeat && <div className="col-span-full min-w-0 lg:col-span-1">
                <HistoricalOrderCartButton locale={locale} productName={line.productName} lineId={line.lineId} orderId={order.id} />
              </div>}
            </li>;
          })}
        </ul> : <p className="mt-2 text-sm text-zinc-600">{labels.missing}</p>}
      </section>
      </OrderLineSelection>

      {!portalAttemptUnresolved ? (
        <div id="documents"><RelatedDocuments
          documents={order.documents}
          emptyMessage={copy.documentsPending}
          title={copy.orderDocuments}
        /></div>
      ) : null}

      {order.timeline.length ? (
        <section className="border-t border-zinc-200 pt-6">
          <h2 className="text-lg font-semibold">{copy.history}</h2>
          <ol className="mt-3 space-y-3">
            {order.timeline.map((event, index) => (
              <li
                className="flex items-baseline justify-between gap-4 text-sm"
                key={`${event.occurredAt}-${index}`}
              >
                <span className="text-zinc-800">{orderEventLabel(event.eventType === "restored_from_1c" ? "sync_restored" : event.eventType, copy)}</span>
                <time className="shrink-0 text-zinc-500">
                  {formatDateTime(event.occurredAt, locale)}
                </time>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase text-zinc-500">{label}</dt>
      <dd className="mt-1 font-medium tabular-nums text-zinc-950">{value}</dd>
    </div>
  );
}

function formatDate(value: string, locale: "ru" | "ro"): string {
  return formatPartnerDate(value, locale, { dateStyle: "medium", timeZone: "Europe/Chisinau" });
}
function formatDateTime(value: string, locale: "ru" | "ro"): string {
  return formatPartnerDate(value, locale, {
    dateStyle: "medium",
    timeStyle: "short", timeZone: "Europe/Chisinau",
  });
}
