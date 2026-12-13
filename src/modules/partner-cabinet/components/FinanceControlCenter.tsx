import { AlertTriangle, ArrowRight, ChevronDown, Landmark } from "lucide-react";
import type { FinanceControl } from "../../finance/types";
import { formatPartnerDate, formatPartnerMoney, partnerText, type PartnerLocale } from "../../partner-locale";
import { compactActionClassName } from "../../platform-ui/action-styles";
import type { WorkspaceHomeDto } from "../services";
import { DashboardTrackedLink } from "./DashboardTrackedLink";
import { FinancePeriodPanel } from "./FinancePeriodPanel";

const labels = {
  ru: {
    total: "Общий кредитный лимит", settlement: "Расчёты", noConversion: "Остаток не рассчитан. Валюта долга отличается от валюты лимита.",
    credit: "Кредитный лимит", count: "Договоров с лимитом", used: "Использовано", available: "Остаток лимита",
    exceeded: "Лимит по договору превышен", debt: "Задолженность", next: "Платёж", overdue: "Есть просроченный платёж",
    partial: "Часть данных не подтверждена", noCredit: "Лимиты не подтверждены в 1С",
    byContract: "Доступная сумма зависит от выбранного договора.",
    noBalances: "Нет задолженности и авансов", noLimit: "Лимит не установлен",
  },
  ro: {
    total: "Limită totală de credit", settlement: "Decontări", noConversion: "Soldul nu este calculat. Datoria și limita au valute diferite.",
    credit: "Limită de credit", count: "Contracte cu limită", used: "Utilizat", available: "Limită disponibilă",
    exceeded: "Limită contractuală depășită", debt: "Datorie", next: "Plată", overdue: "Există o plată restantă",
    partial: "Unele date nu sunt confirmate", noCredit: "Limitele nu sunt confirmate în 1C",
    byContract: "Suma disponibilă depinde de contractul selectat.",
    noBalances: "Nu există datorii sau avansuri", noLimit: "Nu este stabilită o limită",
  },
};

export function FinanceControlCenter({ control, guidance, locale }: {
  control: FinanceControl;
  guidance: WorkspaceHomeDto["financeGuidance"];
  locale: PartnerLocale;
}) {
  const t = labels[locale];
  const warning = control.stale ? partnerText(locale, "dashboard.overviewStale")
    : !control.creditConfirmed && !control.currencies.some((row) => row.contractCount !== null)
      ? t.noCredit : control.incomplete ? t.partial : null;
  return (
    <section aria-labelledby="dashboard-finance" className="min-w-0 rounded-xl border border-zinc-200 bg-white p-4"
      data-dashboard-overview-card="finance" data-dashboard-section="finance" data-finance-panel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-950" id="dashboard-finance">
          <Landmark aria-hidden="true" className="size-5 text-emerald-700" />{partnerText(locale, "dashboard.finance")}
        </h2>
        <DashboardTrackedLink className={compactActionClassName.textLink} dataActionLevel="text-link"
          eventName="dashboard_finance_opened" href="/cabinet/finance" sourceSurface="dashboard_finance">
          {partnerText(locale, "dashboard.openFinance")}<ArrowRight aria-hidden="true" className="size-4" />
        </DashboardTrackedLink>
      </div>
      {control.synchronizedAt ? (
        <p className="mt-1 text-xs text-zinc-500">
          {partnerText(locale, "dashboard.updated")} · <time dateTime={control.synchronizedAt}>{formatPartnerDate(control.synchronizedAt, locale, {
            day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Chisinau",
          })}</time>
        </p>
      ) : null}
      {warning ? <p className="mt-2 flex items-start gap-2 rounded-md bg-amber-50 p-2 text-xs font-medium text-amber-900" role="status">
        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />{warning}
      </p> : null}
      {control.approvedCredit ? (
        <div className="mt-3 rounded-md bg-emerald-50 p-3 text-emerald-950" data-approved-credit>
          <p className="text-xs font-medium">{t.total}</p>
          <p className="break-all text-xl font-semibold tabular-nums">{formatPartnerMoney(control.approvedCredit.limit, control.approvedCredit.currency, locale)}</p>
          <p className="text-xs">{t.count} · {control.approvedCredit.contractCount}</p>
        </div>
      ) : null}
      {!control.currencies.length && !control.stale && !control.incomplete ?
        <p className="mt-2 text-sm text-zinc-600">{t.noBalances}</p> : null}
      <div className="divide-y divide-zinc-200">
        {control.currencies.map((row) => (
          <CurrencySummary confirmed={row.contractCount !== null} key={row.currency} locale={locale} row={row} />
        ))}
      </div>
      {control.currencies.some((row) => row.limit !== null) ?
        <p className="text-xs leading-4 text-zinc-600">{t.byContract}</p> : null}
      {guidance ? (
        <details className="group mt-3 border-t border-zinc-200">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 pt-2 text-sm font-semibold text-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-700">
            {partnerText(locale, "dashboard.paymentCalendar")}
            <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
          </summary>
          <FinancePeriodPanel guidance={guidance} locale={locale} synchronizedAt={control.synchronizedAt} />
        </details>
      ) : null}
    </section>
  );
}

