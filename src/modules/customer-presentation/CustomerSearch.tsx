"use client";
import { InstantSearchInput } from "../catalog/components/InstantSearchInput";
import { CustomerPrice } from "../catalog/components/ProductPricingBlock";
import { usePartnerLocale, usePartnerText } from "../partner-locale";
import type { CustomerProduct } from "./projection";

export function CustomerSearch({ initial, prices }: { initial: string; prices: boolean }) {
  const locale = usePartnerLocale();
  const t = usePartnerText();
  return (
    <form className="relative flex min-w-0 flex-1" role="search" method="get" action="/showroom">
      <input type="hidden" name="view" value="catalog" />
      <InstantSearchInput<CustomerProduct>
        mode="workspace"
        presentation
        locale={locale}
        id="partner-global-search"
        label={t("shell.globalSearch")}
        placeholder={t("shell.globalSearchPlaceholder")}
        initialSearch={initial}
        commercial={(product) => prices && <CustomerPrice locale={locale} price={product.price} />}
      />
    </form>
  );
}
