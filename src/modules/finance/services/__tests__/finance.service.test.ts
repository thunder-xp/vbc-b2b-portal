import { afterEach, describe, expect, it, vi } from "vitest";

import type { CompanyAccessService, PermissionService } from "../../../access-control/services";
import type { FinanceRepository } from "../../repositories";
import { buildFinanceOverview, DefaultFinanceService } from "../finance.service";
import { buildFinanceControl, buildWorkspaceFinance } from "../finance-control.service";
import type { ContractCreditSnapshotDTO } from "../../../integration/dto";
import type { PartnerContractBalance } from "../../types";
import type { PartnerPaymentObligation } from "../../types";
import type { FinanceSyncState } from "../../types";

describe("DefaultFinanceService", () => {
  afterEach(() => vi.useRealTimers());
  it("separates receivables and advances by currency without netting", async () => {
    const repository = repositoryWith([
      row("a", "705425", "MDL"),
      row("b", "-12000", "MDL"),
      row("c", "4500", "USD"),
      row("d", "0", "USD"),
    ]);
    const permissionService = { ensurePermission: vi.fn().mockResolvedValue({ isAllowed: true }) } as unknown as PermissionService;
    const service = new DefaultFinanceService(repository, companyAccess(), permissionService);

    const result = await service.getOverview("user");

    expect(result.summaries).toEqual([
      { currencyCode: "MDL", receivableTotal: "705425.00", advanceTotal: "12000.00" },
      { currencyCode: "USD", receivableTotal: "4500.00", advanceTotal: "0.00" },
    ]);
    expect(result.contracts.map((item) => [item.balanceType, item.absoluteDisplayAmount])).toEqual([
      ["receivable", "705425.00"], ["advance", "12000.00"], ["receivable", "4500.00"],
    ]);
    expect(result.contracts[1]?.signedBalance).toBe("-12000");
    expect(permissionService.ensurePermission).toHaveBeenCalledWith("user", "company", "finance.view_company");
    expect(repository.getOverviewData).toHaveBeenCalledOnce();
    expect(repository.listActiveContractBalances).not.toHaveBeenCalled();
  });

  it.each([
    [null, [], "never_synchronized"],
    [state("succeeded"), [], "synchronized_zero"],
    [state("mapping_missing"), [], "mapping_missing"],
    [state("failed"), [], "failed_without_snapshot"],
    [state("failed"), [row("a", "10", "MDL")], "failed_with_snapshot"],
  ] as const)("distinguishes finance synchronization state", async (syncState, rows, expected) => {
    const repository = repositoryWith([...rows], syncState);
    const service = new DefaultFinanceService(repository, companyAccess(), { ensurePermission: vi.fn() } as unknown as PermissionService);
    const result = await service.getOverview("user");
    expect(result.state).toBe(expected);
    expect(result.showLastConfirmedNotice).toBe(expected === "failed_with_snapshot");
  });

  it("groups the current calendar chronologically in Chisinau time and keeps currencies separate", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-06T22:30:00Z"));
    const obligations = [
      obligation("overdue", "2026-09-06", "MDL", "100", "PARTIAL"),
      obligation("today", "2026-09-07", "MDL", "50"),
      obligation("future", "2026-09-09", "USD", "20"),
      obligation("settled", "2026-09-01", "MDL", "0", "SETTLED"),
    ];
    const service = new DefaultFinanceService(repositoryWith([], state("succeeded"), obligations), companyAccess(), { ensurePermission: vi.fn() } as unknown as PermissionService);
    const result = await service.getOverview("user");
    expect(result.paymentCalendar.freshness).toBe("FINANCE_DATA_FRESH");
    expect(result.paymentCalendar.current.map((row) => [row.id, row.timing, row.daysFromDue])).toEqual([
      ["overdue", "overdue", -1], ["today", "today", 0], ["future", "upcoming", 2],
    ]);
    expect(result.paymentCalendar.summaries).toEqual([
      { currency: "MDL", outstanding: "150.00", overdue: "100.00", nextPaymentAmount: "100", nextPaymentDueDate: "2026-09-06" },
      { currency: "USD", outstanding: "20.00", overdue: "0.00", nextPaymentAmount: "20", nextPaymentDueDate: "2026-09-09" },
    ]);
    expect(result.paymentCalendar.settled.map((row) => row.id)).toEqual(["settled"]);
  });
});

