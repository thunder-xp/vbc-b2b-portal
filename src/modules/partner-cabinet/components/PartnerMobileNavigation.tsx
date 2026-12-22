"use client";

import { Menu } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

import type { WorkspaceNavigationItem } from "../services/workspace-capability.service";
import { PartnerSidebar } from "./PartnerSidebar";
import { usePartnerText } from "../../partner-locale";

export function PartnerMobileNavigation({
  companyName,
  hasWorkspaceAccess,
  navigation,
}: {
  companyName?: string | null;
  hasWorkspaceAccess: boolean;
  navigation: WorkspaceNavigationItem[];
}) {
  const t = usePartnerText();
  const [isOpen, setIsOpen] = useState(false);
  const dialogId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const query = useSearchParams().toString();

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
      <button
        aria-controls={dialogId}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={t("shell.openNavigation")}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-zinc-300 text-zinc-700 focus-visible:ring-2 focus-visible:ring-emerald-600 lg:hidden"
        onClick={() => setIsOpen(true)}
        type="button"
      >
        <Menu aria-hidden="true" className="size-5" />
      </button>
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
