import { Search } from "lucide-react";

import { CatalogSearch } from "../../catalog/components/CatalogSearch";
import { NotificationBell } from "@/src/modules/notifications/components/NotificationBell";
import type { PartnerWorkspaceShellContext } from "./PartnerLayout";
import { UserMenu } from "./UserMenu";
import { QuickActionsMenu } from "./QuickActionsMenu";
import { PartnerCartLink } from "./PartnerCartLink";
import { CartSelector } from "../../orders/components/CartWorkspaceControls";
import { productNavigationAccess } from "./active-navigation";
import { getOrdersCopy, partnerText, type PartnerTranslationKey } from "../../partner-locale";

export function PartnerHeader({ context }: { context: PartnerWorkspaceShellContext }) {
  const t = (key: PartnerTranslationKey) => partnerText(context.locale, key);
  const { cartAvailable, catalogAvailable } = productNavigationAccess(context.navigation);
  return (
    <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 bg-white px-4 py-2 lg:px-6" data-partner-header>
      <div data-mobile-brand className="min-w-0 lg:hidden">
        <strong>NOVOTECH</strong>
        <span>{t("shell.partnerCabinet")}</span>
      </div>
      <div className="order-3 col-span-2 flex min-w-0 lg:order-none lg:col-span-1" data-partner-header-search>
        {catalogAvailable ? <CatalogSearch capabilities={context.productCard} workspace={{ label: t("shell.globalSearch"), placeholder: t("shell.globalSearchPlaceholder") }} /> : <form action="/cabinet/search" className="w-full" role="search">
        <label className="sr-only" htmlFor="partner-global-search">{t("shell.globalSearch")}</label>
        <div className="relative w-full">
          <Search aria-hidden="true" className="absolute left-3 top-3.5 size-4 text-zinc-400" />
          <input className="h-11 w-full rounded-md border border-zinc-300 bg-zinc-50 pl-9 pr-3 text-sm outline-none transition focus:border-emerald-600 focus:bg-white focus:ring-2 focus:ring-emerald-100" id="partner-global-search" name="q" placeholder={t("shell.globalSearchPlaceholder")} type="search" />
        </div>
      </form>}
      </div>
      <div className="flex min-w-0 items-center justify-end gap-2" data-testid="partner-header-actions">
        <QuickActionsMenu actions={context.quickActions} />
        <NotificationBell
          initialSummary={context.notificationSummary}
          key={`${context.notificationSummary.unreadCount}:${context.notificationSummary.items[0]?.id ?? "empty"}:${context.notificationSummary.items[0]?.readAt ?? "unread"}`}
        />
        {cartAvailable ? (
          <>
          <div className="hidden lg:contents"><CartSelector /></div>
          <PartnerCartLink cartLabel={t("shell.cart")} initialCount={context.cartItemCount} positionsLabel={getOrdersCopy(context.locale).units} />
          </>
        ) : null}
        <UserMenu context={context} />
      </div>
    </header>
  );
}
