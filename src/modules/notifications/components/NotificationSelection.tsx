"use client";

import { Check, EyeOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useState, useTransition, type ReactNode } from "react";

import { notificationCopy, usePartnerLocale } from "../../partner-locale";
import { updateNotificationSelectionAction } from "../actions/notification.actions";
import type { NotificationSelectionOperation } from "../types";
import { notifySelectionChanged } from "./notification-client-events";

type Row = { id: string; read: boolean; dismissible: boolean };

const Selection = createContext<{
  pending: boolean;
  ids: Set<string>;
  toggle: (id: string) => void;
} | null>(null);

export function NotificationSelection({ rows, children }: { rows: Row[]; children: ReactNode }) {
  const copy = notificationCopy(usePartnerLocale());
  const [ids, setIds] = useState(new Set<string>());
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  const selected = rows.filter((row) => ids.has(row.id));
  const unread = selected.filter((item) => !item.read);
  const dismissible = selected.filter((item) => item.dismissible);

  function toggle(id: string) {
    setFailed(false);
    const next = new Set(ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setIds(next);
  }

  function apply(operation: NotificationSelectionOperation) {
    setFailed(false);
    startTransition(async () => {
      const targets = operation === "read" ? unread : dismissible;
      const result = await updateNotificationSelectionAction(targets.map((row) => row.id), operation);
      if (!result.success) {
        setFailed(true);
        return;
      }
      notifySelectionChanged({ operation, ...result.data });
      setIds(new Set());
    });
  }

  return (
    <Selection.Provider value={{ pending, ids, toggle }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-zinc-800">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
          <input
            checked={selected.length === rows.length}
            className="size-4 accent-emerald-700"
            disabled={pending}
            onChange={(event) => {
              setFailed(false);
              setIds(new Set(event.target.checked ? rows.map((row) => row.id) : []));
            }}
            ref={(input) => { if (input) input.indeterminate = selected.length > 0 && selected.length < rows.length; }}
            type="checkbox"
          />
          {copy.selectPage} ({selected.length}/{rows.length})
        </label>
        {selected.length > 0 && (
          <>
            <button type="button" disabled={pending || !unread.length} onClick={() => apply("read")}
              className="inline-flex min-h-11 items-center gap-1.5 text-emerald-800 disabled:opacity-50">
              <Check aria-hidden="true" size={16} />{copy.markSelected} ({unread.length})
            </button>
            <button type="button" disabled={pending || !dismissible.length} onClick={() => apply("hide")}
              className="inline-flex min-h-11 items-center gap-1.5 disabled:opacity-50">
              <EyeOff aria-hidden="true" size={16} />{copy.hideSelected} ({dismissible.length})
            </button>
            {dismissible.length < selected.length && <span className="text-xs text-zinc-600">{copy.lockedSelection}</span>}
          </>
        )}
        {failed && <p role="alert" className="w-full text-rose-700">{copy.updateError}</p>}
      </div>
      {children}
    </Selection.Provider>
  );
}

export function NotificationCheckbox({ id, title }: { id: string; title: string }) {
  const selection = useContext(Selection);
  const copy = notificationCopy(usePartnerLocale());
  if (!selection) return null;
  return (
    <label className="-m-2 mr-0 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center">
      <input type="checkbox" className="size-4 accent-emerald-700" checked={selection.ids.has(id)}
        disabled={selection.pending} onChange={() => selection.toggle(id)} aria-label={`${copy.selectItem} · ${title}`} />
    </label>
  );
}

export function NotificationFilters({ groups, group, state }: {
  groups: { value: string; label: string }[];
  group: string;
  state: string;
}) {
  const copy = notificationCopy(usePartnerLocale());
  const router = useRouter();
  function filter(type: string, status: string) {
    const query = new URLSearchParams({ filter: type, state: status });
    router.push(`/cabinet/notifications?${query}`, { scroll: false });
  }
  const styles = "h-11 w-full min-w-0 rounded-md border border-zinc-300 bg-white px-2 text-sm text-zinc-900 sm:w-auto";
  return (
    <div role="group" aria-label={copy.filters} className="grid gap-3 sm:flex sm:flex-wrap">
      <label className="flex min-w-0 items-center justify-between gap-2 text-sm text-zinc-600">
        <span className="w-24 shrink-0 sm:w-auto">{copy.filterType}</span>
        <select className={styles} value={group} onChange={(event) => filter(event.target.value, state)}>
          {groups.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
        </select>
      </label>
      <label className="flex min-w-0 items-center justify-between gap-2 text-sm text-zinc-600">
        <span className="w-24 shrink-0 sm:w-auto">{copy.filterStatus}</span>
        <select className={styles} value={state} onChange={(event) => filter(group, event.target.value)}>
          <option value="all">{copy.filterAll}</option>
          <option value="unread">{copy.filterUnread}</option>
          <option value="read">{copy.filterRead}</option>
        </select>
      </label>
    </div>
  );
}
