import type { EffectiveRollingPeriod } from "../../commerce-period";
import type { PurchasedProductSort } from "../services/order-history.service";

export function repeatPurchaseHref({ categoryIds = [], page = 1, period = 365, search = "", sort = "recent" }: {
  categoryIds?: string[];
  page?: number;
  period?: EffectiveRollingPeriod;
  search?: string;
  sort?: PurchasedProductSort;
}) {
  const params = new URLSearchParams();
  if (period !== 365) params.set("period", String(period));
  if (categoryIds.length) params.set("categories", [...new Set(categoryIds)].sort().join(","));
  if (search) params.set("search", search);
  if (sort !== "recent") params.set("sort", sort);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return `/cabinet/repeat-purchase${query ? `?${query}` : ""}`;
}
