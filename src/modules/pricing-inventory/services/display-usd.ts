import { convertMoney, resolveCurrencyRate } from "../../estimates/services/commercial-calculation";

// Presentation only. Callers supply the approved rate for their own price domain.
export function displayUsd(amount: number, currency: string | null, mdlPerUsd?: number | null) {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (currency === "USD") return amount;
  if (currency !== "MDL" || !mdlPerUsd || !Number.isFinite(mdlPerUsd) || mdlPerUsd <= 0) return null;
  const rate = resolveCurrencyRate("MDL", "USD", mdlPerUsd);
  return rate > 0 ? convertMoney(amount, rate) || null : null;
}