function CurrencySummary({ row, locale, confirmed }: {
  row: FinanceControl["currencies"][number];
  locale: PartnerLocale;
  confirmed: boolean;
}) {
  const t = labels[locale];
  const limitCurrency = row.limitCurrency ?? row.currency;
  const money = (value: number | null, currency = row.currency) => value === null ? "—" : formatPartnerMoney(value, currency, locale);
  const isOverdue = row.overdue !== null && row.overdue > 0;
  return (
    <div className="min-w-0 space-y-2 py-3 text-xs text-zinc-600" data-credit-currency={row.currency}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="rounded bg-zinc-100 px-2 py-1 font-bold text-zinc-800">{t.settlement} · {row.currency}</h3>
        {row.contractCount !== null ? <span>{t.count} · {row.contractCount}</span> : null}
      </div>
      {row.limit !== null ? (
        <div className="rounded-md bg-zinc-50 p-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <span>{t.credit}</span><strong className="break-all text-base tabular-nums text-zinc-950">{money(row.limit, limitCurrency)}</strong>
          </div>
          {row.utilizationPercent !== null ? (
            <div className="mt-1 flex items-center gap-2">
              <progress aria-label={`${t.used} · ${row.currency}`}
                className={`h-1.5 min-w-0 flex-1 ${row.overLimit ? "text-rose-600" : "text-emerald-600"}`}
                max={100} value={Math.min(100, row.utilizationPercent)} />
              <span className="font-semibold tabular-nums">{new Intl.NumberFormat(locale === "ro" ? "ro-RO" : "ru-RU").format(row.utilizationPercent)}%</span>
            </div>
          ) : null}
          <dl className="mt-2 space-y-1">
            <Amount label={t.used} value={money(row.used, limitCurrency)} />
            <Amount label={t.available} value={money(row.available, limitCurrency)} />
          </dl>
          {limitCurrency !== row.currency && row.used === null ?
            <p className="mt-1 text-xs text-zinc-600">{t.noConversion}</p> : null}
        </div>
      ) : confirmed ? <p>{t.noLimit}</p> : <p className="font-medium text-amber-900">{t.credit} · —</p>}
      {row.overLimit || isOverdue ? <p className="flex gap-1.5 font-semibold text-rose-800">
        <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
        {[row.overLimit && t.exceeded, isOverdue && t.overdue].filter(Boolean).join(" · ")}
      </p> : null}
      <dl className="space-y-1.5">
        <Amount label={t.debt} value={money(row.debt)} />
        <Amount danger={isOverdue} label={partnerText(locale, "dashboard.financeOverdue")} value={money(row.overdue)} />
        {row.advance !== null && row.advance > 0 ? <Amount label={partnerText(locale, "dashboard.advance")} value={money(row.advance)} /> : null}
        {row.nextPaymentDueDate ? <Amount label={`${t.next} · ${formatPartnerDate(row.nextPaymentDueDate, locale, {
          day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
        })}`} value={money(row.nextPaymentAmount)} /> : null}
      </dl>
    </div>
  );
}

function Amount({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <dt>{label}</dt>
      <dd className={`break-all text-sm font-semibold tabular-nums ${danger ? "text-rose-800" : "text-zinc-950"}`}>{value}</dd>
    </div>
  );
}
