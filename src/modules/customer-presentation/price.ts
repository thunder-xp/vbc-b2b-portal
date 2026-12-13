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

export function displayMoney(amount: number, locale: "ru" | "ro") {
  return (
    amount.toLocaleString(locale === "ro" ? "ro-RO" : "ru-RU", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + " MDL"
  );
}

export function customerPrice(
  view: ProductCommercialViewDto | null | undefined,
  mode: CustomerMode,
  locale: "ru" | "ro",
) {
  const amount = customerAmount(projectRetailPricePresentation(view).retailPriceMdl, mode);
  return amount === null ? null : displayMoney(amount, locale);
}
