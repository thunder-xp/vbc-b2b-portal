import { Bell, ExternalLink } from "lucide-react";
import Link from "next/link";

import { listNotificationsAction } from "@/src/modules/notifications/actions";
import {
  MarkAllNotificationsReadButton,
  NotificationActions,
  NotificationItemShell,
  NotificationSeverityLabel,
  ProductNotificationLink,
} from "@/src/modules/notifications/components";
import { NotificationCheckbox, NotificationFilters, NotificationSelection } from "@/src/modules/notifications/components/NotificationSelection";
import { getProductWatchDetails, ProductWatchDetails } from "@/src/modules/notifications/components/ProductWatchDetails";
import type { NotificationListFilter } from "@/src/modules/notifications";
import { notificationCopy, presentPartnerNotification } from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";
import { EmptyState, PartnerFeedback } from "@/src/modules/partner-cabinet/components";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function CabinetNotificationsPage({ searchParams }: { searchParams: SearchParams }) {
  const [params, locale] = await Promise.all([searchParams, getPartnerLocale()]);
  const copy = notificationCopy(locale);
  const filters = [
    { value: "all", label: copy.filterAll },
    { value: "orders", label: copy.filterOrders },
    { value: "shipments", label: copy.filterShipments },
    { value: "company_access", label: copy.filterAccess },
    { value: "products", label: copy.filterProducts },
    { value: "commercial", label: copy.groupCommercial },
    { value: "documents", label: copy.groupDocuments },
    { value: "service", label: copy.groupService },
    { value: "support", label: copy.groupSupport },
    { value: "installation", label: copy.groupInstallation },
    { value: "finance", label: copy.groupFinance },
  ] as const;
  const filter = single(params.filter);
  const selected = filters.find((entry) => entry.value === filter)?.value ?? "all";
  const status = single(params.state) ?? filter;
  const state = status === "unread" || status === "read" ? status : "all";
  const cursorAt = single(params.cursorAt);
  const cursorId = single(params.cursorId);
  const query: NotificationListFilter = {
    eventGroup: selected === "all" ? undefined : selected,
    read: state === "all" ? undefined : state === "read",
    cursor: cursorAt && cursorId ? { occurredAt: cursorAt, id: cursorId } : undefined,
    pageSize: 20,
  };
  const result = await listNotificationsAction(query);
  const items = result.success ? result.data.items.map((item) => presentPartnerNotification(item, locale)) : [];

  const watch = getProductWatchDetails(items);
  const rows = items.map((item) => ({
    id: item.id,
    read: Boolean(item.readAt),
    dismissible: !item.mandatory && item.severity !== "critical" && item.eventGroup !== "finance",
  }));

  return (
    <section className="mx-auto w-full max-w-5xl space-y-5">
      <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end" data-partner-page-header>
        <div>
          <p className="text-sm font-medium text-emerald-700">{copy.workspace}</p>
          <h1 className="mt-1 text-2xl font-semibold text-zinc-950">{copy.title}</h1>
          {result.success && <p aria-live="polite" className="mt-1 text-sm font-medium text-emerald-700">{result.data.unreadCount} {copy.unreadCount}</p>}
          <p className="mt-2 text-sm text-zinc-600">{copy.intro}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className="inline-flex min-h-11 items-center rounded-md border border-zinc-300 bg-white px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-50" href="/cabinet/notifications/settings" prefetch={false}>{copy.settings}</Link>
          <MarkAllNotificationsReadButton disabled={!result.success || !result.data.unreadCount} />
        </div>
      </header>

      <NotificationFilters groups={[...filters]} group={selected} state={state} />

      {!result.success ? (
        <PartnerFeedback kind="error">{copy.loadError}</PartnerFeedback>
      ) : items.length === 0 ? (
        selected !== "all" || state !== "all" || query.cursor
          ? <EmptyState actionHref="/cabinet/notifications" actionLabel={copy.clearFilters} icon={Bell} message={copy.noMatches} title={copy.emptyTitle} />
          : <EmptyState actionHref="/cabinet" actionLabel={copy.backWorkspace} icon={Bell} message={copy.emptyMessage} title={copy.emptyTitle} />
      ) : (
        <NotificationSelection key={rows.map((row) => row.id).join(",")} rows={rows}>
          <ul className="space-y-3">
            {items.map((item, index) => (
              <NotificationItemShell key={item.id} notificationId={item.id}>
                <article className={`rounded-md border bg-white p-4 sm:p-5 ${item.readAt ? "border-zinc-200" : "border-emerald-300"}`}>
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <NotificationCheckbox id={item.id} title={item.title} />
                        <NotificationSeverityLabel severity={item.severity} />
                        {!item.readAt && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800" data-partner-radius="semantic">{copy.unread}</span>}
                      </div>
                      <h2 className="mt-2 text-base font-semibold text-zinc-950">{item.title}</h2>
                      <p className="mt-1 text-sm leading-6 text-zinc-600">{item.message}</p>
                    </div>
                    <time className="shrink-0 text-xs text-zinc-500" dateTime={item.occurredAt}>{item.relativeTime}</time>
                  </div>
                  <ProductWatchDetails details={watch.get(item.id)} locale={locale} />
                  <div className="mt-4 flex flex-col justify-between gap-3 border-t border-zinc-100 pt-3 sm:flex-row sm:items-center">
                    <NotificationActions dismissible={rows[index].dismissible} notificationId={item.id} read={Boolean(item.readAt)} />
                    {item.actionUrl && item.actionLabel && (item.eventGroup === "products" ? (
                      <ProductNotificationLink actionUrl={item.actionUrl} className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-medium text-emerald-700 hover:text-emerald-900 sm:self-auto">
                        {item.actionLabel}<ExternalLink aria-hidden="true" size={15} />
                      </ProductNotificationLink>
                    ) : (
                      <Link className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-medium text-emerald-700 hover:text-emerald-900 sm:self-auto" href={item.actionUrl} prefetch={false}>
                        {item.actionLabel}<ExternalLink aria-hidden="true" size={15} />
                      </Link>
                    ))}
                  </div>
                </article>
              </NotificationItemShell>
            ))}
          </ul>
          {result.data.nextCursor && <Link className="inline-flex min-h-11 items-center rounded-md border border-zinc-300 bg-white px-4 text-sm font-medium text-zinc-700 hover:bg-zinc-50" href={nextPageUrl(selected, state, result.data.nextCursor)} prefetch={false}>{copy.showMore}</Link>}
        </NotificationSelection>
      )}
    </section>
  );
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function nextPageUrl(filter: string, state: string, cursor: { occurredAt: string; id: string }): string {
  const params = new URLSearchParams({ filter, state, cursorAt: cursor.occurredAt, cursorId: cursor.id });
  return `/cabinet/notifications?${params.toString()}`;
}
