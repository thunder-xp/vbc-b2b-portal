import Decimal from "decimal.js";

import type {
  ContractBalanceFetchDiagnosticsDTO,
  ContractBalanceFetchRequestDTO,
  ContractBalanceFetchResultDTO,
  FinanceProvider,
  PaymentObligationFetchRequestDTO,
  PaymentObligationFetchResultDTO,
} from "../../contracts";
import type {
  ContractBalanceDTO,
  ContractCreditSnapshotDTO,
  FinanceSnapshotDTO,
  IntegrationPageResultDTO,
  InvoiceDTO,
  PaymentAllocationDTO,
  PaymentCalendarRowDTO,
  PaymentObligationSourceDTO,
} from "../../dto";
import {
  IntegrationProviderUnavailableError,
  IntegrationTimeoutError,
  IntegrationUnsupportedOperationError,
  IntegrationValidationError,
} from "../../errors";
import type { OneCProviderConfig } from "./one-c-provider.config";
import { OneCODataClient } from "./one-c-odata-client";
import { ONE_C_RESOURCES } from "./one-c-odata-identifiers";
import { parseRequiredOneCGuid } from "./one-c-guid";
import { normalizeOneCCurrencyCode } from "./one-c-currency";
import { parseOneCChisinauTimestamp } from "./one-c-datetime";

const REGISTER = "AccumulationRegister_РасчетыСПокупателями";
const CONTRACTS = ONE_C_RESOURCES.contracts;
const CURRENCIES = "Catalog_Валюты";
const CUSTOMER_ORDERS = "Document_ЗаказПокупателя";
const BANK_PAYMENTS = "Document_ПоступлениеНаСчет";
const CASH_PAYMENTS = "Document_ПоступлениеВКассу";
const BANK_ACCOUNTS = "Catalog_БанковскиеСчета";
const CUSTOMER_ORDER_TYPE = "StandardODATA.Document_ЗаказПокупателя";
const CONTRACT_BATCH_SIZE = 40;
const SOURCE_PAGE_SIZE = 100;
const SOURCE_MAX_PAGES = 30;
const SOURCE_MAX_RETRIES = 2;
const SOURCE_RETRY_DELAYS_MS = [500, 1_500] as const;
const DEFAULT_OBSERVATION_START_DATE = "2025-01-01";
const CONTRACT_SELECT = "Ref_Key,Code,Description,Owner,Owner_Type,НомерДоговора,ВалютаРасчетов_Key,Организация_Key,ВидДоговора,DeletionMark,Недействителен";
const CREDIT_SELECT = [
  CONTRACT_SELECT, "ДатаДоговора", "СрокДействия",
  "PS_КонтролироватьСуммуЗадолженности", "PS_ДопустимаяСуммаЗадолженности",
].join(",");
const BUSINESS_DATE = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Chisinau", year: "numeric", month: "2-digit", day: "2-digit",
});
const CURRENCY_SELECT = "Ref_Key,Code,Description,DeletionMark";
const ORDER_SELECT = "Ref_Key,DataVersion,Number,Date,DeletionMark,Posted,БанковскийСчет_Key,ВалютаДокумента_Key,ДатаИзменения,Договор_Key,ЗапланироватьОплату,Контрагент_Key,Организация_Key,СуммаДокумента,ТипДенежныхСредств,СостояниеЗаказа,СостояниеЗаказа_Type,ПлатежныйКалендарь";
const PAYMENT_SELECT = "Ref_Key,DataVersion,Date,DeletionMark,Posted,Контрагент_Key,Организация_Key,РасшифровкаПлатежа";
const BANK_ACCOUNT_SELECT = "Ref_Key,Description,Code,DeletionMark,НомерСчета,ВалютаДенежныхСредств_Key,Недействителен";

type BalanceRow = { Договор_Key?: unknown; СуммаBalance?: unknown };
type ContractRow = Record<string, unknown>;
type CurrencyRow = Record<string, unknown>;
type OrderSettlementBalanceRow = { Заказ?: unknown; Заказ_Type?: unknown; СуммаBalance?: unknown };

export class OneCFinanceProvider implements FinanceProvider {
  private readonly client: OneCODataClient;
  private readonly retry: { sleep: (ms: number) => Promise<void>; random: () => number };

