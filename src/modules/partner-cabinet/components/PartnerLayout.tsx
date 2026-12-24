import { PartnerCardInput } from "../../catalog/components/PartnerCardInput";
import "./appearance.css";
import "./workspace-shell.css";
import type { Appearance } from "./appearance";
import type { ReactNode } from "react";

import type { PartnerWorkspaceAccessState, ProductCardCapabilityModel, WorkspaceNavigationItem } from "../services";
import type { WorkspaceQuickActionDto } from "../services";
import type { NotificationSummary } from "../../notifications";
import { PresentationBoundary } from "../../customer-presentation/PresentationBoundary";
import { PartnerPageBreadcrumbs } from "./PartnerPageBreadcrumbs";
import { PartnerHeader } from "./PartnerHeader";
import { PartnerMobileNavigation } from "./PartnerMobileNavigation";
import { PartnerLocaleProvider, type PartnerLocale } from "../../partner-locale";
import { CartWorkspaceProvider } from "../../orders/components/CartWorkspaceProvider";
import type { CartHeaderDto } from "../../orders/services/cart.service";
import { LiveCommerceSelectionProvider } from "../../catalog/components/LiveCommerceSelectionProvider";
import { PartnerDesktopSidebar } from "./PartnerDesktopSidebar";
import formStyles from "./PartnerFormStandard.module.css";
import feedbackStyles from "./PartnerFeedbackStandard.module.css";
import selectionStyles from "./PartnerSelectionStandard.module.css";
import styles from "./PartnerTableStandard.module.css";

export type PartnerWorkspaceShellContext = {
  locale: PartnerLocale;
  selectionScope?: string;
  userDisplayName: string;
  userEmail: string;
  companyName: string | null;
  membershipRole: string | null;
  membershipRoleCode: string | null;
  companyLogoUrl: string | null;
  partnerStatus: string | null;
  quickActions: WorkspaceQuickActionDto[];
  accessState: PartnerWorkspaceAccessState;
  navigation: WorkspaceNavigationItem[];
  cartItemCount: number;
  cartWorkspace?: CartHeaderDto | null;
  notificationSummary: NotificationSummary;
  productCard?: ProductCardCapabilityModel;
  canAddSelectionToCart?: boolean;
  canCreateEstimateFromSelection?: boolean;
  canManagePurchasingLists?: boolean;
  appearance?: Appearance;
  sidebarCollapsed?: boolean;
};

export function PartnerLayout({
  children,
  context,
}: {
  children: ReactNode;
  context: PartnerWorkspaceShellContext;
}) {
  const hasWorkspaceAccess = context.accessState === "active" || context.accessState === "missing_price_type";

  return (
    <PartnerLocaleProvider locale={context.locale}>
    <PresentationBoundary />
    <CartWorkspaceProvider key={context.selectionScope} initial={context.cartWorkspace ?? null}>
    <LiveCommerceSelectionProvider scope={context.selectionScope} canAddToCart={Boolean(context.canAddSelectionToCart)} canCreateEstimate={Boolean(context.canCreateEstimateFromSelection)} canSaveAsKit={Boolean(context.canManagePurchasingLists)}>
    <div className="group/partner-shell min-h-screen overflow-x-clip bg-zinc-50 text-zinc-950" data-partner-portal data-appearance={context.appearance?.choice ?? "LIGHT"} data-sidebar-collapsed={context.sidebarCollapsed ? "true" : "false"} lang={context.locale}>
      <PartnerCardInput />
      <PartnerDesktopSidebar
        companyName={context.companyName}
        hasWorkspaceAccess={hasWorkspaceAccess}
        initialCollapsed={Boolean(context.sidebarCollapsed)}
        navigation={context.navigation}
      />
      <div data-partner-main-shell>
        <PartnerHeader
          context={context}
          mobileNavigation={(
            <PartnerMobileNavigation
              hasWorkspaceAccess={hasWorkspaceAccess}
              companyName={context.companyName}
              navigation={context.navigation}
            />
          )}
        />
        <PartnerPageBreadcrumbs locale={context.locale} />
        <main className={`${styles.tableStandard} ${formStyles.formStandard} ${selectionStyles.selectionStandard} ${feedbackStyles.feedbackStandard} px-4 py-4 lg:px-6`} data-partner-content>{children}</main>
      </div>
    </div>
    </LiveCommerceSelectionProvider>
    </CartWorkspaceProvider>
    </PartnerLocaleProvider>
  );
}
