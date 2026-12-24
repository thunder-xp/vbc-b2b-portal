"use client";

import Link from "next/link";
import { Home, LayoutGrid, FileText, Menu } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import type { WorkspaceNavigationItem } from "../services/workspace-capability.service";
import { PartnerSidebar } from "./PartnerSidebar";
import { PartnerCartLink } from "./PartnerCartLink";
import { activeNavigationKey, fullCatalogHref } from "./active-navigation";
import { getOrdersCopy, usePartnerLocale, usePartnerText } from "../../partner-locale";

export function PartnerMobileNavigation({
  cartItemCount = 0,
  companyName,
  hasWorkspaceAccess,
  navigation,
}: {
  cartItemCount?: number;
  companyName?: string | null;
  hasWorkspaceAccess: boolean;
  navigation: WorkspaceNavigationItem[];
}) {
  const t = usePartnerText();
  const [isOpen, setIsOpen] = useState(false);
  const dialogId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const params = useSearchParams();
  const query = params.toString();
  const locale = usePartnerLocale();
  const ro = locale === "ro";
  const allowed = navigation.filter((item) => hasWorkspaceAccess && item.availability === "available" && item.href);
  const current = activeNavigationKey(pathname, params, allowed);
  const tabs = [
    { key: "dashboard", label: ro ? "Acasă" : "Главная", Icon: Home },
    { key: "catalog", label: ro ? "Catalog" : "Каталог", Icon: LayoutGrid },
    { key: "cart", label: t("shell.cart"), Icon: null },
    { key: "proposals", label: ro ? "Devize" : "Сметы", Icon: FileText },
  ];
  const menuActive = isOpen || !tabs.some(({ key }) => key === current);

  // Back/forward and query-defined views can change the destination without a link click.
  useEffect(() => {
    if (dialogRef.current?.open) dialogRef.current.close();
  }, [pathname, query]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;

    const desktop = window.matchMedia("(min-width: 64rem)");
    const onResize = () => {
      if (desktop.matches) dialog.close();
    };
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    dialog.showModal();
    root.style.overflow = "hidden";
    desktop.addEventListener("change", onResize);
    dialog.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: "nearest" });
    return () => {
      desktop.removeEventListener("change", onResize);
      root.style.overflow = previousOverflow;
    };
  }, [isOpen]);

  const close = () => dialogRef.current?.close();

  return (
    <>
      <nav className="lg:hidden" data-partner-bottom aria-label={ro ? "Navigare principală" : "Основная навигация"}>
        {tabs.map(({ key, label, Icon }) => {
          const item = allowed.find((entry) => entry.key === key);
          if (!item?.href) return null;
          const active = !isOpen && current === key;
          if (!Icon) return <PartnerCartLink cartLabel={label} initialCount={cartItemCount} key={key}
            mobile={{ href: item.href, current: active }} positionsLabel={getOrdersCopy(locale).units} />;
          return (
            <Link aria-current={active ? "page" : undefined} key={key} href={key === "catalog" ? fullCatalogHref : item.href} prefetch={false}>
              <span><Icon aria-hidden size={23} /></span>
              {label}
            </Link>
          );
        })}
        <button
          aria-controls={dialogId}
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          aria-label={t("shell.openNavigation")}
          data-active={menuActive || undefined}
          onClick={() => setIsOpen(true)}
          type="button"
        >
          <span><Menu aria-hidden size={23} /></span>
          {ro ? "Meniu" : "Меню"}
        </button>
      </nav>
      <dialog
        data-workspace-drawer
        aria-label={t("shell.workspaceNavigation")}
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none max-w-full overflow-hidden border-0 bg-white p-0 backdrop:bg-zinc-950/40"
        id={dialogId}
        onCancel={close}
        onClick={(event) => { if (event.target === event.currentTarget) close(); }}
        onClose={() => setIsOpen(false)}
        ref={dialogRef}
      >
        {isOpen && (
          <PartnerSidebar
            companyName={companyName}
            hasWorkspaceAccess={hasWorkspaceAccess}
            idPrefix={`${dialogId}-`}
            navigation={navigation}
            onDismiss={close}
            onNavigate={close}
          />
        )}
      </dialog>
    </>
  );
}