  constructor(
    config: OneCProviderConfig,
    retry: Partial<{ sleep: (ms: number) => Promise<void>; random: () => number }> = {},
  ) {
    this.client = new OneCODataClient(config);
    this.retry = {
      sleep: retry.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
      random: retry.random ?? Math.random,
    };
  }

  async fetchContractBalances(
    input: ContractBalanceFetchRequestDTO,
  ): Promise<ContractBalanceFetchResultDTO> {
    const counterpartyRef = requireReference(input.counterpartyReference.externalId, "Counterparty");
    const organizationRef = requireReference(input.organizationReference.externalId, "Organization");
    const synchronizedAt = requireTimestamp(input.synchronizedAt);
    const condition = `Организация_Key eq guid'${organizationRef}' and Контрагент_Key eq guid'${counterpartyRef}'`;
    const resource = `${REGISTER}/Balance(Condition='${condition.replaceAll("'", "''")}',Dimensions='Договор')`;
    const balanceRows = await this.collection<BalanceRow>(resource, {}, "finance_contract_balance");
    const counts = diagnostics({ rawBalanceCount: balanceRows.length, oneCCallCount: 1 });
    const balances = new Map<string, number>();
    for (const row of balanceRows) {
      const signedBalance = typeof row.СуммаBalance === "number" || text(row.СуммаBalance)
        ? finiteNumber(row.СуммаBalance) : null;
      if (signedBalance === null) throw new IntegrationValidationError("Invalid 1C contract balance.");
      if (signedBalance === 0) { counts.zeroBalanceCount += 1; continue; }
      const ref = requireReference(text(row.Договор_Key), "Contract");
      if (balances.has(ref) && balances.get(ref) !== signedBalance) {
        throw new IntegrationValidationError("Conflicting 1C contract balances.");
      }
      balances.set(ref, signedBalance);
    }

    // The register omits debt-free contracts. Read this counterparty's own
    // catalog pages, including additional contracts, not just the order default.
    const owned = await this.literalPages(
      CONTRACTS, CREDIT_SELECT,
      `Owner eq cast(guid'${counterpartyRef}', '${ONE_C_RESOURCES.partners}')`, "finance_company_contracts",
    );
    counts.oneCCallCount += owned.callCount;
    const contracts = new Map<string, ContractRow>();
    for (const row of owned.rows) {
      const ref = requireReference(text(row.Ref_Key), "Contract");
      addContract(contracts, ref, row);
    }
    // An outstanding amount must never vanish because of an omitted catalog row.
    const missing = new Set([...balances.keys()].filter((ref) => !contracts.has(ref)));
    const exact = await this.findContracts(missing, CREDIT_SELECT);
    counts.oneCCallCount += exact.callCount;
    if (exact.rows.size !== missing.size) {
      throw new IntegrationValidationError("Unresolved 1C contract balance.");
    }
    for (const [ref, row] of exact.rows) contracts.set(ref, row);

    const today = BUSINESS_DATE.format(new Date(synchronizedAt));
    const eligible = new Map<string, { contract: ContractRow; currencyRef: string; status: CreditContract["status"] }>();
    const currencyRefs = new Set<string>();
    for (const [ref, contract] of contracts) {
      if (parseRequiredOneCGuid(contract.Owner) !== counterpartyRef || contract.Owner_Type !== "StandardODATA.Catalog_Контрагенты") {
        throw new IntegrationValidationError("1C contract ownership mismatch.");
      }
      if (parseRequiredOneCGuid(contract["Организация_Key"]) !== organizationRef) {
        if (balances.has(ref)) throw new IntegrationValidationError("1C balance organization mismatch.");
        counts.wrongOrganizationCount += 1;
        continue;
      }
      if (contract["ВидДоговора"] !== "СПокупателем") { counts.wrongContractTypeCount += 1; continue; }
      if (typeof contract.DeletionMark !== "boolean" || typeof contract["Недействителен"] !== "boolean") {
        throw new IntegrationValidationError("Invalid 1C contract status.");
      }
      const status = contractStatus(contract, today);
      if (!balances.has(ref) && status !== "active") {
        if (contract.DeletionMark) counts.deletedContractCount += 1;
        else counts.inactiveContractCount += 1;
        continue;
      }
      const currencyRef = parseRequiredOneCGuid(contract["ВалютаРасчетов_Key"]);
      if (!currencyRef) {
        if (balances.has(ref)) throw new IntegrationValidationError("Missing 1C balance settlement currency.");
        counts.missingCurrencyCount += 1;
        continue;
      }
      eligible.set(ref, { contract, currencyRef, status });
      currencyRefs.add(currencyRef);
    }

    const currencies = await this.findCurrencies(currencyRefs);
    counts.oneCCallCount += currencies.callCount;
    const items: ContractBalanceDTO[] = [];
    const creditSnapshot: ContractCreditSnapshotDTO = {
      source: CONTRACTS, synchronizedAt, complete: counts.missingCurrencyCount === 0, contracts: [],
    };
    for (const [contractRef, { contract, currencyRef, status }] of eligible) {
      const settlement = currencyCode(currencies.rows, currencyRef);
      if (!settlement) {
        if (balances.has(contractRef)) throw new IntegrationValidationError("Unresolved 1C balance settlement currency.");
        creditSnapshot.complete = false;
        if (currencies.rows.get(currencyRef)?.DeletionMark === true) counts.deletedCurrencyCount += 1;
        else counts.missingCurrencyCount += 1;
        continue;
      }
      const signedBalance = balances.get(contractRef) ?? 0;
      creditSnapshot.contracts.push({
        contractRef, currency: settlement, signedBalance, status,
        ...contractCredit(contract, status, settlement, signedBalance),
      });
      if (signedBalance === 0) continue;
      items.push({
        contractReference: reference(contractRef, "contract"),
        contractNumber: text(contract["НомерДоговора"]) || text(contract.Code),
        contractName: text(contract.Description) || text(contract["НомерДоговора"]) || text(contract.Code),
        currencyReference: reference(currencyRef, "currency"),
        currencyCode: settlement,
        signedBalance,
        sourceVersion: null,
        synchronizedAt,
      });
    }
    return { items, nextCursor: null, diagnostics: counts, creditSnapshot };
  }

