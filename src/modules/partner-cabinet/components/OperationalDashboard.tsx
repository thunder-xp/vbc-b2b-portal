import { ArrowRight, ChevronRight, FileText, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";

import { getDashboardRowAction } from "../actions/dashboard-row.action";
import type { DashboardCursor } from "../services/workspace-home.service";
import { dashboardRowCards } from "./DashboardRowCards";
import type { WorkspaceHomeDto } from "../services";
import { DashboardTrackedLink } from "./DashboardTrackedLink";
import { DashboardOverviewCards } from "./DashboardOverviewCards";
import { DashboardCartContinuation } from "./DashboardCartContinuation";
import { SupportDashboardBlock } from "../../partner-support";
import { formatPartnerDate, formatPartnerMoney, partnerText, type PartnerLocale } from "../../partner-locale";
import { SalesTrendSummary } from "./SalesTrendSummary";
import { DashboardProductCarousel } from "./DashboardProductCarousel";
import { FinanceControlCenter } from "./FinanceControlCenter";
import { DashboardFulfilment } from "./DashboardFulfilment";
import { partnerNavigationIcons } from "./partner-navigation-icons";
import { RollingPeriodSelector, type RollingPeriod, type RollingPeriodState } from "../../commerce-period";
import styles from "./OperationalDashboard.module.css";
import { compactActionClassName } from "../../platform-ui/action-styles";

export function OperationalDashboard({
  locale,
  periods,
  workspace,
}: {
  locale: PartnerLocale;
  periods: { repeat: RollingPeriodState };
  workspace: WorkspaceHomeDto;
}) {
  const available = workspace.capabilities.navigation.filter((item) => item.availability === "available" && item.href);
  const href = (key: (typeof available)[number]["key"]) => available.find((item) => item.key === key)?.href;
  const quickLinks = [
    { hint: locale === "ro" ? "Caută echipamente" : "Найти оборудование", icon: partnerNavigationIcons.catalog_full, href: href("catalog"), label: locale === "ro" ? "Catalog" : "Каталог" },
    { hint: locale === "ro" ? "Continuă achiziția" : "Продолжить закупку", icon: partnerNavigationIcons.cart, href: href("cart"), label: locale === "ro" ? "Coșurile mele" : "Мои корзины" },
    { hint: locale === "ro" ? "Repetă achiziția" : "Повторить покупку", icon: RefreshCw, href: href("orders") && href("catalog") && selectionFullHref(periods.repeat), label: locale === "ro" ? "Produsele mele" : "Мои товары" },
    { hint: locale === "ro" ? "Pregătește oferta" : "Подготовить предложение", icon: FileText, href: href("proposals"), label: locale === "ro" ? "Devize și oferte" : partnerText(locale, "nav.group.estimates") },
  ];
  return (
    <div className={styles.dashboard} data-operational-dashboard>
      <div className={styles.workspace} data-dashboard-workspace>
        <header className="min-w-0">
          <h1>{locale === "ro" ? "Spațiul tău de lucru" : "Ваше рабочее пространство"}</h1>
          <p className="mt-1 text-sm text-zinc-600">{locale === "ro" ? "Instrumente pentru selecție, achiziții și pregătirea ofertelor" : "Инструменты для подбора, закупки и подготовки предложений"}</p>
        </header>
        {quickLinks.some((item) => item.href) ? (
          <nav aria-label={locale === "ro" ? "Acces rapid" : "Быстрый доступ"} className={styles.shortcuts}>
            {quickLinks.map(({ href, icon: Icon, label, hint }) => href ? (
              <DashboardTrackedLink
                className="group grid min-w-0 content-start items-start gap-1 rounded-xl border border-zinc-200 bg-white text-[15px] font-semibold leading-tight text-zinc-900 transition-colors hover:border-emerald-500 hover:text-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-700"
                eventName="dashboard_quick_action_clicked"
                href={href}
                key={href}
                sourceSurface="dashboard_shortcuts"
              >
                <Icon aria-hidden="true" className="size-6 text-emerald-700 sm:size-7" />
                <span>{label}</span>
                <span className="flex items-center justify-between gap-1 text-[13px] font-normal leading-snug text-zinc-600">
                  {hint}<ChevronRight aria-hidden="true" className="hidden size-4 shrink-0 sm:block" />
                </span>
              </DashboardTrackedLink>
            ) : null)}
          </nav>
        ) : null}
        <ContinueWork locale={locale} workspace={workspace} />
        <DashboardRow row="opportunities" section="purchase-opportunities" workspace={workspace} locale={locale}
          title={partnerText(locale, "dashboard.opportunities")} actionHref="/cabinet/opportunities" actionLabel={partnerText(locale, "dashboard.allOpportunities")} />
        <DashboardRow row="repeat" section="repeat-purchase" workspace={workspace} locale={locale} period={periods.repeat}
          title={partnerText(locale, "dashboard.previouslyPurchased")} actionHref={selectionFullHref(periods.repeat)}
          actionLabel={partnerText(locale, "dashboard.openAll")}
          accessory={<RollingPeriodSelector activePeriod={periods.repeat} hrefForPeriod={dashboardPeriodHref} locale={locale} />} />
        <DashboardRow row="discovery" section="discovery" workspace={workspace} locale={locale}
          title={partnerText(locale, "dashboard.forYou")} actionHref="/cabinet/catalog" actionLabel={partnerText(locale, "dashboard.openShowcase")} />
        <DashboardRow row="offers" section="special-offers" workspace={workspace} locale={locale}
          title={partnerText(locale, "dashboard.specialOffers")} actionHref="/cabinet/offers" actionLabel={partnerText(locale, "dashboard.allSpecialOffers")} />
      </div>
      <aside aria-label={locale === "ro" ? "Situația companiei" : "Сводка компании"} className={styles.rail} data-dashboard-rail>
        <DashboardOverviewCards locale={locale} workspace={workspace} />
        {href("finance") && workspace.financeControl ? (
          <FinanceControlCenter control={workspace.financeControl} guidance={workspace.financeGuidance} locale={locale} />
        ) : null}
        {href("orders") ? <SalesSection analytics={workspace.salesAnalytics} locale={locale} /> : null}
        <DashboardFulfilment locale={locale} workspace={workspace} />
        {href("support") ? <SupportDashboardBlock items={workspace.supportTickets ?? []} locale={locale} /> : null}
      </aside>
    </div>
  );
}

function DashboardRow({ row, section, title, actionHref, actionLabel, locale, workspace, accessory, period }: {
  row: DashboardCursor["row"];
  section: string;
  title: string;
  actionHref: string;
  actionLabel: string;
  locale: PartnerLocale;
  workspace: WorkspaceHomeDto;
  accessory?: ReactNode;
  period?: RollingPeriodState;
}) {
  const items = dashboardRowCards(row, workspace, locale);
  const next = workspace.cursors?.[row] ?? null;
  if (!items.length && !next) return null;
  const id = row === "repeat" ? "dashboard-dashboard_reorder" : row === "opportunities" ? "dashboard-opportunities" : `dashboard-${section}`;
  return (
    <section aria-labelledby={id} className={row === "opportunities" ? styles.opportunities : undefined} data-dashboard-section={section}>
      <DashboardProductCarousel
        key={`${workspace.viewer?.companyId}:${period}:${items.map((item) => item.id).join(",")}`}
        locale={locale}
        items={items}
        next={next}
        sourceCount={workspace.sourceCounts?.[row]}
        loadPageAction={getDashboardRowAction}
        heading={<><h2 className="text-lg font-semibold text-zinc-950" id={id}>{title}</h2>{accessory}</>}
        action={
          <DashboardTrackedLink className={compactActionClassName.textLink} dataActionLevel="text-link"
            eventName={sectionEvent(id)} href={actionHref} sourceSurface={id}>
            {actionLabel}<ArrowRight aria-hidden="true" className="size-4" />
          </DashboardTrackedLink>
        }
      />
    </section>
  );
}

function ContinueWork({ locale, workspace }: { locale: PartnerLocale; workspace: WorkspaceHomeDto }) {
  const continuations = workspace.continuationItems?.filter((item) => item.kind !== "purchasing_list") ?? [];
  if (!continuations.length) return null;
  const linkClass = "flex min-h-16 min-w-0 items-center gap-3 rounded-lg border border-zinc-100 bg-white px-3 py-2 text-sm font-semibold text-zinc-900 hover:border-emerald-500 focus-visible:ring-2 focus-visible:ring-emerald-700";
  return (
    <section aria-labelledby="continue-work" data-dashboard-section="priority-work">
      <h2 className="mb-2 text-lg font-semibold text-zinc-950" id="continue-work">{locale === "ro" ? "Continuă lucrul" : "Продолжить работу"}</h2>
      <div className="grid gap-2">
        {continuations.map((item) => item.kind === "cart"
          ? <DashboardCartContinuation className={linkClass} key={item.id} locale={locale} />
          : <DashboardTrackedLink className={linkClass} key={item.id} href={item.href} eventName="dashboard_continue_work_clicked" sourceSurface="dashboard_estimate">
            <FileText aria-hidden className="size-10 shrink-0 rounded-lg bg-emerald-50 p-2 text-emerald-700" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{item.title || partnerText(locale, "dashboard.draft")}</span>
              <span className="text-[13px] font-normal text-zinc-600">{partnerText(locale, "dashboard.prepareProposal")}</span>
            </span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
          </DashboardTrackedLink>)}
      </div>
    </section>
  );
}

function dashboardPeriodHref(target: RollingPeriod): string {
  return `/cabinet?period=${target}`;
}

function selectionFullHref(state: RollingPeriodState): string {
  return state ? `/cabinet/repeat-purchase?period=${state}` : "/cabinet/repeat-purchase";
}

function SalesSection({
  analytics,
  locale,
}: {
  analytics: WorkspaceHomeDto["salesAnalytics"];
  locale: PartnerLocale;
}) {
  if (!analytics) return null;
  return (
    <section aria-labelledby="dashboard-sales" className="min-w-0 border border-zinc-200 bg-white p-4" data-dashboard-section="sales">
      <SectionHeading
        actionHref="/cabinet/orders"
        actionLabel={partnerText(locale, "dashboard.openSales")}
        id="dashboard-sales"
        title={partnerText(locale, "dashboard.sales")}
      />
      <div className="mt-2" data-analytics-card data-sales-panel>
        {analytics.series.length ? (
          <>
            <div>
              <SalesTrendSummary locale={locale} series={analytics.series} />
            </div>
            <details className="mt-3 border-t border-zinc-200 pt-2">
              <summary className="cursor-pointer text-sm font-semibold text-emerald-800">{partnerText(locale, "dashboard.salesDynamics")}</summary>
              <SalesLineCharts analytics={analytics} locale={locale} />
            </details>
          </>
        ) : (
          <div className="mt-3 border border-dashed border-zinc-300 bg-zinc-50 p-5 text-sm text-zinc-600" data-sales-empty>
            {partnerText(locale, "dashboard.salesEmpty")}
          </div>
        )}
      </div>
    </section>
  );
}

function SalesLineCharts({
  analytics,
  locale,
}: {
  analytics: NonNullable<WorkspaceHomeDto["salesAnalytics"]>;
  locale: PartnerLocale;
}) {
  return (
    <div className="mt-2" data-dashboard-chart-type="line">
      <div className="flex flex-wrap items-center justify-between gap-2" data-analytics-chart-header>
        <p className="text-xs text-zinc-600">{partnerText(locale, "dashboard.procurementSource")}</p>
      </div>
        <p className="mt-2 text-xs font-medium tabular-nums text-zinc-500" data-sales-context-period>
          {formatDate(analytics.periodStart, locale)} — {formatDate(analytics.periodEnd, locale)}
        </p>
      <div className="mt-2 space-y-3">
        {analytics.series.map((series) => (
          <div className="min-w-0 border border-zinc-200 bg-zinc-50/70" data-sales-line-chart={series.currency} key={series.currency}>
            <div className="flex items-center justify-between gap-2 border-b border-zinc-200 bg-white px-2 py-1 text-xs">
              <span className="font-semibold text-zinc-700">{series.currency}</span>
              <span className="tabular-nums text-zinc-500">{series.orderCount} · {formatAmount(series.total, series.currency, locale)}</span>
            </div>
            <p className="sr-only" id={`dashboard-procurement-summary-${series.currency}`}>{partnerText(locale, "dashboard.salesForPeriod")}: {formatAmount(series.total, series.currency, locale)} · {series.orderCount} {partnerText(locale, "dashboard.salesOrders")} · {formatDate(analytics.periodStart, locale)} — {formatDate(analytics.periodEnd, locale)}</p>
            <div className="relative h-20">
              <svg aria-describedby={`dashboard-procurement-summary-${series.currency}`} aria-label={`${partnerText(locale, "dashboard.salesDynamics")}: ${series.currency}`} className="absolute inset-0 h-full w-full" preserveAspectRatio="none" role="img" viewBox="0 0 100 100">
                {[20, 55, 90].map((y) => <line key={y} stroke="rgb(228 228 231)" strokeWidth="0.5" vectorEffect="non-scaling-stroke" x1="0" x2="100" y1={y} y2={y} />)}
                <polyline
                  fill="none"
                  points={series.points.map((point) => `${point.xPercent},${point.yPercent}`).join(" ")}
                  stroke="rgb(4 120 87)"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              {series.points.map((point) => (
                <span
                  aria-hidden="true"
                  className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-emerald-700 bg-white"
                  data-sales-point={point.month}
                  key={point.month}
                  style={{ left: `${point.xPercent}%`, top: `${point.yPercent}%` }}
                  title={`${formatSalesMonth(point.month, locale)} · ${formatAmount(point.amount, series.currency, locale)} · ${point.orderCount}`}
                />
              ))}
            </div>
            <div aria-hidden="true" className="@container relative h-7 border-t border-zinc-200 bg-white" data-sales-axis>
              {series.points.filter((point) => point.showLabel).map((point) => (
                <span
                  className={`absolute top-1 whitespace-nowrap text-[10px] font-medium text-zinc-500 ${point.showLabelOnMobile ? "" : "hidden @lg:block"} ${point.labelAlign === "start" ? "" : point.labelAlign === "end" ? "-translate-x-full" : "-translate-x-1/2"}`}
                  data-sales-month={point.month}
                  key={point.month}
                  style={{ left: `${point.xPercent}%` }}
                >
                  {formatSalesMonth(point.month, locale)}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function formatSalesMonth(value: string, locale: PartnerLocale) {
  return new Intl.DateTimeFormat(locale === "ro" ? "ro-RO" : "ru-RU", {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`)).replaceAll(".", "");
}

function SectionHeading({
  actionHref,
  actionLabel,
  count,
  id,
  title,
  titleAccessory,
}: {
  actionHref?: string;
  actionLabel?: string;
  count?: number;
  id: string;
  title: string;
  titleAccessory?: ReactNode;
}) {
  return (
    <div className="flex min-h-8 flex-wrap items-baseline justify-between gap-x-3 gap-y-1" data-dashboard-section-heading>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3"><h2 className="text-lg font-semibold text-zinc-950" id={id}>{title}</h2>{titleAccessory}</div>
      {actionHref && actionLabel ? (
        <DashboardTrackedLink
          className={`${compactActionClassName.textLink} shrink-0`}
          dataActionLevel="text-link"
          eventName={sectionEvent(id)}
          href={actionHref}
          sourceSurface={id}
        >
          {count && count > 0 ? <span aria-label={`${count}`} className="inline-flex size-5 min-w-5 items-center justify-center rounded bg-emerald-700 px-1 text-[11px] font-bold tabular-nums text-white" data-dashboard-hidden-count>{count}</span> : null}
          {actionLabel}
          <ArrowRight aria-hidden="true" className="size-4" />
        </DashboardTrackedLink>
      ) : null}
    </div>
  );
}

export function hiddenDashboardProductCount(totalEligible: number, displayed: number): number {
  return Math.max(0, Math.floor(totalEligible) - Math.max(0, Math.floor(displayed)));
}

function sectionEvent(id: string) {
  if (id.includes("finance")) return "dashboard_finance_opened" as const;
  if (id.includes("company")) return "dashboard_company_opened" as const;
  if (id.includes("shipment")) return "dashboard_shipment_opened" as const;
  if (id.includes("order")) return "dashboard_order_opened" as const;
  return "dashboard_quick_action_clicked" as const;
}

function formatDate(value: string, locale: PartnerLocale): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? formatPartnerDate(date, locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : partnerText(locale, "dashboard.datePending");
}

function formatAmount(amount: number, currency: string, locale: PartnerLocale): string {
  return formatPartnerMoney(amount, currency, locale);
}
