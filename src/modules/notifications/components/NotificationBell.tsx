"use client";

import { Check, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";

import { markNotificationReadAction } from "../actions/notification.actions";
import { recordBehaviorInteraction, scheduleBehaviorInteraction } from "../../behavior-analytics/components/BehaviorViewEvent";
import { notificationCopy, presentPartnerNotification, usePartnerLocale } from "../../partner-locale";
import type { NotificationSummary } from "../types";
import { NotificationSeverityLabel } from "./NotificationSeverityLabel";
import { NOTIFICATIONS_MARKED_ALL_READ_EVENT, NOTIFICATION_SELECTION_CHANGED_EVENT, type NotificationChange } from "./notification-client-events";
import { NotificationBellTrigger } from "./NotificationBellTrigger";

export function NotificationBell({ initialSummary }: { initialSummary: NotificationSummary }) {
  const locale = usePartnerLocale();
  const copy = notificationCopy(locale);
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState(initialSummary);
  const [pending, startTransition] = useTransition();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onMarkedAllRead = (event: Event) => {
      const { markedAt, unreadCount } = (event as CustomEvent<{ markedAt: string; unreadCount: number }>).detail;
      setSummary((current) => ({
        unreadCount,
        items: current.items.map((item) => Date.parse(item.occurredAt) > Date.parse(markedAt)
          ? item : { ...item, readAt: item.readAt ?? markedAt }),
      }));
    };
    const onSelectionChanged = (event: Event) => {
      const { ids, operation, markedAt, unreadCount } = (event as CustomEvent<NotificationChange>).detail;
      const changed = new Set(ids);
      setSummary((current) => ({
        unreadCount,
        items: operation === "hide"
          ? current.items.filter((item) => !changed.has(item.id))
          : current.items.map((item) => changed.has(item.id) ? { ...item, readAt: markedAt } : item),
      }));
    };
    window.addEventListener(NOTIFICATIONS_MARKED_ALL_READ_EVENT, onMarkedAllRead);
    window.addEventListener(NOTIFICATION_SELECTION_CHANGED_EVENT, onSelectionChanged);
    return () => {
      window.removeEventListener(NOTIFICATIONS_MARKED_ALL_READ_EVENT, onMarkedAllRead);
      window.removeEventListener(NOTIFICATION_SELECTION_CHANGED_EVENT, onSelectionChanged);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const markRead = (notificationId: string) => {
    const target = summary.items.find((item) => item.id === notificationId);
    if (!target || target.readAt) return;
    const readAt = new Date().toISOString();
    setSummary((current) => ({
      unreadCount: Math.max(0, current.unreadCount - 1),
      items: current.items.map((item) => item.id === notificationId ? { ...item, readAt } : item),
    }));
    startTransition(async () => {
      const result = await markNotificationReadAction(notificationId);
      if (!result.success) {
        setSummary(initialSummary);
        return;
      }
      recordBehaviorInteraction({
        eventName: "notification_marked_read",
        route: "/cabinet/notifications",
        sourceSurface: "notification_bell",
      });
    });
  };

  const items = summary.items.map((item) => presentPartnerNotification(item, locale));

  return (
    <div className="relative shrink-0" ref={rootRef}>
      <NotificationBellTrigger
        badgeCount={summary.unreadCount}
        controls="partner-notification-popover"
        expanded={open}
        headerControl="notifications"
        label={`${copy.title}: ${copy.unreadCount} ${summary.unreadCount}`}
        onClick={() => setOpen((value) => {
          const next = !value;
          if (next) {
            scheduleBehaviorInteraction({
              eventName: "notifications_opened",
              route: "/cabinet/notifications",
              sourceSurface: "notification_bell",
            });
          }
          return next;
        })}
        ref={triggerRef}
        testId="partner-notification-trigger"
      />

      {open && (
        <section
          aria-label={copy.latest}
          className="fixed inset-x-3 top-[7.5rem] z-50 max-h-[min(34rem,calc(100vh-8rem))] overflow-y-auto rounded-md border border-zinc-200 bg-white shadow-xl sm:left-auto sm:right-3 sm:w-[25rem] sm:max-w-[calc(100vw-1.5rem)] lg:absolute lg:inset-x-auto lg:right-0 lg:top-[calc(100%+0.5rem)]"
          id="partner-notification-popover"
          role="dialog"
        >
          <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-zinc-950">{copy.title}</h2>
            <span className="text-xs text-zinc-500">{summary.unreadCount} {copy.unreadCount}</span>
          </div>
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-zinc-600">{copy.noNew}</p>
          ) : (
            <ul className="divide-y divide-zinc-100">
              {items.map((item) => (
                <li className={item.readAt ? "bg-white" : "bg-emerald-50/40"} key={item.id}>
                  <article className="space-y-2 px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <NotificationSeverityLabel severity={item.severity} />
                        <h3 className="mt-1 text-sm font-semibold text-zinc-950">{item.title}</h3>
                      </div>
                      {!item.readAt && <span className="sr-only">{copy.unread}</span>}
                      <time className="shrink-0 text-xs text-zinc-500" dateTime={item.occurredAt}>{item.relativeTime}</time>
                    </div>
                    <p className="text-sm leading-5 text-zinc-600">{item.message}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      {item.actionUrl && item.actionLabel && (
                        <Link
                          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-emerald-700 hover:text-emerald-900"
                          href={item.actionUrl}
                          prefetch={false}
                          onClick={() => {
                            markRead(item.id);
                            setOpen(false);
                            recordBehaviorInteraction({ eventName: "notification_opened", route: "/cabinet/notifications", sourceSurface: "notification_bell", metadataSafe: { eventGroup: item.eventGroup } });
                            if (item.eventGroup === "products") {
                              recordBehaviorInteraction({ eventName: "product_notification_opened", route: "/cabinet/notifications", sourceSurface: "notification_bell" });
                              recordBehaviorInteraction({
                                eventName: item.actionUrl === "/cabinet/cart" ? "product_notification_cart_opened" : "product_notification_product_opened",
                                route: item.actionUrl ?? "/cabinet/notifications",
                                sourceSurface: "notification_bell",
                              });
                            }
                          }}
                        >
                          {item.actionLabel}<ExternalLink aria-hidden="true" size={14} />
                        </Link>
                      )}
                      {!item.readAt && (
                        <button className="ml-auto inline-flex min-h-11 items-center gap-1.5 text-sm text-zinc-600 hover:text-zinc-950 disabled:opacity-50" disabled={pending} onClick={() => markRead(item.id)} type="button">
                          <Check aria-hidden="true" size={15} />{copy.markRead}
                        </button>
                      )}
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-zinc-200 p-3">
            <Link className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-zinc-950 px-4 text-sm font-medium text-white hover:bg-zinc-800" href="/cabinet/notifications" prefetch={false} onClick={() => setOpen(false)}>
              {copy.allNotifications}
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