describe("company finance control", () => {
  const synchronizedAt = "2026-12-13T10:00:00Z";
  const now = Date.parse(synchronizedAt);
  type Contract = ContractCreditSnapshotDTO["contracts"][number];
  const contract: Contract = {
    contractRef: "main", currency: "MDL", status: "active", scope: "independent", poolRef: null,
    signedBalance: 0, limitCurrency: "MDL", limit: 100, used: 0, available: 100,
  };
  function snapshot(contracts: Contract[]) {
    return {
      balances: [] as PartnerContractBalance[],
      obligations: [] as PartnerPaymentObligation[],
      unavailableCount: 0,
      syncState: {
        ...state("succeeded"), lastSuccessAt: synchronizedAt,
        creditSnapshot: { complete: true, synchronizedAt, source: "1C", contracts },
      },
    };
  }

  it("counts distinct zero-debt contracts, balances a shared pool once and never offsets individual breaches", () => {
    const pool = { ...contract, scope: "shared" as const, poolRef: "pool", contractRef: "a", used: 105, available: 0 };
    const data = snapshot([
      contract, { ...contract, contractRef: "MAIN" },
      pool, { ...pool, contractRef: "b" }, { ...contract, contractRef: "c", limit: 50, available: 50 },
      { ...contract, contractRef: "d", scope: "none", limit: null, used: null, available: null },
      { ...contract, contractRef: "e", currency: "EUR" },
      { ...contract, contractRef: "f", currency: "USD", used: null, available: null, signedBalance: 30 },
    ]);
    data.balances = [row("f", "30", "USD")];
    const control = buildFinanceControl(data, now);
    expect(control).toMatchObject({ creditConfirmed: true, stale: false, incomplete: false });
    expect(control.currencies).toMatchObject([
      { currency: "EUR", debt: 0, limit: 100, contractCount: 1, used: 0, available: 100, utilizationPercent: 0 },
      { currency: "MDL", limit: 250, contractCount: 4, used: 105, available: 150, utilizationPercent: 42, overLimit: true },
      { currency: "USD", limit: 100, contractCount: 1, debt: 30, used: null, available: null, utilizationPercent: null },
    ]);
    expect(JSON.stringify(control)).not.toContain("contractRef");
  });

  it("consolidates MDL approvals once but keeps each debt and advance in its own settlement currency", () => {
    const foreign = { ...contract, contractRef: "a", currency: "EUR", limitCurrency: "MDL",
      scope: "shared" as const, poolRef: "pool", signedBalance: 15, used: null, available: null };
    const data = snapshot([
      { ...contract, limitCurrency: "MDL" }, foreign, { ...foreign, contractRef: "b", signedBalance: 0 },
      { ...contract, contractRef: "c", currency: "USD", limitCurrency: "MDL", signedBalance: -20 },
      { ...contract, contractRef: "d", currency: "EUR", limitCurrency: "MDL" },
    ]);
    data.balances = [row("a", "15", "EUR"), row("c", "-20", "USD")];
    expect(buildFinanceControl(data, now)).toMatchObject({
      approvedCredit: { currency: "MDL", limit: 400, contractCount: 5 },
      currencies: [
        { currency: "EUR", debt: 15, limitCurrency: "MDL", limit: 200, contractCount: 3, used: null, available: null },
        { currency: "MDL", debt: 0, limitCurrency: "MDL", limit: 100, available: 100 },
        { currency: "USD", advance: 20, limitCurrency: "MDL", limit: 100, available: 100 },
      ],
    });
    data.syncState.creditSnapshot.contracts.push({ ...contract, contractRef: "e", scope: "unknown" });
    expect(buildFinanceControl(data, now).approvedCredit).toBeNull();
  });

  it("does not consolidate unrelated credit currencies or share a pool across settlements", () => {
    const foreign = { ...contract, contractRef: "a", currency: "EUR", limitCurrency: "EUR" };
    expect(buildFinanceControl(snapshot([contract]), now).approvedCredit).toBeNull();
    expect(buildFinanceControl(snapshot([contract, foreign]), now).approvedCredit).toBeNull();
    expect(buildFinanceControl(snapshot([contract, { ...foreign, currency: "MDL" }]), now)).toMatchObject({
      creditConfirmed: false, approvedCredit: null, currencies: [{ currency: "MDL", limit: null, contractCount: null }],
    });
    const shared = { ...contract, scope: "shared" as const, poolRef: "pool", limitCurrency: "MDL" };
    expect(buildFinanceControl(snapshot([shared, { ...shared, currency: "EUR", contractRef: "a" }]), now)).toMatchObject({
      creditConfirmed: false, approvedCredit: null, currencies: [{ contractCount: null }, { contractCount: null }],
    });
  });

  it("excludes invalid limits without hiding receivables, advances or READY overdue obligations", () => {
    const data = snapshot([
      { ...contract, contractRef: "old", status: "inactive", signedBalance: 40 },
      { ...contract, contractRef: "removed", status: "deleted", signedBalance: -25 },
    ]);
    data.balances = [row("old", "40", "MDL"), row("removed", "-25", "MDL")];
    data.obligations = [
      obligation("closed", "2026-12-08", "MDL", "0", "SETTLED"),
      { ...obligation("invalid", "2026-12-09", "MDL", "35"), reconciliationStatus: "UNSUPPORTED" },
      obligation("old", "2026-12-12", "MDL", "12", "PARTIAL"),
      obligation("future", "2026-12-15", "MDL", "6"),
    ];
    data.unavailableCount = 1;
    expect(buildFinanceControl(data, now)).toMatchObject({
      incomplete: true,
      currencies: [{ contractCount: 0, limit: null, debt: 40, advance: 25, overdue: 12,
        nextPaymentDueDate: "2026-12-12", nextPaymentAmount: 12 }],
    });
  });

  it("withholds ambiguous, incomplete, incompatible or superseded limits without losing balances", () => {
    const shared = { ...contract, scope: "shared" as const, poolRef: "pool" };
    for (const contracts of [
      [contract, { ...contract, limit: 200 }],
      [shared, { ...shared, contractRef: "other", currency: "EUR" }],
      [shared, { ...shared, contractRef: "other", used: 80 }],
      [{ ...shared, poolRef: null }],
      [{ ...contract, scope: "unknown" as const }],
      [{ ...contract, limit: null }],
    ]) {
      const data = snapshot(contracts);
      data.balances = [row("main", "24", "MDL")];
      const result = buildFinanceControl(data, now);
      expect(result).toMatchObject({ creditConfirmed: false, incomplete: true });
      expect(result.currencies.find((row) => row.currency === "MDL")?.debt).toBe(24);
      expect(result.currencies.every((row) => row.limit === null && row.contractCount === null)).toBe(true);
    }
    const data = snapshot([contract]);
    data.syncState.creditSnapshot.complete = false;
    expect(buildFinanceControl(data, now).creditConfirmed).toBe(false);
    data.syncState.creditSnapshot.complete = true;
    data.syncState.lastSuccessAt = "2026-12-13T10:01:00Z";
    expect(buildFinanceControl(data, now + 60_000).creditConfirmed).toBe(false);
  });

  it("withholds only the affected currency for unknown limits and retains confirmed breaches", () => {
    const data = snapshot([
      contract,
      { ...contract, contractRef: "e1", currency: "EUR", used: 110, available: 0 },
      { ...contract, contractRef: "e2", currency: "EUR", scope: "unknown", limit: null, used: null, available: null },
      { ...contract, contractRef: "u", currency: "USD", scope: "none", limit: null, used: null, available: null },
    ]);
    expect(buildFinanceControl(data, now)).toMatchObject({
      incomplete: true, creditConfirmed: false,
      currencies: [
        { currency: "EUR", contractCount: null, limit: null, available: null, used: null, overLimit: true },
        { currency: "MDL", contractCount: 1, limit: 100, available: 100, used: 0 },
        { currency: "USD", contractCount: 0, limit: null, available: null, used: null },
      ],
    });
    data.syncState.creditSnapshot.complete = false;
    expect(buildFinanceControl(data, now).currencies.every((row) => row.contractCount === null)).toBe(true);
  });

  it("retains global invalidation for conflicting contract identities or pools", () => {
    const eur = { ...contract, contractRef: "eur", currency: "EUR", scope: "shared" as const, poolRef: "a" };
    for (const row of [{ ...eur, status: "deleted" as const }, { ...eur, contractRef: "other", limit: null }]) {
      const result = buildFinanceControl(snapshot([contract, eur, row]), now);
      expect(result.currencies.every((currency) => currency.contractCount === null)).toBe(true);
    }
  });

  it("does not inflate approved credit when one contract has contradictory availability", () => {
    const data = snapshot([
      { ...contract, used: 150, available: 101 },
      { ...contract, contractRef: "other", used: 40, available: 60 },
      { ...contract, contractRef: "eur", currency: "EUR" },
    ]);
    expect(buildFinanceControl(data, now)).toMatchObject({
      incomplete: true, creditConfirmed: false,
      currencies: [
        { currency: "EUR", limit: 100, available: 100 },
        { currency: "MDL", limit: 200, available: null, used: 190, overLimit: true },
      ],
    });
  });

  it("separates an absent limit from an unconfirmed one and sums unrounded balances", () => {
    const data = snapshot([{ ...contract, scope: "none", limit: null, used: null, available: null }]);
    data.balances = [row("a", "0.004", "EUR"), row("b", "0.004", "EUR")];
    expect(buildFinanceControl(data, now).currencies).toMatchObject([
      { currency: "EUR", debt: 0.01 },
      { currency: "MDL", debt: 0, contractCount: 0, limit: null },
    ]);
    data.syncState.creditSnapshot.complete = false;
    expect(buildFinanceControl(data, now).currencies[1]).toMatchObject({
      currency: "MDL", debt: 0, contractCount: null, limit: null,
    });
  });

  it.each(["old", "failed", "future", "invalid"] as const)("hides false zeroes and stale usage in both views for %s data", (kind) => {
    const data = snapshot([contract]);
    data.balances = [row("advance", "-21", "USD"), row("debt", "4.6", "EUR")];
    data.obligations = [obligation("future", "2026-12-22", "MDL", "100")];
    if (kind === "failed") data.syncState.status = "failed";
    if (kind === "invalid") data.syncState.lastSuccessAt = "malformed";
    const time = kind === "old" ? now + 10_800_001 : kind === "future" ? now - 1 : now;
    const { control, calendar } = buildWorkspaceFinance(data, time);
    const overview = buildFinanceOverview(data, time);
    expect(calendar).toEqual(overview.paymentCalendar);
    expect(calendar?.freshness).toBe("FINANCE_DATA_STALE");
    expect(calendar?.summaries[0]).toMatchObject({ outstanding: "100.00", overdue: null });
    expect(overview.summaries).toEqual([
      { currencyCode: "EUR", receivableTotal: "4.60", advanceTotal: null },
      { currencyCode: "USD", receivableTotal: null, advanceTotal: "21.00" },
    ]);
    expect(control.synchronizedAt).toBe(kind === "invalid" ? null : synchronizedAt);
    expect(control.currencies).toMatchObject([
      { currency: "EUR", debt: 4.6, advance: null, overdue: null },
      { currency: "MDL", debt: null, advance: null, overdue: null, available: null, used: null, utilizationPercent: null },
      { currency: "USD", debt: null, advance: 21, overdue: null, contractCount: null },
    ]);
  });

  it("distinguishes an incomplete payment calendar from a fresh zero and rejects implicit limit currency", () => {
    const data = snapshot([{ ...contract, limitCurrency: undefined }]);
    data.obligations = [obligation("future", "2026-12-22", "MDL", "0.10"), obligation("next", "2026-12-23", "MDL", "0.20")];
    data.unavailableCount = 1;
    const { control, calendar } = buildWorkspaceFinance(data, now);
    expect(control.currencies[0]).toMatchObject({ limit: null, used: null, available: null, debt: 0, overdue: null });
    expect(calendar?.summaries[0]).toMatchObject({ outstanding: "0.30", overdue: null });
    expect(buildWorkspaceFinance({ ...data, unavailableCount: 0 }, now).control.currencies[0].overdue).toBe(0);
  });

  it("does not imply current availability on old or failed snapshots or leak a previous mapping", () => {
    const data = snapshot([contract]);
    expect(buildFinanceControl(data, now + 3 * 60 * 60 * 1000 + 1)).toMatchObject({
      stale: true, currencies: [{ limit: 100, available: null }],
    });
    expect(buildFinanceControl(data, now - 1)).toMatchObject({ stale: true, currencies: [{ available: null }] });
    data.syncState.status = "failed";
    expect(buildFinanceControl(data, now)).toMatchObject({ stale: true, currencies: [{ available: null }] });
    data.syncState.status = "mapping_missing";
    expect(buildFinanceControl(data, now)).toMatchObject({ stale: true, currencies: [], creditConfirmed: false });
  });
});