  async fetchPaymentObligations(
    input: PaymentObligationFetchRequestDTO,
  ): Promise<PaymentObligationFetchResultDTO> {
    const counterpartyRef = requireReference(input.counterpartyReference.externalId, "Counterparty");
    const organizationRef = requireReference(input.organizationReference.externalId, "Organization");
    requireTimestamp(input.synchronizedAt);
    const startDate = validObservationStartDate(input.observationStartDate);
    const sourceFilter = `Контрагент_Key eq guid'${counterpartyRef}' and Организация_Key eq guid'${organizationRef}' and Date ge datetime'${startDate}T00:00:00'`;
    const orderFilter = `${sourceFilter} and ЗапланироватьОплату eq true`;
    const balanceCondition = `Организация_Key eq guid'${organizationRef}' and Контрагент_Key eq guid'${counterpartyRef}'`;

    const [ordersPage, bankPage, cashPage, balanceRows] = await Promise.all([
      this.literalPages(CUSTOMER_ORDERS, ORDER_SELECT, orderFilter, "finance_payment_orders"),
      this.literalPages(BANK_PAYMENTS, PAYMENT_SELECT, sourceFilter, "finance_bank_payments"),
      this.literalPages(CASH_PAYMENTS, PAYMENT_SELECT, sourceFilter, "finance_cash_payments"),
      this.collection<OrderSettlementBalanceRow>(
        `${REGISTER}/Balance(Condition='${balanceCondition.replaceAll("'", "''")}',Dimensions='Договор,Заказ')`,
        {},
        "finance_order_balances",
      ),
    ]);

    const orderRows = ordersPage.rows.filter(isRecord);
    const contractRefs = new Set(orderRows.flatMap((row) => optionalGuid(row["Договор_Key"])));
    const orderCurrencyRefs = new Set(orderRows.flatMap((row) => optionalGuid(row["ВалютаДокумента_Key"])));
    const bankAccountRefs = new Set(orderRows.flatMap((row) => optionalGuid(row["БанковскийСчет_Key"])));
    const contractLookup = await this.findContracts(contractRefs);
    const contractCurrencyRefs = new Set(
      [...contractLookup.rows.values()].flatMap((row) => optionalGuid(row["ВалютаРасчетов_Key"])),
    );
    const currencyLookup = await this.findCurrencies(new Set([...orderCurrencyRefs, ...contractCurrencyRefs]));
    const accountLookup = await this.findBankAccounts(bankAccountRefs);
    const balances = orderBalanceMap(balanceRows);
    const allocations = paymentAllocationMap([
      ...paymentDocumentAllocations(bankPage.rows, "bank"),
      ...paymentDocumentAllocations(cashPage.rows, "cash"),
    ]);

    const items = orderRows.flatMap((row) => mapPaymentObligationSource({
      row,
      expectedCounterpartyRef: counterpartyRef,
      expectedOrganizationRef: organizationRef,
      contracts: contractLookup.rows,
      currencies: currencyLookup.rows,
      bankAccounts: accountLookup.rows,
      balances,
      allocations,
    }));
    return {
      items,
      nextCursor: null,
      diagnostics: {
        ordersReceived: orderRows.length,
        paymentCalendarOrders: items.filter((item) => item.calendarRows.length > 0).length,
        emptyCalendarOrders: items.filter((item) => item.calendarRows.length === 0).length,
        bankPaymentsReceived: bankPage.rows.length,
        cashPaymentsReceived: cashPage.rows.length,
        balanceRowsReceived: balanceRows.length,
        oneCCallCount: ordersPage.callCount + bankPage.callCount + cashPage.callCount + 1
          + contractLookup.callCount + currencyLookup.callCount + accountLookup.callCount,
      },
    };
  }

