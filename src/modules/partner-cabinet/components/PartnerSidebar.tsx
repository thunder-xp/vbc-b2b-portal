"use client";

import {
  ChevronDown,
  ChevronRight,
  Gauge,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import type { WorkspaceCapabilityKey, WorkspaceNavigationItem } from "../services";
import { isCatalogDiscoveryLocation } from "../../catalog/services/catalog-route-state";
import { activeNavigationKey, productNavigationAccess } from "./active-navigation";
import { NavigationPendingIndicator } from "./NavigationPendingIndicator";
import { partnerNavigationIcons, type PartnerNavigationIconKey } from "./partner-navigation-icons";
import { purchaseHistoryCopy } from "../../partner-locale/purchase-history-copy";
import { partnerNavigationLabel, usePartnerLocale, usePartnerText } from "../../partner-locale";

const dashboardNavigationOrder: readonly WorkspaceCapabilityKey[] = ["dashboard"];
const catalogNavigationOrder: readonly WorkspaceCapabilityKey[] = ["catalog"];
const businessNavigationOrder: readonly WorkspaceCapabilityKey[] = ["offers"];
const supportNavigationOrder: readonly WorkspaceCapabilityKey[] = ["warranty", "support", "knowledge_base"];

const selectionNavigationOrder: readonly WorkspaceCapabilityKey[] = [
  "purchasing_lists",
  "purchase_templates",
  "comparison",
];
const projectNavigationOrder: readonly WorkspaceCapabilityKey[] = [
  "reservations",
  "solution_selection",
  "projects",
];
const estimatesNavigationOrder: readonly WorkspaceCapabilityKey[] = ["proposals", "customers", "nomenclature", "proposal_generator"];
const commercialNavigationOrder: readonly WorkspaceCapabilityKey[] = ["orders", "finance", "documents"];
const expertiseNavigationOrder: readonly WorkspaceCapabilityKey[] = ["expertise_lab", "expertise_academy"];
const installationNavigationOrder: readonly WorkspaceCapabilityKey[] = ["installation_marketplace", "installation_profile"];
const loyaltyNavigationOrder: readonly WorkspaceCapabilityKey[] = ["loyalty_affiliate", "loyalty_bonus"];

type SidebarNavigationItem = Omit<WorkspaceNavigationItem, "key"> & { key: PartnerNavigationIconKey };

const COLLAPSED_TOP_LEVEL_CLASS = "min-h-10 w-full justify-center gap-0 px-2 py-2";

function SidebarIconSlot({ active = false, icon: Icon }: { active?: boolean; icon: typeof Gauge }) {
  return <span className={`inline-flex size-[18px] shrink-0 items-center justify-center ${active ? "text-emerald-700" : ""}`} data-sidebar-icon-slot>
    <Icon aria-hidden="true" className="size-[18px] shrink-0" />
  </span>;
}

function SidebarSection({
  children,
  collapsed = false,
  id,
  title,
}: {
  children: ReactNode;
  collapsed?: boolean;
  id: string;
  title: string;
}) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className="px-1 py-1"
      data-sidebar-section={id}
    >
      <h2
        className={collapsed ? "sr-only" : "px-3 pb-1 text-xs font-medium text-zinc-500"}
        id={titleId}
      >
        {title}
      </h2>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

function NavigationItem({
  expanded = true,
  hasWorkspaceAccess,
  item,
  onNavigate,
  activeKey,
  sidebarCollapsed = false,
  submenu = false,
}: {
  expanded?: boolean;
  hasWorkspaceAccess: boolean;
  item: SidebarNavigationItem;
  onNavigate?: () => void;
  activeKey: string | undefined;
  sidebarCollapsed?: boolean;
  submenu?: boolean;
}) {
  const t = usePartnerText();
  const [intentPrefetch, setIntentPrefetch] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(null);
  const Icon = partnerNavigationIcons[item.key];
  const enabled = Boolean(hasWorkspaceAccess && item.availability === "available" && item.href);
  const allowPrefetch = item.key !== "opportunities";
  const active = enabled && activeKey === item.key;
  const spacing = sidebarCollapsed
    ? `${COLLAPSED_TOP_LEVEL_CLASS} ${submenu ? "relative before:absolute before:left-0 before:top-1/2 before:h-px before:w-4 before:-translate-y-px" : ""}`
    : submenu
    ? "relative min-h-9 gap-2 py-2 pl-3 pr-2 text-[13px] before:absolute before:-left-2 before:top-1/2 before:h-px before:w-2 before:-translate-y-px"
    : "min-h-10 gap-3 px-3 py-2 text-sm";
  const connectorColor = submenu
    ? active
      ? "before:bg-transparent"
      : "before:bg-transparent"
    : "";
  const fontWeight = submenu
    ? active
      ? "font-semibold"
      : "font-medium"
    : "font-semibold";

  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  }, []);

  const startHoverPrefetch = () => {
    if (intentPrefetch || hoverTimer.current) return;
    hoverTimer.current = setTimeout(() => {
      hoverTimer.current = null;
      setIntentPrefetch(true);
    }, 100);
  };

  const cancelHoverPrefetch = () => {
    if (!hoverTimer.current) return;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };

  if (!enabled) {
    return (
      <span
        aria-label={sidebarCollapsed ? item.label : undefined}
        className={`flex items-center rounded-lg font-normal text-zinc-500 ${spacing} ${connectorColor}`}
        data-sidebar-submenu-item={submenu ? "true" : undefined}
        data-sidebar-top-level={submenu ? undefined : "true"}
      >
        <SidebarIconSlot icon={Icon} />
        <span className={sidebarCollapsed ? "sr-only" : "min-w-0 flex-1 whitespace-nowrap"}>{item.label}</span>
        {sidebarCollapsed ? null : <span className="shrink-0 text-[10px] font-semibold uppercase">{t("common.comingSoon")}</span>}
      </span>
    );
  }

  return (
    <Link
      aria-current={active ? "page" : undefined}
      aria-label={sidebarCollapsed ? item.label : undefined}
      className={`flex items-center rounded-lg ${fontWeight} outline-none transition-colors focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white ${spacing} ${connectorColor} ${
        active
          ? "bg-emerald-50 text-emerald-800 shadow-[inset_3px_0_0_#138451]"
          : "text-slate-800 hover:bg-zinc-100 hover:text-emerald-800"
      }`}
      href={item.href!}
      data-sidebar-submenu-item={submenu ? "true" : undefined}
      data-sidebar-top-level={submenu ? undefined : "true"}
      onClick={onNavigate}
      onFocus={allowPrefetch ? () => setIntentPrefetch(true) : undefined}
      onMouseEnter={allowPrefetch ? startHoverPrefetch : undefined}
      onMouseLeave={cancelHoverPrefetch}
      prefetch={allowPrefetch && intentPrefetch}
      tabIndex={expanded ? undefined : -1}
      title={sidebarCollapsed ? item.label : undefined}
    >
      <SidebarIconSlot active={active} icon={Icon} />
      <span className={sidebarCollapsed ? "sr-only" : "min-w-0 flex-1 whitespace-nowrap"}>{item.label}</span>
      {sidebarCollapsed ? null : <NavigationPendingIndicator />}
    </Link>
  );
}

