import Link from "next/link";

import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";
import { buildCatalogProductHref } from "../../catalog/services/catalog-return-target";
import { FavoriteProductButton } from "../../purchasing-lists/components/FavoriteProductButton";
import type { PurchaseCurrentDto } from "../services/purchase-current";

export function PurchaseAlternatives({ current, locale, returnHref }: {
  current?: PurchaseCurrentDto;
  locale: PartnerLocale;
  returnHref?: string;
}) {
  if (!current || (!current.canWatch && !current.analogs.length)) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {current.canWatch && current.productId ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <FavoriteProductButton compact initialSaved={current.watching === true} productId={current.productId} />
          <span className="text-zinc-600">
            {locale === "ro" ? "Urmărește stocul prin Favorite" : "Следить за поступлением через избранное"}
          </span>
        </div>
      ) : null}
      {current.analogs.length ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="text-zinc-600">{getCatalogCopy(locale).analogProducts}</span>
          {current.analogs.map((item) => (
            <Link
              className="inline-flex min-h-9 min-w-0 items-center font-semibold text-emerald-800 underline underline-offset-2 [overflow-wrap:anywhere]"
              href={returnHref ? buildCatalogProductHref(item.slug, returnHref) : `/cabinet/catalog/${encodeURIComponent(item.slug)}`}
              key={item.id}
              prefetch={false}
            >
              {item.name} · {item.sku}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