  async fetchFinanceSnapshots(): Promise<IntegrationPageResultDTO<FinanceSnapshotDTO>> {
    throw new IntegrationUnsupportedOperationError("1C finance snapshots are not implemented.");
  }

  async fetchInvoices(): Promise<IntegrationPageResultDTO<InvoiceDTO>> {
    throw new IntegrationUnsupportedOperationError("1C invoice import is not implemented.");
  }

  private async findContracts(required: Set<string>, select = CONTRACT_SELECT): Promise<{ rows: Map<string, ContractRow>; callCount: number }> {
    const found = new Map<string, ContractRow>();
    const references = [...required];
    let callCount = 0;
    for (let index = 0; index < references.length; index += CONTRACT_BATCH_SIZE) {
      const batch = references.slice(index, index + CONTRACT_BATCH_SIZE);
      const filter = batch.map((reference) => `Ref_Key eq guid'${reference}'`).join(" or ");
      const rows = await this.filteredCollection<ContractRow>(CONTRACTS, select, filter, CONTRACT_BATCH_SIZE, undefined, "finance_contract_lookup");
      callCount += 1;
      for (const row of rows) {
        const ref = parseRequiredOneCGuid(row.Ref_Key);
        if (ref && required.has(ref)) addContract(found, ref, row);
      }
    }
    return { rows: found, callCount };
  }

  private async findCurrencies(required: Set<string>): Promise<{ rows: Map<string, CurrencyRow>; callCount: number }> {
    const found = new Map<string, CurrencyRow>();
    const references = [...required];
    let callCount = 0;
    for (let index = 0; index < references.length; index += CONTRACT_BATCH_SIZE) {
      const batch = references.slice(index, index + CONTRACT_BATCH_SIZE);
      const filter = batch.map((reference) => `Ref_Key eq guid'${reference}'`).join(" or ");
      const rows = await this.literalCurrencyBatch(filter);
      callCount += 1;
      for (const row of rows) {
        const ref = parseRequiredOneCGuid(row.Ref_Key);
        if (ref && required.has(ref)) found.set(ref, row);
      }
    }
    return { rows: found, callCount };
  }

