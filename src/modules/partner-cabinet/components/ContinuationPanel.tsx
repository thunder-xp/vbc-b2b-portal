"use client";

import { ChevronRight, FileText, ShoppingCart } from "lucide-react";
import type { ReactNode } from "react";
import { useCartWorkspace } from "../../orders/components/CartWorkspaceProvider";
import { partnerText, type PartnerLocale } from "../../partner-locale";
import { DashboardTrackedLink } from "./DashboardTrackedLink";
import styles from "./OperationalDashboard.module.css";

type Task = { title: string; status: string; action: string; href: string };

export function ContinuationPanel({ locale, proposal, draft, canUseCart, catalogHref, createEstimate, children }: {
  locale: PartnerLocale;
  proposal: (Task & { type: string; resumeCartId?: string }) | null;
  draft: Task | null;
  canUseCart: boolean;
  catalogHref?: string | null;
  createEstimate: ReactNode;
  children: ReactNode;
}) {
  const { active, name, busy } = useCartWorkspace();
  const ro = locale === "ro";
  const cart = canUseCart && active && !busy && !active.submitting && active.positionCount > 0 ? {
    title: name.trim() || (ro ? "Coșul meu" : "Моя корзина"),
    status: `${active.positionCount} ${partnerText(locale, "dashboard.positionsShort")}`,
    action: ro ? "Continuă achiziția" : "Продолжить закупку",
    href: "/cabinet/cart",
  } : null;
  // A proposal can resume only the exact cart verified by the sales service.
  const resume = proposal?.type === "resume_checkout";
  const offer = resume && (!cart || active?.id !== proposal.resumeCartId) ? null : proposal;
  const primary = offer ?? cart ?? draft;
  if (!primary && !catalogHref && !createEstimate) return null;
  const rows = [cart, draft].filter((item): item is Task => !!item && item.href !== primary?.href);
  return (
    <div className={styles.continueWork} data-dashboard-section="priority-work">
      <section className={styles.hero} aria-labelledby="continue-work">
        {children}
        <div className={styles.heroCopy}>
          {primary ? (
            <>
              <h2 id="continue-work">{ro ? "Continuă lucrul" : "Продолжить работу"}</h2>
              <strong data-long={primary.title.length > 18 || undefined}>{primary.title}</strong>
              <p>{primary.status}</p>
              <DashboardTrackedLink className={styles.resume} href={primary.href}
                eventName="dashboard_continue_work_clicked"
                sourceSurface={primary === cart || (offer && resume) ? "dashboard_cart" : "dashboard_estimate"}
                metadataSafe={offer ? { opportunityType: offer.type } : undefined}>
                {primary.action}
              </DashboardTrackedLink>
            </>
          ) : (
            <>
              <h2 id="continue-work">{ro ? "Începe lucrul" : "Начать работу"}</h2>
              <strong>{catalogHref ? (ro ? "Alege echipamente" : "Подберите оборудование") : (ro ? "Devize și oferte" : "Сметы и КП")}</strong>
              {catalogHref && (
                <DashboardTrackedLink className={styles.resume} href={catalogHref}
                  eventName="dashboard_quick_action_clicked" sourceSurface="dashboard_shortcuts">
                  {ro ? "Deschide catalogul" : "Открыть каталог"}
                </DashboardTrackedLink>
              )}
            </>
          )}
        </div>
        {createEstimate}
      </section>
      {rows.map((task) => {
        const Icon = task === cart ? ShoppingCart : FileText;
        return (
          <DashboardTrackedLink key={task.href} className={styles.task} href={task.href}
            eventName="dashboard_continue_work_clicked" sourceSurface={task === cart ? "dashboard_cart" : "dashboard_estimate"}>
            <span className={styles.pill}><Icon size={21} aria-hidden /></span>
            <span><strong>{task.title}</strong><small>{task.status}</small></span>
            <span>{task.action}<ChevronRight aria-hidden size={16} /></span>
          </DashboardTrackedLink>
        );
      })}
      {draft && <DashboardTrackedLink className={styles.allDrafts} href="/cabinet/estimates?lifecycleStatus=draft"
        eventName="dashboard_quick_action_clicked" sourceSurface="dashboard_estimate">
        {ro ? "Toate ciornele" : "Все черновики"} <ChevronRight aria-hidden size={14} />
      </DashboardTrackedLink>}
    </div>
  );
}
