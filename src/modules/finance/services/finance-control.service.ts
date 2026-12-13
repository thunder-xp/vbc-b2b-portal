import Decimal from "decimal.js";

import type { ContractCreditSnapshotDTO } from "../../integration/dto";
import type { FinanceRepository } from "../repositories";
import type { FinanceControl, PaymentCalendarView } from "../types";
import { buildFinanceOverview } from "./finance.service";

type Contract = ContractCreditSnapshotDTO["contracts"][number];
type Totals = {
  limitCurrency: string;
  contractCount: number;
  limit: Decimal;
  used: Decimal | null;
  available: Decimal | null;
  overLimit: boolean;
};

/** A shared pool carries its own usage and availability, never a sum of its members' balances. */
function aggregateCredit(contracts: Contract[]) {
  const byContract = new Map<string, Contract>();
  const pools = new Map<string, Contract>();
  const totals = new Map<string, Totals>();
  const unknown = new Set<string>();
  let invalidAvailability = false;
  for (const contract of contracts) {
    const id = contract.contractRef.toLowerCase();
    const previous = byContract.get(id);
    if (previous) {
      if (previous.status !== contract.status || previous.signedBalance !== contract.signedBalance
          || previous.scope !== contract.scope || previous.poolRef !== contract.poolRef
          || !sameAmounts(previous, contract)) return null;
      continue;
    }
    byContract.set(id, contract);
    if (contract.status !== "active" || contract.scope === "none") continue;
    let repeatedPool = false;
    if (contract.scope === "shared") {
      if (!contract.poolRef) return null;
      const pool = contract.poolRef.toLowerCase();
      const member = pools.get(pool);
      if (member && !sameAmounts(member, contract)) return null;
      repeatedPool = Boolean(member);
      pools.set(pool, contract);
    }
    if (contract.scope === "unknown" || contract.limit === null || contract.limitCurrency !== "MDL") {
      unknown.add(contract.currency);
      continue;
    }

    const limitCurrency = contract.limitCurrency;
    const total: Totals = totals.get(contract.currency) ?? {
      limitCurrency, contractCount: 0, limit: new Decimal(0), used: new Decimal(0), available: new Decimal(0), overLimit: false,
    };
    if (total.limitCurrency !== limitCurrency) {
      unknown.add(contract.currency);
      continue;
    }
    totals.set(contract.currency, total);
    total.contractCount += 1;
    if (repeatedPool) continue;
    total.limit = total.limit.plus(contract.limit);
    total.used = total.used === null || contract.used === null ? null : total.used.plus(contract.used);
    if (contract.available !== null && contract.available > contract.limit) {
      invalidAvailability = true;
      total.available = null;
    } else {
      total.available = total.available === null || contract.available === null ? null : total.available.plus(contract.available);
    }
    // A breach on one contract cannot be offset by another contract's headroom.
    total.overLimit ||= (contract.used !== null && contract.used > contract.limit)
      || (contract.available !== null && contract.available < 0);
  }
  return { totals, unknown, invalidAvailability };
}

function sameAmounts(left: Contract, right: Contract) {
  return left.currency === right.currency && left.limit === right.limit
    && left.limitCurrency === right.limitCurrency
    && left.used === right.used && left.available === right.available;
}

// Settlement debt is never converted. Only approvals denominated in the same
// credit currency may be consolidated across settlement groups.
function consolidateApprovedCredit(totals: Map<string, Totals>) {
  if (totals.size < 2) return null;
  let currency: string | null = null;
  let limit = new Decimal(0);
  let contractCount = 0;
  for (const group of totals.values()) {
    if (currency && currency !== group.limitCurrency) return null;
    currency = group.limitCurrency;
    limit = limit.plus(group.limit);
    contractCount += group.contractCount;
  }
  return currency ? { currency, limit: limit.toNumber(), contractCount } : null;
}

type FinanceData = Awaited<ReturnType<FinanceRepository["getOverviewData"]>> | null;

export function buildFinanceControl(data: FinanceData, now = Date.now()): FinanceControl {
  return buildWorkspaceFinance(data, now).control;
}

export function buildWorkspaceFinance(data: FinanceData, now = Date.now()): {
  control: FinanceControl; calendar: PaymentCalendarView | null; contractCount: number;
} {
  if (!data || data.syncState?.status === "mapping_missing") {
    return {
      control: {
        state: data ? "mapping_missing" : "never_synchronized", synchronizedAt: null,
        stale: true, incomplete: true, creditConfirmed: false, currencies: [],
      },
      calendar: null, contractCount: 0,
    };
  }
  const { summaries, contracts, paymentCalendar, state, synchronizedAt } = buildFinanceOverview(data, now);
  const confirmedAt = Date.parse(synchronizedAt ?? "");
  const stale = paymentCalendar.freshness !== "FINANCE_DATA_FRESH";
  // A legacy writer can advance the balance timestamp without refreshing credit.
  const stored = data.syncState?.creditSnapshot;
  const snapshot = stored && Date.parse(stored.synchronizedAt) === confirmedAt ? stored : null;
  const credit = snapshot?.complete ? aggregateCredit(snapshot.contracts) : null;
  const creditConfirmed = credit !== null && credit.unknown.size === 0 && !credit.invalidAvailability;
  const debts = new Map(summaries.map((row) => [row.currencyCode, row]));
  const payments = new Map(paymentCalendar.summaries.map((row) => [row.currency, row]));
  const currencies = new Set([...debts.keys(), ...payments.keys()]);
  for (const contract of snapshot?.contracts ?? []) {
    if (contract.status === "active") currencies.add(contract.currency);
  }
  const partialCalendar = paymentCalendar.unavailableCount > 0;
  const confirmedZero = stale ? null : 0;

  const approvedCredit = creditConfirmed ? consolidateApprovedCredit(credit.totals) : null;
  const control: FinanceControl = {
    state, synchronizedAt, stale,
    incomplete: partialCalendar || !creditConfirmed,
    creditConfirmed,
    approvedCredit: stale && approvedCredit?.limit === 0 ? null : approvedCredit,
    currencies: [...currencies].sort().map((currency) => {
      const balance = debts.get(currency);
      const payment = payments.get(currency);
      const known = credit !== null && !credit.unknown.has(currency);
      const total = known ? credit.totals.get(currency) : undefined;
      return {
        currency,
        debt: balance?.receivableTotal != null ? Number(balance.receivableTotal) : confirmedZero,
        advance: balance?.advanceTotal != null ? Number(balance.advanceTotal) : confirmedZero,
        overdue: payment?.overdue != null ? Number(payment.overdue) : partialCalendar ? null : confirmedZero,
        nextPaymentAmount: payment?.nextPaymentAmount ? Number(payment.nextPaymentAmount) : null,
        nextPaymentDueDate: payment?.nextPaymentDueDate ?? null,
        limitCurrency: total?.limitCurrency,
        limit: stale && total?.limit.isZero() ? null : total?.limit.toNumber() ?? null,
        used: stale ? null : total?.used?.toNumber() ?? null,
        available: stale || !total?.used ? null : total.available?.toNumber() ?? null,
        utilizationPercent: !stale && total?.used && total.limit.gt(0)
          ? total.used.div(total.limit).times(100).toDecimalPlaces(1).toNumber() : null,
        overLimit: !stale && (credit?.totals.get(currency)?.overLimit ?? false),
        contractCount: known ? total?.contractCount ?? confirmedZero : null,
      };
    }),
  };
  return { control, calendar: paymentCalendar, contractCount: contracts.length };
}