  private async findBankAccounts(required: Set<string>): Promise<{ rows: Map<string, Record<string, unknown>>; callCount: number }> {
    const found = new Map<string, Record<string, unknown>>();
    const references = [...required];
    let callCount = 0;
    for (let index = 0; index < references.length; index += CONTRACT_BATCH_SIZE) {
      const batch = references.slice(index, index + CONTRACT_BATCH_SIZE);
      const filter = batch.map((reference) => `Ref_Key eq guid'${reference}'`).join(" or ");
      const rows = await this.literalCollection(BANK_ACCOUNTS, BANK_ACCOUNT_SELECT, filter, batch.length, 0, "finance_bank_accounts");
      callCount += 1;
      for (const row of rows) {
        const ref = parseRequiredOneCGuid(row.Ref_Key);
        if (ref && required.has(ref) && row.DeletionMark !== true && row["Недействителен"] !== true) found.set(ref, row);
      }
    }
    return { rows: found, callCount };
  }

  private async literalPages(resource: string, select: string, filter: string, requestKind: string): Promise<{ rows: Record<string, unknown>[]; callCount: number }> {
    const rows: Record<string, unknown>[] = [];
    for (let page = 0; page < SOURCE_MAX_PAGES; page += 1) {
      const skip = resource === CONTRACTS && page === 0 ? undefined : page * SOURCE_PAGE_SIZE;
      const current = await this.literalCollection(resource, select, filter, SOURCE_PAGE_SIZE, skip, requestKind);
      rows.push(...current);
      if (current.length < SOURCE_PAGE_SIZE) return { rows, callCount: page + 1 };
    }
    throw new IntegrationValidationError("1C finance source exceeded its bounded page limit.");
  }

  private async literalCollection(resource: string, select: string, filter: string, top: number, skip: number | undefined, requestKind: string): Promise<Record<string, unknown>[]> {
    const rows = await this.filteredCollection<Record<string, unknown>>(resource, select, filter, top, skip, requestKind);
    if (resource === CONTRACTS && !rows.every(isRecord)) throw new IntegrationValidationError("Invalid 1C contract page.");
    return rows.filter(isRecord);
  }

  private async literalCurrencyBatch(filter: string): Promise<CurrencyRow[]> {
    return this.filteredCollection<CurrencyRow>(CURRENCIES, CURRENCY_SELECT, filter, CONTRACT_BATCH_SIZE, undefined, "finance_currency_lookup");
  }

  private async collection<T>(resource: string, params: Record<string, string>, requestKind: string): Promise<T[]> {
    const payload = await this.readWithRetry(
      () => this.client.get(resource, params, { requestKind }),
      resource,
      requestKind,
    );
    if (!payload || typeof payload !== "object" || !Array.isArray((payload as { value?: unknown }).value)) {
      throw new IntegrationValidationError("1C contract balance response is invalid.");
    }
    return (payload as { value: T[] }).value;
  }

  private async filteredCollection<T>(
    resource: string,
    select: string,
    filter: string,
    top: number,
    skip: number | undefined,
    requestKind: string,
  ): Promise<T[]> {
    const payload = await this.readWithRetry(
      () => this.client.getFilteredCollection(resource, { select, filter, top, skip }, { requestKind }),
      resource,
      requestKind,
    );
    if (!isRecord(payload) || !Array.isArray(payload.value)) {
      throw new IntegrationValidationError(`1C ${requestKind} response is invalid.`);
    }
    return payload.value as T[];
  }

  private async readWithRetry(
    read: () => Promise<unknown>,
    resource: string,
    requestKind: string,
  ): Promise<unknown> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await read();
      } catch (error) {
        if (attempt >= SOURCE_MAX_RETRIES || !isRetryableSourceError(error)) throw error;
        const delayMs = financeRetryDelayMs(attempt, this.retry.random());
        const diagnostic = sourceDiagnostic(error);
        console.warn({
          event: "finance_odata_request_retry",
          requestKind,
          resourceName: resource,
          retryAttempt: attempt + 1,
          delayMs,
          statusCode: diagnostic?.statusCode ?? null,
          safeErrorSummary: diagnostic?.safeErrorSummary ?? null,
        });
        await this.retry.sleep(delayMs);
      }
    }
  }
}

