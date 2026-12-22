import { ArrowRight, CircleAlert, CircleCheck } from "lucide-react";

import { partnerText, presentDashboardAttention, type PartnerLocale } from "../../partner-locale";
import { compactActionClassName } from "../../platform-ui/action-styles";
import type { WorkspaceHomeDto } from "../services";
import { DashboardTrackedLink } from "./DashboardTrackedLink";

export function DashboardOverviewCards({ locale, workspace }: { locale: PartnerLocale; workspace: WorkspaceHomeDto }) {
  const available = new Set(workspace.capabilities.navigation
    .filter((item) => item.availability === "available" && item.href)
    .map((item) => item.key));
  const attention = workspace.attentionItems.filter((item) => {
    if (item.href.startsWith("/cabinet/orders/")) return available.has("orders");
    if (item.href === "/cabinet/cart") return available.has("cart");
    return available.has("catalog");
  });
  const warning = attention.some((item) => item.severity === "warning");
  const Icon = attention.length ? CircleAlert : CircleCheck;
  const rows = attention.map((item) => {
    const { title, ctaLabel } = presentDashboardAttention(item, locale);
    return (
      <li className="flex min-w-0 items-start gap-2 py-2" key={item.id}>
        <span aria-hidden="true" className={`mt-1.5 size-2 shrink-0 rounded-full ${item.severity === "warning" ? "bg-amber-500" : "bg-sky-500"}`} />
        <div className="min-w-0">
          <p className="text-sm font-medium text-zinc-900 [overflow-wrap:anywhere]" data-overview-secondary>
            {title}{item.orderNumber && !title.includes(item.orderNumber) ? ` · ${item.orderNumber}` : ""}
          </p>
          <DashboardTrackedLink
            className={compactActionClassName.textLink}
            dataActionLevel="text-link"
            eventName="dashboard_attention_opened"
            href={item.href}
            metadataSafe={{ kind: item.kind }}
            sourceSurface="dashboard_attention"
          >
            {ctaLabel}<ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />
          </DashboardTrackedLink>
        </div>
      </li>
    );
  });

  return (
    <div className="min-w-0 rounded-xl border border-zinc-200 bg-white p-4" data-dashboard-overview data-has-attention={attention.length > 0}>
      <section aria-labelledby="dashboard-overview-attention" data-dashboard-overview-card="attention" data-overview-tone={warning ? "warning" : attention.length ? "info" : "success"}>
        <h2 className="flex items-center gap-2 text-base font-semibold text-zinc-950" id="dashboard-overview-attention">
          <Icon aria-hidden="true" className={`size-5 shrink-0 ${warning ? "text-amber-700" : "text-emerald-700"}`} />
          {partnerText(locale, "dashboard.attention")}
          <span className={`ml-auto rounded-full px-2 py-0.5 text-xs tabular-nums ${warning ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-800"}`} data-overview-primary>
            {attention.length}
          </span>
        </h2>
        {rows.length ? (
          <ul className="mt-1 divide-y divide-zinc-100">{rows.slice(0, 2)}</ul>
        ) : (
          <p className="mt-1 pl-7 text-sm text-zinc-600">{partnerText(locale, "dashboard.overviewNoTasks")}</p>
        )}
        {rows.length > 2 ? (
          <details className="border-t border-zinc-100">
            <summary className="cursor-pointer py-2 text-xs font-semibold text-emerald-700">{partnerText(locale, "dashboard.openAll")} ({rows.length})</summary>
            <ul className="divide-y divide-zinc-100">{rows.slice(2)}</ul>
          </details>
        ) : null}
      </section>
    </div>
  );
}