function companyAccess(): CompanyAccessService {
  return {
    getOwnMemberships: vi.fn().mockResolvedValue([{ companyId: "company", status: "active" }]),
    getActiveCompanyContext: vi.fn().mockResolvedValue({ company: { id: "company" }, membership: {} }),
  } as unknown as CompanyAccessService;
}

function repositoryWith(rows: PartnerContractBalance[], syncState: FinanceSyncState | null = state("succeeded"), obligations: PartnerPaymentObligation[] = []): FinanceRepository {
  return {
    canRunFinanceSync: vi.fn(),
    listActiveContractBalances: vi.fn().mockResolvedValue(rows),
    getOverviewData: vi.fn().mockResolvedValue({ balances: rows, obligations, unavailableCount: 0, syncState }),
    getSyncCompany: vi.fn(),
    listSyncCompanies: vi.fn(),
    publishContractBalanceSnapshot: vi.fn(),
    publishContractBalanceSnapshotV2: vi.fn(),
    publishFinanceSnapshot: vi.fn(),
    getReminderDryRunInput: vi.fn(),
    listDeliveredReminderIdentities: vi.fn(),
    publishReminderDryRun: vi.fn(),
    getAdminFinanceOperations: vi.fn(),
    recordSyncResult: vi.fn(),
  };
}