function isRetryableSourceError(error: unknown): boolean {
  if (error instanceof IntegrationTimeoutError) return true;
  if (error instanceof IntegrationProviderUnavailableError) {
    const networkCode = isRecord(error) && typeof error.networkCode === "string" ? error.networkCode : null;
    if (networkCode === null) return isRecord(error) && "cause" in error && error.cause !== null;
    return [
      "ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "UND_ERR_SOCKET",
      "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
    ].includes(networkCode);
  }
  const statusCode = sourceDiagnostic(error)?.statusCode;
  return statusCode !== undefined && [429, 500, 502, 503, 504].includes(statusCode);
}

function financeRetryDelayMs(retryIndex: number, random: number): number {
  const base = SOURCE_RETRY_DELAYS_MS[retryIndex] ?? SOURCE_RETRY_DELAYS_MS.at(-1) ?? 1_500;
  return base + Math.round(base * 0.2 * Math.max(0, Math.min(1, random)));
}

function sourceDiagnostic(error: unknown): { statusCode?: number; safeErrorSummary?: string | null } | null {
  if (!isRecord(error) || !isRecord(error.diagnostic)) return null;
  const statusCode = typeof error.diagnostic.statusCode === "number" ? error.diagnostic.statusCode : undefined;
  const safeErrorSummary = typeof error.diagnostic.safeErrorSummary === "string"
    ? error.diagnostic.safeErrorSummary.slice(0, 180)
    : null;
  return { statusCode, safeErrorSummary };
}

type CreditContract = ContractCreditSnapshotDTO["contracts"][number];

function addContract(target: Map<string, ContractRow>, ref: string, row: ContractRow) {
  const previous = target.get(ref);
  if (previous && CREDIT_SELECT.split(",").some((key) => key !== "Ref_Key" && previous[key] !== row[key])) {
    throw new IntegrationValidationError("Conflicting 1C contracts.");
  }
  target.set(ref, row);
}

function contractStatus(row: ContractRow, today: string): CreditContract["status"] {
  if (row.DeletionMark) return "deleted";
  const start = oneCDate(row["ДатаДоговора"]);
  const end = oneCDate(row["СрокДействия"]);
  if (row["Недействителен"] || (start && start > today) || (end && end !== "0001-01-01" && end < today)) {
    return "inactive";
  }
  return "active";
}

function contractCredit(row: ContractRow, status: CreditContract["status"], currency: string, signedBalance: number):
  Pick<CreditContract, "scope" | "limitCurrency" | "limit" | "used" | "available" | "poolRef"> {
  const empty = { poolRef: null, limit: null, used: null, available: null };
  const enabled = row["PS_КонтролироватьСуммуЗадолженности"];
  if (status !== "active" || enabled === false) return { ...empty, scope: "none" };
  if (enabled !== true) return { ...empty, scope: "unknown" };
  const amount = row["PS_ДопустимаяСуммаЗадолженности"];
  // 1C controls an independent MDL ceiling on each contract, regardless of
  // parent, payment terms and settlement currency. Never convert foreign debt.
  const limitCurrency = "MDL";
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0
    || !oneCDate(row["ДатаДоговора"]) || !oneCDate(row["СрокДействия"])) {
    return { ...empty, scope: "unknown", limitCurrency };
  }
  const used = currency === limitCurrency || signedBalance <= 0 ? Math.max(0, signedBalance) : null;
  const available = used === null ? null : Decimal.max(0, new Decimal(amount).minus(used)).toNumber();
  return { poolRef: null, scope: "independent", limitCurrency, limit: amount, used, available };
}

function requireReference(value: string, label: string): string {
  const parsed = parseRequiredOneCGuid(value);
  if (!parsed) throw new IntegrationValidationError(`${label} reference is invalid.`);
  return parsed;
}

function diagnostics(input: Partial<ContractBalanceFetchDiagnosticsDTO>): ContractBalanceFetchDiagnosticsDTO {
  return {
    rawBalanceCount: 0, zeroBalanceCount: 0, invalidBalanceCount: 0, missingContractCount: 0,
    deletedContractCount: 0, inactiveContractCount: 0, wrongCounterpartyCount: 0,
    wrongOrganizationCount: 0, wrongContractTypeCount: 0, missingCurrencyCount: 0,
    deletedCurrencyCount: 0, oneCCallCount: 0, ...input,
  };
}

