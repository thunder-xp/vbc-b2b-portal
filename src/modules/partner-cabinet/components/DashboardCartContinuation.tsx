"use client";

import { ArrowRight } from "lucide-react";

import { useCartWorkspace } from "../../orders/components/CartWorkspaceProvider";
import { partnerText, type PartnerLocale } from "../../partner-locale";
import { DashboardTrackedLink } from "./DashboardTrackedLink";

export function DashboardCartContinuation({ locale, className }: { locale: PartnerLocale; className: string }) {
  const { active, name } = useCartWorkspace();
  if (!active || active.submitting || !active.positionCount) return null;
  return (
    <DashboardTrackedLink className={className} href="/cabinet/cart" eventName="dashboard_continue_work_clicked" sourceSurface="dashboard_cart">
      <span className="min-w-0">
        <span className="block truncate text-xs text-zinc-600">{name} · {active.positionCount} {partnerText(locale, "dashboard.positionsShort")}</span>
        {partnerText(locale, "dashboard.continueCart")}
      </span>
      <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
    </DashboardTrackedLink>
  );
}
