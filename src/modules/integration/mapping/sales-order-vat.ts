import Decimal from "decimal.js";

import type { SalesOrderDTO } from "../dto";
import { IntegrationValidationError } from "../errors";

/** Extract the tax portion of the already priced line. Do not change the payable amount. */
export function includedLineVat(gross: number, ratePercent: number | undefined): number {
  if (!Number.isFinite(gross) || gross <= 0 || typeof ratePercent !== "number"
    || !Number.isFinite(ratePercent) || ratePercent < 0) {
    throw new IntegrationValidationError("Order VAT basis or rate is missing or invalid.");
  }
  return new Decimal(gross).times(ratePercent).dividedBy(new Decimal(100).plus(ratePercent))
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

export function validateIncludedOrderVat(order: SalesOrderDTO) {
  if (order.vatIncluded !== true || !order.items.length || !order.currency) {
    throw new IntegrationValidationError("Order VAT inclusion is missing or unsupported.");
  }
  let gross = new Decimal(0);
  let tax = new Decimal(0);
  for (const line of order.items) {
    if (!line.price || line.price.currency !== order.currency || !Number.isFinite(line.price.amount)
      || !Number.isFinite(line.quantity) || line.quantity <= 0
      || !Number.isFinite(line.lineTotal)
      || !new Decimal(line.price.amount).times(line.quantity).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).eq(line.lineTotal)
      || includedLineVat(line.lineTotal, line.vatRatePercent) !== line.vatAmount) {
      throw new IntegrationValidationError("Order line price or VAT does not match its snapshot.");
    }
    gross = gross.plus(line.lineTotal);
    tax = tax.plus(line.vatAmount);
  }
  if (gross.toNumber() !== order.documentTotal || tax.toNumber() !== order.vatAmount) {
    throw new IntegrationValidationError("Order total or VAT does not match its lines.");
  }
}