function ExpandableNavigationGroup({
  expanded,
  icon: Icon,
  hasWorkspaceAccess,
  id,
  items,
  label,
  onNavigate,
  onToggle,
  activeKey,
  activeChildLabel,
  children,
  routeActiveOverride,
  sidebarCollapsed = false,
}: {
  children?: ReactNode;
  routeActiveOverride?: boolean;
  activeChildLabel?: string;
  sidebarCollapsed?: boolean;
  icon: typeof Gauge;
  expanded: boolean;
  hasWorkspaceAccess: boolean;
  id: string;
  items: SidebarNavigationItem[];
  label: string;
  onNavigate?: () => void;
  onToggle: () => void;
  activeKey: string | undefined;
}) {
  const routeActive = routeActiveOverride ?? items.some((item) => activeKey === item.key);
  const visualExpanded = expanded;
  const Chevron = visualExpanded ? ChevronDown : ChevronRight;
  const activeChild = activeChildLabel ?? items.find((item) => activeKey === item.key)?.label;
  const accessibleLabel = sidebarCollapsed && activeChild ? `${label}: ${activeChild}` : label;

  if (items.length === 0 && !children) return null;

  return (
    <div>
      <button
        aria-controls={id}
        aria-expanded={visualExpanded}
        aria-label={sidebarCollapsed ? accessibleLabel : undefined}
        className={`flex w-full items-center rounded-lg text-left text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white ${sidebarCollapsed ? COLLAPSED_TOP_LEVEL_CLASS : "min-h-10 gap-3 px-3 py-2"} ${
          routeActive ? "text-emerald-800" : "text-slate-800 hover:bg-zinc-100 hover:text-emerald-800"
        }`}
        onClick={onToggle}
        data-sidebar-top-level="true"
        type="button"
        title={sidebarCollapsed ? accessibleLabel : undefined}
      >
        <SidebarIconSlot active={routeActive} icon={Icon} />
        <span className={sidebarCollapsed ? "sr-only" : "min-w-0 flex-1 whitespace-nowrap"}>{label}</span>
        {sidebarCollapsed ? null : <Chevron aria-hidden="true" className="size-4 shrink-0" />}
      </button>
      <div
        aria-hidden={!visualExpanded}
        data-navigation-panel={visualExpanded ? "open" : "closed"}
        className={`grid ${
          visualExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
        id={id}
      >
        <div className="overflow-hidden">
          <div className={sidebarCollapsed ? "relative space-y-0 before:absolute before:left-0 before:top-0 before:bottom-5 before:w-px before:bg-transparent" : "ml-3 space-y-0.5 py-1 pl-1"}>
            {children}
            {items.map((item) => (
              <NavigationItem
                expanded={visualExpanded}
                sidebarCollapsed={sidebarCollapsed}
                hasWorkspaceAccess={hasWorkspaceAccess}
                item={item}
                key={item.key}
                onNavigate={onNavigate}
                activeKey={activeKey}
                submenu
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PartnerSidebar({
  collapsed = false,
  hasWorkspaceAccess = true,
  idPrefix = "",
  navigation,
  onCollapsedChange,
  onDismiss,
  onNavigate,
}: {
  collapsed?: boolean;
  companyName?: string | null;
  hasWorkspaceAccess?: boolean;
  idPrefix?: string;
  navigation: WorkspaceNavigationItem[];
  onCollapsedChange?: (collapsed: boolean) => void;
  onDismiss?: () => void;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { catalogAvailable, quickProductAvailable } = productNavigationAccess(navigation);
  const canSelectProducts = hasWorkspaceAccess && quickProductAvailable;
  const repeatRoute = pathname === "/cabinet/repeat-purchase" && hasWorkspaceAccess;
  const activeKey = catalogAvailable && pathname === "/cabinet/catalog" && isCatalogDiscoveryLocation(searchParams)
    ? "catalog_full"
    : activeNavigationKey(pathname, searchParams, [
    ...(repeatRoute ? [{ key: "repeat_purchase", href: pathname }] : []),
    ...navigation.filter((item) => item.availability === "available"),
    ...(catalogAvailable ? [{ key: "catalog_full", href: "/cabinet/catalog?view=all" }] : []),
    ...(canSelectProducts ? [{ key: "product_selection", href: "/cabinet/quick-order" }] : []),
  ]);
  const locale = usePartnerLocale();
  const t = usePartnerText();
  const navigationByKey = new Map(navigation.map((item) => [item.key, { ...item, label: partnerNavigationLabel(locale, item.key) }]));
  const dashboardNavigation = dashboardNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const productNavigation = catalogNavigationOrder.flatMap<SidebarNavigationItem>((key) => {
    const item = navigationByKey.get(key);
    return item && item.href ? [
      { ...item, key: "catalog", label: t("nav.sidebar.showcase"), href: "/cabinet/catalog" },
      { ...item, key: "catalog_full", label: partnerNavigationLabel(locale, "catalog"), href: "/cabinet/catalog?view=all" },
    ] : [];
  });
  const opportunities = navigationByKey.get("opportunities");
  const showOpportunities = hasWorkspaceAccess && opportunities?.availability === "available" && Boolean(opportunities.href);
  const businessNavigation: SidebarNavigationItem[] = businessNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const orders = navigationByKey.get("orders");
  if (repeatRoute && orders?.availability === "available") {
    businessNavigation.unshift({ ...orders, key: "repeat_purchase", href: pathname, label: purchaseHistoryCopy(locale).products });
  }
  const supportNavigation = supportNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const estimatesNavigation = estimatesNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    if (!item) return [];
    return [item];
  });
  const selectionNavigation = selectionNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const projectNavigation = projectNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const commercialNavigation = commercialNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const installationNavigation = installationNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const expertiseNavigation = expertiseNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const loyaltyNavigation = loyaltyNavigationOrder.flatMap((key) => {
    const item = navigationByKey.get(key);
    return item ? [item] : [];
  });
  const activeGroupId = [
    ["products-navigation", productNavigation],
    ["purchases-navigation", [...businessNavigation, { key: "product_selection" }]],
    ["collections-navigation", selectionNavigation],
    ["project-protection-navigation", projectNavigation],
    ["estimates-navigation", estimatesNavigation],
    ["orders-finance-navigation", commercialNavigation],
    ["expertise-navigation", expertiseNavigation],
    ["installation-navigation", installationNavigation],
    ["loyalty-navigation", loyaltyNavigation],
    ["support-navigation", supportNavigation],
  ].find(([, items]) => (items as SidebarNavigationItem[]).some((item) => activeKey === item.key))?.[0] as string | undefined;
  const [openGroupId, setOpenGroupId] = useState<string | null>(() => activeGroupId ?? null);
  const destination = `${pathname}:${activeKey ?? ""}`;
  const [previousDestination, setPreviousDestination] = useState(destination);
  if (destination !== previousDestination) {
    setPreviousDestination(destination);
    setOpenGroupId(activeGroupId ?? null);
  }

  const groupProps = (id: string) => ({
    id: idPrefix + id,
    expanded: openGroupId === id,
    onToggle: () => {
      if (collapsed) {
        setOpenGroupId((current) => current === id ? null : id);
        return;
      }
      setOpenGroupId((current) => current === id ? (activeGroupId === id ? id : null) : id);
    },
    sidebarCollapsed: collapsed,
  });
  const hasBusinessSection = dashboardNavigation.length > 0 || commercialNavigation.length > 0;
  const hasProductsSection = showOpportunities || productNavigation.length > 0 || canSelectProducts || businessNavigation.length > 0 || selectionNavigation.length > 0;
  const hasSalesSection = estimatesNavigation.length > 0 || installationNavigation.length > 0 || projectNavigation.length > 0;
  const hasSupportSection = expertiseNavigation.length > 0 || loyaltyNavigation.length > 0 || supportNavigation.length > 0;

  return (
    <aside
      className="flex h-full min-h-0 flex-col overflow-hidden border-r border-zinc-200 bg-white text-slate-900"
    >
      <div className={`shrink-0 border-b border-zinc-100 ${collapsed ? "px-2 py-3 text-center" : "px-5 py-2"}`}>
        <div className={`flex ${collapsed ? "flex-col items-center gap-2" : "items-start justify-between gap-3"}`}>
          <div className="min-w-0">
            <p className={`${collapsed ? "text-[10px] tracking-[0.08em]" : "text-[22px] tracking-tight"} font-bold uppercase text-emerald-700`}>NOVOTECH</p>
            {collapsed ? null : <>
              <p className="mt-0.5 text-xs font-medium text-zinc-600">{t("shell.partnerCabinet")}</p>
            </>}
          </div>
          {onDismiss ? <button
            aria-label={t("shell.closeNavigation")}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-slate-800 hover:bg-zinc-100 hover:text-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-400"
            onClick={onDismiss}
            type="button"
          >
            <X aria-hidden="true" className="size-5" />
          </button> : null}
          {onCollapsedChange ? <button
            aria-label={t(collapsed ? "shell.expandNavigation" : "shell.collapseNavigation")}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-slate-600 outline-none hover:bg-zinc-100 hover:text-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-400"
            data-sidebar-collapse-toggle
            onClick={() => onCollapsedChange(!collapsed)}
            title={t(collapsed ? "shell.expandNavigation" : "shell.collapseNavigation")}
            type="button"
          >
            {collapsed ? <PanelLeftOpen aria-hidden="true" className="size-4" /> : <PanelLeftClose aria-hidden="true" className="size-4" />}
          </button> : null}
        </div>
      </div>

      <nav aria-label={t("shell.workspaceNavigation")} className={`min-h-0 flex-1 overflow-y-auto overscroll-contain py-2 max-lg:[&_a]:min-h-11 max-lg:[&_button]:min-h-11 ${collapsed ? "px-1.5" : "px-2"}`}>
        <div className="space-y-2">
          {hasBusinessSection && <SidebarSection collapsed={collapsed} id="business" title={t("nav.section.business")}>
            {dashboardNavigation.map((item) => (
              <NavigationItem hasWorkspaceAccess={hasWorkspaceAccess} item={item} key={item.key} onNavigate={onNavigate} activeKey={activeKey} sidebarCollapsed={collapsed} />
            ))}

            <ExpandableNavigationGroup {...groupProps("orders-finance-navigation")} hasWorkspaceAccess={hasWorkspaceAccess} icon={partnerNavigationIcons.orders_finance_group} items={commercialNavigation} label={t("nav.group.ordersFinance")} onNavigate={onNavigate} activeKey={activeKey} />
          </SidebarSection>}

          {hasProductsSection && <SidebarSection collapsed={collapsed} id="products" title={t("nav.section.products")}>
            <ExpandableNavigationGroup
              {...groupProps("products-navigation")}
              hasWorkspaceAccess={hasWorkspaceAccess}
              icon={partnerNavigationIcons.products_group}
              items={productNavigation}
              label={t("nav.group.products")}
              onNavigate={onNavigate}
              activeKey={activeKey}
            />

          {(canSelectProducts || businessNavigation.length > 0) && <ExpandableNavigationGroup
            {...groupProps("purchases-navigation")}
            hasWorkspaceAccess={hasWorkspaceAccess}
            icon={partnerNavigationIcons.purchases_group}
            items={businessNavigation}
            label={t("nav.group.purchases")}
            onNavigate={onNavigate}
            activeKey={activeKey}
            routeActiveOverride={activeGroupId === "purchases-navigation"}
            activeChildLabel={activeKey === "product_selection" ? t("nav.group.productSelection") : undefined}
          >
            {canSelectProducts && <NavigationItem
              expanded={openGroupId === "purchases-navigation"}
              sidebarCollapsed={collapsed}
              hasWorkspaceAccess={hasWorkspaceAccess}
              item={{ ...navigationByKey.get("catalog")!, key: "product_selection", label: t("nav.group.productSelection"), href: "/cabinet/quick-order", icon: "solution_selection" }}
              onNavigate={onNavigate}
              activeKey={activeKey}
              submenu
            />}
          </ExpandableNavigationGroup>}

          <ExpandableNavigationGroup
            {...groupProps("collections-navigation")}
            hasWorkspaceAccess={hasWorkspaceAccess}
            icon={partnerNavigationIcons.collections_group}
            items={selectionNavigation}
            label={t("nav.group.collections")}
            onNavigate={onNavigate}
            activeKey={activeKey}
          />
          {showOpportunities && <NavigationItem
            item={opportunities}
            hasWorkspaceAccess={hasWorkspaceAccess}
            onNavigate={onNavigate}
            activeKey={activeKey}
            sidebarCollapsed={collapsed}
          />}
          </SidebarSection>}

          {hasSalesSection && <SidebarSection collapsed={collapsed} id="sales" title={t("nav.section.sales")}>
          <ExpandableNavigationGroup
            hasWorkspaceAccess={hasWorkspaceAccess}
            icon={partnerNavigationIcons.estimates_group}
            items={estimatesNavigation}
            label={t("nav.group.estimates")}
            onNavigate={onNavigate}
            activeKey={activeKey}
            {...groupProps("estimates-navigation")}
          />

          <ExpandableNavigationGroup {...groupProps("installation-navigation")} hasWorkspaceAccess={hasWorkspaceAccess} icon={partnerNavigationIcons.installation_group} items={installationNavigation} label={t("nav.group.installationWorkspace")} onNavigate={onNavigate} activeKey={activeKey} />

          <ExpandableNavigationGroup {...groupProps("project-protection-navigation")} hasWorkspaceAccess={hasWorkspaceAccess} icon={partnerNavigationIcons.project_protection_group} items={projectNavigation} label={t("nav.group.projectProtection")} onNavigate={onNavigate} activeKey={activeKey} />
          </SidebarSection>}

          {hasSupportSection && <SidebarSection collapsed={collapsed} id="support" title={t("nav.section.support")}>
          <ExpandableNavigationGroup {...groupProps("expertise-navigation")} hasWorkspaceAccess={hasWorkspaceAccess} icon={partnerNavigationIcons.expertise_group} items={expertiseNavigation} label={t("nav.group.expertise")} onNavigate={onNavigate} activeKey={activeKey} />

          <ExpandableNavigationGroup {...groupProps("loyalty-navigation")} hasWorkspaceAccess={hasWorkspaceAccess} icon={partnerNavigationIcons.loyalty_group} items={loyaltyNavigation} label={t("nav.group.loyalty")} onNavigate={onNavigate} activeKey={activeKey} />

          <ExpandableNavigationGroup {...groupProps("support-navigation")} hasWorkspaceAccess={hasWorkspaceAccess} icon={partnerNavigationIcons.support_group} items={supportNavigation} label={t("nav.group.support")} onNavigate={onNavigate} activeKey={activeKey} />
          </SidebarSection>}
        </div>
      </nav>

    </aside>
  );
}