function state(status: FinanceSyncState["status"]): FinanceSyncState {
  const success = status === "succeeded" ? new Date().toISOString() : null;
  return { companyId: "company", status, lastAttemptAt: new Date().toISOString(), lastSuccessAt: success, lastErrorCode: status === "failed" ? "ProviderError" : null, receivedCount: 0, publishedCount: 0, excludedDeletedCount: 0, sourceVersion: null, lastDurationMs: 10 };
}

function row(id: string, signedBalance: string, currencyCode: string): PartnerContractBalance {
  return { id, companyId: "company", externalContractRef: id, contractNumber: id, contractName: id, currencyRef: currencyCode, currencyCode, signedBalance, sourceVersion: null, synchronizedAt: "2026-07-19T16:00:00.000Z" };
}

function obligation(id: string, dueDate: string, currency: string, remainingAmount: string, paymentStatus: PartnerPaymentObligation["paymentStatus"] = "OPEN"): PartnerPaymentObligation {
  return {
    id, companyId: "company", oneCOrderId: crypto.randomUUID(), orderNumber: id, orderDate: "2026-09-01",
    oneCCounterpartyId: null, oneCContractId: null, oneCOrganizationId: null, scheduleLineNumber: 1,
    sourceOrderDataVersion: "v1", paymentPercent: "100", plannedAmount: paymentStatus === "PARTIAL" ? "200" : remainingAmount,
    vatAmount: "0", currency, dueDate, paymentMethod: "bank", bankAccountId: null, bankAccountName: null,
    paidAmount: paymentStatus === "PARTIAL" ? "100" : "0", remainingAmount, paymentStatus,
    settlementLastPaymentAt: null, orderPosted: true, orderDeletionMark: false, orderStatus: null,
    reconciliationStatus: "READY", unsupportedReason: null, sourceModifiedAt: null,
    sourceObservedAt: "2026-09-06T22:00:00Z", syncedAt: "2026-09-06T22:00:00Z",
  };
}
