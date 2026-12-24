import { selectionScope } from "@/src/modules/partner-cabinet/services/selection-scope";
import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { getPartnerWorkspaceContextAction } from "@/src/modules/partner-cabinet/actions/workspace-context.action";
import { createPartnerWorkspaceContextService } from "@/src/modules/partner-cabinet/actions/workspace-context.factory";
import type { PartnerWorkspaceContext } from "@/src/modules/partner-cabinet/services/workspace-context.service";
import { partnerAppearance } from "@/src/modules/partner-cabinet/components/appearance";
import { PartnerLayout } from "@/src/modules/partner-cabinet/components/PartnerLayout";
import { buildQuickActions } from "@/src/modules/partner-cabinet/services";
import { WorkspaceAccessState } from "@/src/modules/partner-cabinet/components/WorkspaceAccessState";
import { getNotificationSummaryAction } from "@/src/modules/notifications/actions/notification.actions";
import { getCartWorkspaceAction } from "@/src/modules/orders/actions/cart.actions";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };
export const metadata: Metadata = { robots: { index: false, follow: false } };

async function loadCartHeader(context: PartnerWorkspaceContext) {
  const summary = await createPartnerWorkspaceContextService().getCartHeader(context);
  if (summary !== undefined) return summary;
  const workspaceResult = await getCartWorkspaceAction();
  return workspaceResult?.success ? workspaceResult.data : null;
}

export default async function CabinetLayout({ children }: { children: ReactNode }) {
  const [result, locale, cookieStore] = await Promise.all([getPartnerWorkspaceContextAction(), getPartnerLocale(), cookies()]);

  if (!result.success) {
    if (result.errorCode === "AUTH_REQUIRED") redirect("/auth/sign-in");
    return <WorkspaceAccessState locale={locale} state="unavailable" />;
  }

  const context = result.data;
  if (context.accessState === "internal") redirect("/admin");
  if (context.accessState === "missing_profile") redirect("/onboarding/profile");
  if (context.accessState === "pending_approval" || context.accessState === "rejected") {
    redirect("/onboarding/waiting");
  }

  const [cartWorkspace, notificationSummaryResult, appearance] = await Promise.all([
    loadCartHeader(context),
    getNotificationSummaryAction(),
    partnerAppearance(context.userId),
  ]);
  const shell = {
    appearance,
    locale,
    selectionScope: selectionScope(context),
    userDisplayName: context.userDisplayName,
    userEmail: context.userEmail,
    companyName: context.companyName,
    membershipRole: context.membershipRole,
    membershipRoleCode: context.membershipRoleCode,
    companyLogoUrl: context.companyLogoUrl,
    partnerStatus: context.capabilities.productCard.showPartnerPrice ? context.priceTypeName : null,
    quickActions: buildQuickActions(context.capabilities.navigation),
    accessState: context.accessState,
    navigation: context.capabilities.navigation,
    cartWorkspace,
    cartItemCount: cartWorkspace?.carts.find((cart) => cart.id === cartWorkspace.activeCartId)?.totalUnitCount ?? 0,
    notificationSummary: notificationSummaryResult.success
      ? notificationSummaryResult.data
      : { unreadCount: 0, items: [] },
    productCard: context.capabilities.productCard,
    canAddSelectionToCart: context.capabilities.productCard.canAddToOrder,
    canCreateEstimateFromSelection: context.capabilities.canCreateCommercialProposal,
    canManagePurchasingLists: context.capabilities.productCard.canManagePurchasingLists,
    sidebarCollapsed: cookieStore.get("partner_sidebar_collapsed")?.value === "1",
  };

  if (context.accessState === "suspended") {
    return <PartnerLayout context={shell}><WorkspaceAccessState locale={locale} state="suspended" /></PartnerLayout>;
  }
  if (context.accessState === "missing_membership") {
    return <PartnerLayout context={shell}><WorkspaceAccessState locale={locale} state="missing_membership" /></PartnerLayout>;
  }
  if (context.accessState === "missing_company") {
    return <PartnerLayout context={shell}><WorkspaceAccessState locale={locale} state="missing_company" /></PartnerLayout>;
  }

  return <PartnerLayout context={shell}>{children}</PartnerLayout>;
}