function requireTimestamp(value: string): string {
  if (!Number.isFinite(Date.parse(value))) throw new IntegrationValidationError("Synchronization time is invalid.");
  return new Date(value).toISOString();
}

function finiteNumber(value: unknown): number | null {
  const result = typeof value === "number" ? value : Number(value);
  return Number.isFinite(result) ? result : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function reference(externalId: string, externalType: string) {
  return { providerCode: "one-c", externalId, externalType };
}

function validObservationStartDate(value: string | undefined): string {
  const result = value?.trim() || DEFAULT_OBSERVATION_START_DATE;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(`${result}T00:00:00Z`))) {
    throw new IntegrationValidationError("Finance observation start date is invalid.");
  }
  return result;
}

function optionalGuid(value: unknown): string[] {
  const parsed = parseRequiredOneCGuid(value);
  return parsed ? [parsed] : [];
}

function isoTimestamp(value: unknown): string | null {
  return parseOneCChisinauTimestamp(value);
}

function oneCDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const date = value.match(/^(\d{4}-\d{2}-\d{2})(?:T|$)/)?.[1] ?? null;
  return date && Number.isFinite(Date.parse(`${date}T00:00:00Z`)) ? date : null;
}

function mapCalendarRows(value: unknown): PaymentCalendarRowDTO[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (!isRecord(candidate)) return [];
    const lineNumber = finiteNumber(candidate.LineNumber);
    const dueDate = oneCDate(candidate["ДатаОплаты"]);
    const paymentPercent = finiteNumber(candidate["ПроцентОплаты"]);
    const plannedAmount = finiteNumber(candidate["СуммаОплаты"]);
    const vatAmount = finiteNumber(candidate["СуммаНДСОплаты"]);
    return lineNumber !== null && Number.isSafeInteger(lineNumber) && lineNumber >= 0 && dueDate
      && paymentPercent !== null && plannedAmount !== null && vatAmount !== null
      ? [{ lineNumber, dueDate, paymentPercent, plannedAmount, vatAmount }]
      : [];
  });
}

function paymentDocumentAllocations(rows: Record<string, unknown>[], paymentType: "bank" | "cash"): Array<{ orderRef: string; allocation: PaymentAllocationDTO }> {
  return rows.flatMap((document) => {
    const paymentRef = parseRequiredOneCGuid(document.Ref_Key);
    const paymentDate = isoTimestamp(document.Date);
    const posted = document.Posted;
    const deletionMarked = document.DeletionMark;
    if (!paymentRef || !paymentDate || typeof posted !== "boolean" || typeof deletionMarked !== "boolean") return [];
    const breakdown = Array.isArray(document["РасшифровкаПлатежа"]) ? document["РасшифровкаПлатежа"] : [];
    return breakdown.flatMap((candidate) => {
      if (!isRecord(candidate) || candidate["Заказ_Type"] !== CUSTOMER_ORDER_TYPE) return [];
      const orderRef = parseRequiredOneCGuid(candidate["Заказ"]);
      const amount = finiteNumber(candidate["СуммаРасчетов"]);
      if (!orderRef || amount === null || amount < 0) return [];
      return [{ orderRef, allocation: {
        paymentReference: reference(paymentRef, paymentType === "bank" ? BANK_PAYMENTS : CASH_PAYMENTS),
        paymentType,
        paymentDate,
        sourceVersion: text(document.DataVersion) || null,
        posted,
        deletionMarked,
        settlementAmount: amount,
      } satisfies PaymentAllocationDTO }];
    });
  });
}

function paymentAllocationMap(rows: Array<{ orderRef: string; allocation: PaymentAllocationDTO }>): Map<string, PaymentAllocationDTO[]> {
  const result = new Map<string, PaymentAllocationDTO[]>();
  for (const row of rows) result.set(row.orderRef, [...(result.get(row.orderRef) ?? []), row.allocation]);
  return result;
}

function orderBalanceMap(rows: OrderSettlementBalanceRow[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const row of rows) {
    if (row["Заказ_Type"] !== CUSTOMER_ORDER_TYPE) continue;
    const orderRef = parseRequiredOneCGuid(row["Заказ"]);
    const balance = finiteNumber(row["СуммаBalance"]);
    if (orderRef && balance !== null) result.set(orderRef, (result.get(orderRef) ?? 0) + balance);
  }
  return result;
}

