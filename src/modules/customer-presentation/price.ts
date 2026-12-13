import { displayUsd } from "../pricing-inventory/services/display-usd";
import { convertMoney } from "../estimates/services/commercial-calculation";
import { projectRetailPricePresentation } from "../pricing-inventory/services/retail-price-presentation";
import type {
  ProductCommercialViewDto,
  ProductPriceViewDto,
} from "../pricing-inventory/services/pricing-inventory.service";
import type { CustomerMode } from "./modes";

const factors: Record<CustomerMode, number> = {
  RETAIL: 1,
  RETAIL_DISCOUNT_10: 0.9,
  RETAIL_DISCOUNT_15: 0.85,
  RETAIL_DISCOUNT_20: 0.8,
};

export function customerAmount(
  retail: Pick<ProductPriceViewDto, "currencyCode" | "amount"> | null,
  mode: CustomerMode,
) {
  if (retail?.currencyCode !== "MDL" || !Number.isFinite(retail.amount) || retail.amount <= 0) return null;
  return convertMoney(retail.amount, factors[mode]);
}

export function displayMoney(amount: number, locale: "ru" | "ro", currency: "USD" | "MDL" = "MDL") {
  return (
    amount.toLocaleString(locale === "ro" ? "ro-RO" : "ru-RU", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + " " + currency
  );
}

export function customerPrice(
  view: ProductCommercialViewDto | null | undefined,
  mode: CustomerMode,
  locale: "ru" | "ro",
  retailMdlPerUsd?: number | null,
) {
  const amount = customerAmount(projectRetailPricePresentation(view).retailPriceMdl, mode);
  if (amount === null) return null;
  const usd = displayUsd(amount, "MDL", retailMdlPerUsd);
  return usd === null ? displayMoney(amount, locale) : displayMoney(usd, locale, "USD");
}
