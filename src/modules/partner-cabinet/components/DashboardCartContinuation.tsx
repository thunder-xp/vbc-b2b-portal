"use client";

import { ChevronRight, ShoppingCart } from "lucide-react";

import { useCartWorkspace } from "../../orders/components/CartWorkspaceProvider";
import { partnerText, type PartnerLocale } from "../../partner-locale";
import { DashboardTrackedLink } from "./DashboardTrackedLink";

export function DashboardCartContinuation({ locale, className }: { locale: PartnerLocale; className: string }) {
  const { active, name } = useCartWorkspace();
  if (!active || active.submitting || !active.positionCount) return null;
  return (
    <DashboardTrackedLink className={className} href="/cabinet/cart" eventName="dashboard_continue_work_clicked" sourceSurface="dashboard_cart">
      <ShoppingCart aria-hidden className="size-10 shrink-0 rounded-lg bg-emerald-50 p-2 text-emerald-700" />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name}</span>
        <span className="text-[13px] font-normal text-zinc-600">{active.positionCount} {partnerText(locale, "dashboard.positionsShort")}</span>
      </span>
      <span className="hidden rounded-lg bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800 sm:inline">{locale === "ro" ? "Continuă" : "Продолжить"}</span>
      <ChevronRight aria-hidden className="size-4 shrink-0" />
    </DashboardTrackedLink>
  );
}
