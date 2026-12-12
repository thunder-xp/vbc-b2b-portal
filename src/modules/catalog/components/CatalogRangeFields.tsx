import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";
import { catalogRangeLabel } from "../services/catalog-sort-state";

export function CatalogRangeFields({ href, locale, property }: {
  href: string;
  locale: PartnerLocale;
  property?: string;
}) {
  const names = property ? [`min_${property}`, `max_${property}`] : ["price_min", "price_max"];
  const title = catalogRangeLabel(names[0], locale);
  const [path, query] = href.split("?", 2);
  const params = new URLSearchParams(query);
  const bounds = locale === "ro" ? ["De la", "Până la"] : ["От", "До"];

  return <form action={path} aria-label={title} className="mb-2 grid grid-cols-2 gap-1.5" method="get">
    {[...params].map(([name, value]) => name !== "page" && !names.includes(name.slice(5))
      ? <input key={name} name={name} type="hidden" value={value} /> : null)}
    {names.map((name, index) => <input
      aria-label={`${title} · ${bounds[index]}`}
      className="min-h-10 min-w-0 rounded border border-zinc-300 px-2 text-base lg:text-sm"
      defaultValue={params.get(`attr.${name}`) ?? ""}
      inputMode="decimal"
      key={`${name}:${params.get(`attr.${name}`)}`}
      name={`attr.${name}`}
      pattern="[0-9]{1,10}([.,][0-9]{1,4})?"
      placeholder={bounds[index]}
    />)}
    <button className="col-span-2 min-h-9 rounded border border-emerald-700 text-xs font-semibold text-emerald-800 hover:bg-emerald-50" type="submit">
      {getCatalogCopy(locale).apply}
    </button>
  </form>;
}
