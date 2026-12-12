"use client";

import { SlidersHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const closeEvent = (panelId: string) => `catalog-filter-close:${panelId}`;

export function CatalogFilterToggle({ closeLabel, panelId, selectedCount, square, triggerLabel }: {
  closeLabel: string;
  panelId: string;
  selectedCount: number;
  square: boolean;
  triggerLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const panel = document.getElementById(panelId);
    if (!panel) return;
    panel.dataset.open = open ? "true" : "false";
    if (open) {
      panel.setAttribute("aria-modal", "true");
      panel.setAttribute("role", "dialog");
      panel.querySelector<HTMLElement>("button, a, input, select, summary, [tabindex]:not([tabindex='-1'])")?.focus();
    } else {
      panel.removeAttribute("aria-modal");
      panel.removeAttribute("role");
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const close = () => {
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    const breakpoint = window.matchMedia?.("(min-width: 1024px)");
    const onResize = () => { if (breakpoint?.matches) setOpen(false); };
    breakpoint?.addEventListener?.("change", onResize);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...panel.querySelectorAll<HTMLElement>("button, a, input, select, summary, [tabindex]:not([tabindex='-1'])")]
        .filter((item) => !item.matches(":disabled, input[type=hidden]") && (item.tagName === "SUMMARY" || !item.closest("details:not([open])")));
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    const handleClick = (event: MouseEvent) => {
      if ((event.target as Element).closest("a") && !panel.hasAttribute("data-results-button")) close();
    };
    window.addEventListener(closeEvent(panelId), close);
    document.addEventListener("keydown", handleKeyDown);
    panel.addEventListener("click", handleClick);
    return () => {
      document.body.style.overflow = previousOverflow;
      breakpoint?.removeEventListener?.("change", onResize);
      window.removeEventListener(closeEvent(panelId), close);
      document.removeEventListener("keydown", handleKeyDown);
      panel.removeEventListener("click", handleClick);
    };
  }, [open, panelId]);

  return <>
    <button aria-controls={panelId} aria-expanded={open} className={`inline-flex h-11 items-center justify-center gap-2 border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-900 lg:hidden ${square ? "" : "rounded-md"}`} onClick={() => setOpen(true)} ref={triggerRef} type="button">
      <SlidersHorizontal aria-hidden="true" className="size-4" />
      {triggerLabel}{selectedCount ? ` (${selectedCount})` : ""}
    </button>
    {open ? <button aria-label={closeLabel} className="fixed inset-0 z-40 bg-zinc-950/30 lg:hidden" onClick={() => window.dispatchEvent(new Event(closeEvent(panelId)))} type="button" /> : null}
  </>;
}

export function CatalogFilterCloseButton({ closeLabel, panelId, square, results }: { closeLabel: string; panelId: string; square: boolean; results?: boolean }) {
  if (results) return <button className="min-h-11 w-full rounded-md bg-emerald-700 px-3 text-sm font-semibold text-white hover:bg-emerald-800" onClick={() => window.dispatchEvent(new Event(closeEvent(panelId)))} type="button">{closeLabel}</button>;
  return <button aria-label={closeLabel} className={`${square ? "" : "rounded"} p-2 text-zinc-600 hover:bg-zinc-100`} onClick={() => window.dispatchEvent(new Event(closeEvent(panelId)))} type="button"><X aria-hidden="true" className="size-5" /></button>;
}
