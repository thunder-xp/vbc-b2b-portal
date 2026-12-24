"use client";

import { Info } from "lucide-react";
import { cloneElement, useId, type ReactElement } from "react";

export function IconActionTooltip({
  align = "center",
  children,
  label,
  wrap = false,
}: {
  align?: "center" | "end";
  children: ReactElement;
  label: string;
  wrap?: boolean;
}) {
  const id = useId();

  return (
    <span className="group/icon-action-tooltip relative inline-flex" data-icon-action-tooltip-trigger>
      {cloneElement(children as ReactElement<{ "aria-describedby"?: string }>, { "aria-describedby": id })}
      <span
        className={`pointer-events-none absolute bottom-full z-50 mb-2 hidden rounded bg-zinc-950 px-2 py-1 text-xs font-medium text-white shadow-lg group-hover/icon-action-tooltip:block group-focus-within/icon-action-tooltip:block ${
          align === "end" ? "right-0" : "left-1/2 -translate-x-1/2"
        } ${
          wrap
            ? "w-max max-w-[min(18rem,calc(100vw-2rem))] whitespace-normal text-center"
            : "max-w-56 whitespace-nowrap"
        }`}
        data-icon-action-tooltip
        id={id}
        role="tooltip"
      >
        {label}
      </span>
    </span>
  );
}

// Keep the trigger on the client side of the RSC boundary so cloneElement
// receives an element even when the caller is a streamed server component.
export function InfoActionTooltip({ label }: { label: string }) {
  return (
    <IconActionTooltip align="end" label={label} wrap>
      <span
        aria-label={label}
        className="inline-flex min-h-11 min-w-11 items-center justify-center text-zinc-500 outline-none hover:text-zinc-800 focus-visible:ring-2 focus-visible:ring-blue-600"
        tabIndex={0}
        title={label}
      >
        <Info aria-hidden="true" className="size-4" />
      </span>
    </IconActionTooltip>
  );
}
