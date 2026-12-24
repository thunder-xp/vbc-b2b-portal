"use client";

import { useEffect, useMemo, useRef, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  ChevronRight,
  CircleCheck,
  Database,
  Filter,
  LayoutDashboard,
  Repeat2,
} from "lucide-react";
import { display } from "../../sales-labels";
import {
  periods,
  reconciliationTone,
  tabs,
  type Locale,
  type SalesReport,
} from "../../types/sales-intelligence";
import { Overview } from "./Overview";
import { Conversion, Retention } from "./Metrics";
import { Partners } from "./Tables";
import { ReconciliationTab } from "./Reconciliation";
import type { Navigation } from "./parts";
import s from "./dashboard.module.css";

const sections = {
  overview: Overview,
  conversion: Conversion,
  partners: Partners,
  retention: Retention,
  reconciliation: ReconciliationTab,
};
const icons = {
  overview: LayoutDashboard,
  conversion: Filter,
  partners: Building2,
  retention: Repeat2,
  reconciliation: Database,
};
export function SalesDashboard({
  report: r,
  locale,
}: {
  report: SalesReport;
  locale: Locale;
}) {
  const f = useMemo(() => display(locale), [locale]);
  const { t, date, num } = f;
  const router = useRouter();
  const [loading, start] = useTransition();
  const q = new URLSearchParams(useSearchParams().toString());
  const tab = tabs.find((k) => q.get("tab") === k) ?? "overview";
  const Content = sections[tab];
  const calendar = useRef<HTMLDetailsElement>(null);
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Chisinau",
  }).format(new Date(r.asOf));
  const destination = useRef<string | null>(null);
  useEffect(() => {
    if (!destination.current) return;
    const node = document.getElementById(destination.current);
    destination.current = null;
    if (node) {
      const y = node.getBoundingClientRect();
      if (y.top < 72 || y.bottom > window.innerHeight)
        node.scrollIntoView({ block: "start" });
    }
  });
  function target(changes: Record<string, string | null>) {
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    return "?" + params.toString();
  }
  const go: Navigation = (changes, anchor) => {
    destination.current = anchor ?? null;
    const url = target(changes);
    if (url !== window.location.search) window.history.pushState(null, "", url);
    else if (anchor)
      document.getElementById(anchor)?.scrollIntoView({ block: "nearest" });
  };
  function server(changes: Record<string, string | null>) {
    calendar.current?.removeAttribute("open");
    start(() => router.push(target(changes), { scroll: false }));
  }
  function choose(
    period: string,
    from: string | null = null,
    to: string | null = null,
  ) {
    server({ period, from, to, page: null, docpage: null, company: null });
  }
  const tone = reconciliationTone(r);
  const Icon =
    tone === "matched"
      ? CircleCheck
      : tone === "unknown"
        ? Database
        : AlertTriangle;
  const range = (x: SalesReport["current"]) =>
    x.from === x.to
      ? date(x.to, true)
      : date(x.from, x.from.slice(0, 4) !== x.to.slice(0, 4)) +
        " — " +
        date(x.to, true);
  const narrow = {
    overview: t.overview,
    conversion: t.funnel,
    partners: t.partners,
    retention: t.return,
    reconciliation: t.check,
  };
  return (
    <div
      className={s.root}
      lang={locale}
      data-appearance={
        q.get("theme") === "dark"
          ? "DARK"
          : q.get("theme") === "light"
            ? "LIGHT"
            : "SYSTEM"
      }
      aria-busy={loading}
    >
      <div className={s.top}>
        <span>{t.admin}</span>
        <div>
          <button
            type="button"
            className={s.lang}
            onClick={() => server({ lang: locale === "ru" ? "ro" : "ru" })}
          >
            {locale === "ru" ? "RO" : "RU"}
          </button>
          <button
            type="button"
            className={s[tone]}
            onClick={() => go({ tab: "reconciliation" })}
          >
            <Icon aria-hidden size={16} /> {t.match} ·{" "}
            {num(r.reconciliation.linked)} {t.of}{" "}
            {num(r.metrics.orders.current)} <ChevronRight size={15} />
          </button>
        </div>
      </div>
      <div className={s.title}>
        <div>
          <h1>{t.title}</h1>
          <p>
            {range(r.current)}{" "}
            <span>
              {t.compare} {range(r.previous)}
            </span>
          </p>
        </div>
        <div className={s.datesMenu}>
          <div className={s.toggle} role="group" aria-label={t.range}>
            {periods.slice(0, 3).map((k) => (
              <button
                type="button"
                key={k}
                disabled={loading}
                aria-pressed={r.period === k}
                onClick={() => choose(k)}
              >
                {t[k]}
              </button>
            ))}
          </div>
          <details
            ref={calendar}
            className={s.calendar}
            onKeyDown={(e) => {
              if (e.key === "Escape") calendar.current?.removeAttribute("open");
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget))
                calendar.current?.removeAttribute("open");
            }}
          >
            <summary aria-label={t.more}>
              <CalendarDays size={18} />
            </summary>
            <div>
              {periods.slice(3, -1).map((k) => (
                <button
                  type="button"
                  key={k}
                  aria-pressed={r.period === k}
                  onClick={() => choose(k)}
                >
                  {t[k]}
                </button>
              ))}
              <form
                key={r.current.from + r.current.to}
                onSubmit={(e) => {
                  e.preventDefault();
                  const p = new FormData(e.currentTarget);
                  choose("custom", String(p.get("from")), String(p.get("to")));
                }}
              >
                <b>{t.custom}</b>
                <label>
                  {t.from}
                  <input
                    type="date"
                    name="from"
                    max={today}
                    defaultValue={r.current.from}
                    required
                    onChange={(e) => {
                      const to = e.target.form?.elements.namedItem("to");
                      if (
                        to instanceof HTMLInputElement &&
                        e.target.valueAsDate
                      ) {
                        const max = e.target.valueAsDate;
                        max.setUTCDate(max.getUTCDate() + 365);
                        to.min = e.target.value;
                        to.max = [
                          today,
                          max.toISOString().slice(0, 10),
                        ].sort()[0];
                      }
                    }}
                  />
                </label>
                <label>
                  {t.to}
                  <input
                    type="date"
                    name="to"
                    min={r.current.from}
                    max={today}
                    defaultValue={r.current.to}
                    required
                  />
                </label>
                <button type="submit">{t.apply}</button>
              </form>
            </div>
          </details>
        </div>
      </div>
      <nav className={s.nav} aria-label={t.title}>
        {tabs.map((k) => {
          const Item = icons[k];
          return (
            <button
              type="button"
              key={k}
              data-tab={k}
              aria-current={tab === k ? "page" : undefined}
              onClick={() => go({ tab: k })}
            >
              <Item size={17} aria-hidden />
              <span>{t[k]}</span>
              <span>{narrow[k]}</span>
            </button>
          );
        })}
      </nav>
      <Content r={r} f={f} q={q} go={go} />
      <footer className={s.footer}>
        <span>
          {t.fresh} {f.stamp(r.asOf)} · {t.zone}
        </span>
        <span>{t.basis}</span>
        <span>Sales Intelligence 1.0</span>
      </footer>
    </div>
  );
}
