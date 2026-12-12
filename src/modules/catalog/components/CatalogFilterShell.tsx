import { CatalogFilterCloseButton, CatalogFilterToggle } from "./CatalogFilterToggle";

export function CatalogFilterShell({
  children,
  closeLabel = "Закрыть фильтры",
  panelLabel = "Фильтры каталога",
  selectedCount,
  resultsLabel,
  square = false,
  triggerLabel = "Фильтры",
}: {
  children: React.ReactNode;
  closeLabel?: string;
  panelLabel?: string;
  selectedCount: number;
  resultsLabel?: string;
  square?: boolean;
  triggerLabel?: string;
}) {
  const panelId = "catalog-filter-panel";
  return <>
    <CatalogFilterToggle closeLabel={closeLabel} panelId={panelId} selectedCount={selectedCount} square={square} triggerLabel={triggerLabel} />
    <aside
      aria-label={panelLabel}
      className={`hidden border border-zinc-200 bg-white p-4 data-[open=true]:fixed data-[open=true]:inset-y-0 data-[open=true]:right-0 data-[open=true]:z-50 data-[open=true]:block data-[open=true]:w-[min(22rem,calc(100vw-2rem))] data-[open=true]:overflow-y-auto data-[open=true]:shadow-2xl lg:static lg:block lg:w-auto lg:shadow-sm ${square ? "" : "rounded-l-lg lg:rounded-lg"}`}
      data-results-button={resultsLabel ? true : undefined}
      id={panelId}
    >
      <div className="mb-3 flex justify-end lg:hidden">
        <CatalogFilterCloseButton closeLabel={closeLabel} panelId={panelId} square={square} />
      </div>
      {children}
      {resultsLabel && <div className="sticky -bottom-4 -mx-4 -mb-4 mt-4 border-t border-zinc-200 bg-white p-3 lg:hidden">
        <CatalogFilterCloseButton closeLabel={resultsLabel} panelId={panelId} results square={square} />
      </div>}
    </aside>
  </>;
}
