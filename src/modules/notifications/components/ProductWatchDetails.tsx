import { Suspense } from "react";

import { AddToCartButton } from "../../orders/components/AddToCartButton";
import { getCatalogCopy } from "../../partner-locale/catalog-copy";
import { formatPartnerDate } from "../../partner-locale/format";
import type { PartnerLocale } from "../../partner-locale/locale";
import type { ProductWatchDetail } from "../services/product-watch";

export { getProductWatchDetails } from "../actions/product-watch";

type WatchProps = {
  details: Promise<ProductWatchDetail | undefined> | undefined;
  locale: PartnerLocale;
};

export function ProductWatchDetails({ details, locale }: WatchProps) {
  if (!details) return null;
  return <Suspense fallback={null}><CurrentProduct details={details} locale={locale} /></Suspense>;
}

async function CurrentProduct({ details, locale }: WatchProps) {
  const product = await details;
  if (!product || (!product.status && !product.price && !product.canAdd)) return null;
  const copy = getCatalogCopy(locale);
  const stockLabels = {
    in_stock: copy.inStock,
    low_stock: copy.lowStock,
    out_of_stock: copy.outOfStock,
    expected: copy.expected,
    unknown: copy.availabilityPending,
  };
  return (
    <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-3" data-product-watch>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-700">
        {product.status && product.status !== "expected" && <span>{stockLabels[product.status]}</span>}
        {product.expectedDate && (
          <span>{copy.expectedArrival} · <time dateTime={product.expectedDate}>
            {formatPartnerDate(product.expectedDate, locale, { dateStyle: "medium", timeZone: "Europe/Chisinau" })}
          </time></span>
        )}
        {product.price && <span>{copy[product.price.type]} · <strong>{product.price.amount}</strong></span>}
      </div>
      {product.canAdd && (
        <AddToCartButton productId={product.productId} showQuantityLabel={false}
          origin={{ route: "/cabinet/notifications", sourceSurface: "notification_page" }} />
      )}
    </div>
  );
}