function mapPaymentObligationSource(input: {
  row: Record<string, unknown>;
  expectedCounterpartyRef: string;
  expectedOrganizationRef: string;
  contracts: Map<string, ContractRow>;
  currencies: Map<string, CurrencyRow>;
  bankAccounts: Map<string, Record<string, unknown>>;
  balances: Map<string, number>;
  allocations: Map<string, PaymentAllocationDTO[]>;
}): PaymentObligationSourceDTO[] {
  const orderRef = parseRequiredOneCGuid(input.row.Ref_Key);
  const orderDate = oneCDate(input.row.Date);
  if (!orderRef || !orderDate || typeof input.row.Posted !== "boolean" || typeof input.row.DeletionMark !== "boolean") return [];
  const counterpartyRef = parseRequiredOneCGuid(input.row["Контрагент_Key"]);
  const organizationRef = parseRequiredOneCGuid(input.row["Организация_Key"]);
  if (counterpartyRef !== input.expectedCounterpartyRef || organizationRef !== input.expectedOrganizationRef) return [];
  const contractRef = parseRequiredOneCGuid(input.row["Договор_Key"]);
  const orderCurrencyRef = parseRequiredOneCGuid(input.row["ВалютаДокумента_Key"]);
  const contract = contractRef ? input.contracts.get(contractRef) : null;
  const contractCurrencyRef = contract ? parseRequiredOneCGuid(contract["ВалютаРасчетов_Key"]) : null;
  const accountRef = parseRequiredOneCGuid(input.row["БанковскийСчет_Key"]);
  const account = accountRef ? input.bankAccounts.get(accountRef) : null;
  const allocations = (input.allocations.get(orderRef) ?? []).filter((row) => row.posted && !row.deletionMarked);
  const paidAmount = allocations.reduce((sum, row) => sum + row.settlementAmount, 0);
  const latestPaymentAt = allocations.reduce<string | null>((latest, row) => !latest || row.paymentDate > latest ? row.paymentDate : latest, null);
  return [{
    orderReference: reference(orderRef, CUSTOMER_ORDERS),
    orderNumber: text(input.row.Number),
    orderDate,
    counterpartyReference: counterpartyRef ? reference(counterpartyRef, "counterparty") : null,
    contractReference: contractRef ? reference(contractRef, "contract") : null,
    organizationReference: organizationRef ? reference(organizationRef, "organization") : null,
    sourceOrderDataVersion: text(input.row.DataVersion) || null,
    sourceModifiedAt: isoTimestamp(input.row["ДатаИзменения"]),
    orderPosted: input.row.Posted,
    orderDeletionMarked: input.row.DeletionMark,
    orderStatus: text(input.row["СостояниеЗаказа"]) || null,
    paymentMethod: text(input.row["ТипДенежныхСредств"]),
    bankAccountReference: accountRef ? reference(accountRef, "bank-account") : null,
    bankAccountName: account ? text(account.Description) || text(account.Code) || null : null,
    orderCurrencyReference: orderCurrencyRef ? reference(orderCurrencyRef, "currency") : null,
    orderCurrencyCode: currencyCode(input.currencies, orderCurrencyRef),
    contractCurrencyReference: contractCurrencyRef ? reference(contractCurrencyRef, "currency") : null,
    contractCurrencyCode: currencyCode(input.currencies, contractCurrencyRef),
    calendarRows: mapCalendarRows(input.row["ПлатежныйКалендарь"]),
    paidAmount,
    remainingAmount: input.balances.has(orderRef) ? input.balances.get(orderRef)! : null,
    latestPaymentAt,
    allocations,
  }];
}

function currencyCode(currencies: Map<string, CurrencyRow>, referenceValue: string | null): string | null {
  const currency = referenceValue ? currencies.get(referenceValue) : null;
  if (!currency || currency.DeletionMark === true) return null;
  const code = text(currency.Code);
  const description = text(currency.Description);
  // The finance catalog also publishes USD as 840. Require both fields to agree.
  if (code === "840" && description.toUpperCase() === "USD") return "USD";
  return normalizeOneCCurrencyCode(code || description);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
