import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";
import type { CatalogProductCardDto } from "../services/catalog.service";
import { catalogFacetLabel } from "../services/catalog-sort-state";

type Props = {
  product: Pick<CatalogProductCardDto, "name" | "shortDescription" | "descriptionSummary" | "keyCharacteristics"> & { category: { name: string } | null };
  locale: PartnerLocale;
  descriptionOnly?: boolean;
  compact?: boolean;
};

export function CatalogSearchDetails({ product, locale, descriptionOnly, compact }: Props) {
  const description = [product.shortDescription, product.descriptionSummary, product.category?.name]
    .find((value) => value?.trim() && value !== product.name);
  const specs = descriptionOnly ? [] : product.keyCharacteristics
    .filter((item) => item.label && item.value && !/^https?:/i.test(item.value))
    .slice(0, 4)
    .map(({ key, label, value }) => {
      const [name, unit] = catalogFacetLabel(key, label, locale).split(", ", 2);
      const localized = locale === "ro" && value === "Да" ? "Da" : locale === "ro" && value === "Нет" ? "Nu" : value;
      return { name, value: unit && /^\d+(?:[.,]\d+)?$/.test(value) ? `${value} ${unit}` : localized };
    });
  if (!description && !specs.length) return null;
  if (compact) return <>
    {description && <p className="truncate text-xs text-zinc-600">{description}</p>}
    {specs.length > 0 && <p className="line-clamp-2 text-xs text-zinc-500">
      {specs.map(({ name, value }) => `${name}: ${value}`).join(" · ")}
    </p>}
  </>;
  return <div className="min-w-0 space-y-1 text-xs leading-4 text-zinc-600">
    {description && <p className="line-clamp-2 break-words">{description}</p>}
    {specs.length > 0 && <ul aria-label={getCatalogCopy(locale).characteristics} className="grid gap-0.5">
      {specs.map(({ name, value }) => (
        <li className="truncate" key={`${name}:${value}`} title={`${name}: ${value}`}>
          {name}: <span className="font-medium text-zinc-900">{value}</span>
        </li>
      ))}
    </ul>}
  </div>;
}
