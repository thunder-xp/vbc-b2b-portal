import { PublicRetailSearchInput } from "./PublicRetailSearchInput";

import { retailCopy } from "../presentation";
import type { PublicRetailLocale } from "../types";
import type { PublicRetailMerchandisingMode } from "../types";
import type { RollingPeriodState } from "../../commerce-period";

export function PublicRetailSearchForm({ locale, prominent = false, defaultValue, id = "header", mode, periodState }: { locale: PublicRetailLocale; prominent?: boolean; defaultValue?: string; id?: string; mode?: PublicRetailMerchandisingMode; periodState?: RollingPeriodState }) {
  const copy = retailCopy[locale];

  return <form action="/catalog" className={`relative flex min-w-0 flex-1 bg-white ${prominent ? "border-2 border-blue-700" : "border border-zinc-300"}`} method="get" role="search">
    <input name="lang" type="hidden" value={locale} />
    <input name="view" type="hidden" value={mode === "hot" ? "hot" : "all"} />
    {mode === "hot" && periodState ? <input name="period" type="hidden" value={periodState} /> : null}
    <PublicRetailSearchInput id={`public-retail-search-${id}`} initialSearch={defaultValue} label={copy.search} locale={locale} />
    <button className="public-primary-action min-h-11 shrink-0 px-4 text-sm font-semibold sm:px-5" type="submit">{copy.searchAction}</button>
  </form>;
}
