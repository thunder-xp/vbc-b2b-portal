import type { ReactNode } from "react";

type CatalogProductCardFrameProps = {
  actions: ReactNode;
  actionsClassName?: string;
  availability: ReactNode;
  commercial: ReactNode;
  context?: ReactNode;
  media: ReactNode;
  metadata?: ReactNode;
  secondaryActions?: ReactNode;
  secondaryActionsLabel?: string;
  title: ReactNode;
  searchResult?: boolean;
  density?: "comfortable" | "compact";
  className?: string;
  square?: boolean;
  tone?: "default" | "retail";
};

export function CatalogProductCardFrame({
  actions,
  actionsClassName,
  availability,
  commercial,
  context,
  media,
  metadata,
  secondaryActions,
  secondaryActionsLabel = "Дополнительные действия",
  title,
  searchResult,
  density = "comfortable",
  className = "",
  square = false,
  tone = "default",
}: CatalogProductCardFrameProps) {
  const compact = density === "compact";
  const retail = tone === "retail";
  return <article data-partner-radius={retail ? undefined : "semantic"} className={`flex h-full min-w-0 flex-col ${retail ? "overflow-hidden" : "relative"} border border-zinc-200 bg-white shadow-sm transition-shadow hover:shadow-md focus-within:ring-2 focus-within:ring-offset-2 ${tone === "retail" ? "focus-within:ring-blue-500" : "focus-within:ring-emerald-500"} ${square ? "" : "rounded-md"} ${className}`.trim()}>
    {media}
    <div data-card-body={!retail || undefined} className={`flex flex-1 flex-col ${compact ? "p-2.5" : "p-3"}`}>
      {(retail || metadata) && <div className={retail ? "h-4 min-w-0" : "min-w-0"}>{metadata}</div>}
      <div data-card-title={!retail || undefined} className={retail ? "mt-1 h-10 min-w-0" : "mt-1 min-w-0"}>{title}</div>
      {context ? <div data-card-context={!retail || undefined} className={searchResult ? "mt-2 flex-1 max-sm:order-1" : compact ? "mt-1 min-h-4" : "mt-2 min-h-8"}>{context}</div> : null}
      <div data-card-commerce={!retail || undefined} className={retail ? `${compact ? "mt-2" : "mt-3"} grid-cols-1 grid overflow-hidden rounded-md text-sm` : "mt-auto grid min-w-0 grid-cols-1 gap-1 pt-2 text-sm"}>
        {retail ? <div className={compact ? "h-12" : "h-[5.75rem]"}>{commercial}</div> : commercial}
        {retail ? <div className={compact ? "h-8" : "h-9"}>{availability}</div> : availability}
      </div>
      {(retail || actions || secondaryActions) && <div data-card-actions={!retail || undefined} data-retail-actions={tone === "retail" || undefined} className={actionsClassName ?? `mt-auto ${searchResult ? "max-sm:order-2" : ""} ${compact ? "pt-2" : "pt-3"}`}>
        {actions}
        {secondaryActions ? <div aria-label={secondaryActionsLabel} className="mt-2 flex min-h-11 justify-end gap-1.5">{secondaryActions}</div> : null}
      </div>}
    </div>
  </article>;
}
