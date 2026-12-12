import Decimal from "decimal.js";

import { recordLiveProviderCall } from "@/src/lib/performance/request-diagnostics";

import type { GlobalOrderHistoryPageResult, OrderProvider, SalesOrderHistoryExistenceResult, SalesOrderHistoryPageResult } from "../../contracts";
import type {
  GlobalOrderHistoryCounterpartyDTO,
  GlobalSalesOrderHistoryHeaderDTO,
  GlobalSalesOrderHistoryItemDTO,
  IntegrationPageResultDTO,
  SalesOrderDTO,
  SalesOrderExportResultDTO,
  SalesOrderHistoryDTO,
  SalesOrderHistoryStateCode,
} from "../../dto";
import { normalizeOneCCurrencyCode } from "./one-c-currency";
import {
  IntegrationForbiddenError,
  IntegrationHttpError,
  IntegrationProviderUnavailableError,
  IntegrationTimeoutError,
  IntegrationUnauthorizedError,
  IntegrationValidationError,
} from "../../errors";
import type { OneCProviderConfig } from "./one-c-provider.config";
import { OneCODataClient } from "./one-c-odata-client";
import { resolveOneCOrderVat } from "./one-c-order-vat";
import { validateIncludedOrderVat } from "../../mapping/sales-order-vat";

const CUSTOMER_ORDER_RESOURCE = "Document_ЗаказПокупателя";
const CUSTOMER_ORDER_TYPE = "StandardODATA.Document_ЗаказПокупателя";
const PRODUCT_TYPE = "StandardODATA.Catalog_Номенклатура";
const UNIT_TYPE = "StandardODATA.Catalog_КлассификаторЕдиницИзмерения";
const ORDER_STATE_RESOURCE = "Catalog_СостоянияЗаказовПокупателей";
const ORDER_STATE_TYPE = `StandardODATA.${ORDER_STATE_RESOURCE}`;
const CURRENCY_RESOURCE = "Catalog_Валюты";
const GLOBAL_ORDER_ITEM_RESOURCE = "Document_ЗаказПокупателя_Запасы";
const COUNTERPARTY_RESOURCE = "Catalog_Контрагенты";

export type OneCCustomerOrderPayload =
  | ReturnType<typeof buildOneCCustomerOrderPayload>
  | ReturnType<typeof buildLegacyMinimalOneCCustomerOrderPayload>;

export class OneCCustomerOrderProvider implements OrderProvider {
  private readonly stateCache = new Map<string, Promise<StateResolution>>();
  private readonly currencyCache = new Map<string, Promise<CurrencyResolution>>();

  constructor(private readonly config: OneCProviderConfig) {}

  resolveSalesOrderVat(input: Parameters<NonNullable<OrderProvider["resolveSalesOrderVat"]>>[0]) {
    return resolveOneCOrderVat(this.config, input);
  }

  async exportSalesOrder(order: SalesOrderDTO): Promise<SalesOrderExportResultDTO> {
    const { baseUrl, username, password } = this.config;
    if (!baseUrl || !username || !password) {
      throw new IntegrationProviderUnavailableError("1C order export is not configured.");
    }
    const url = new URL(`${baseUrl.replace(/\/$/, "")}/${CUSTOMER_ORDER_RESOURCE}`);
    url.searchParams.set("$format", "json");
    const payload = this.config.useLegacyMinimalOrderPayload
      ? buildLegacyMinimalOneCCustomerOrderPayload(order)
      : buildOneCCustomerOrderPayload(order);

    console.info({
      event: "one_c_customer_order_request",
      stage: "one_c_http_request",
      resource: CUSTOMER_ORDER_RESOURCE,
      submissionKey: order.portalOrderReference,
      payloadKeys: Object.keys(payload).sort(),
      lineCount: order.items.length,
      totalUnits: order.items.reduce((total, item) => total + item.quantity, 0),
    });

    let response: Response;
    try {
      recordLiveProviderCall();
      response = await fetch(url, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json; charset=utf-8",
          Authorization: `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(this.config.requestTimeoutMs),
      });
    } catch (error) {
      console.error({
        event: "one_c_customer_order_failed",
        stage: "one_c_http_request",
        resource: CUSTOMER_ORDER_RESOURCE,
        submissionKey: order.portalOrderReference,
        errorType: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : null,
      });
      if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
        throw new IntegrationTimeoutError("1C customer order creation timed out.");
      }
      throw new IntegrationProviderUnavailableError("1C customer order creation is unavailable.");
    }

    const responseBody = await readExportBody(response);
    const responseDiagnostic = {
      event: "one_c_customer_order_response",
      stage: "one_c_http_response",
      resource: CUSTOMER_ORDER_RESOURCE,
      submissionKey: order.portalOrderReference,
      httpStatus: response.status,
      responseBodyLength: Buffer.byteLength(responseBody, "utf8"),
    };
    if (response.ok) console.info(responseDiagnostic);
    else console.error(responseDiagnostic);

    if (response.status === 401) throw new IntegrationUnauthorizedError();
    if (response.status === 403) throw new IntegrationForbiddenError();
    if (response.status >= 500) throw new IntegrationProviderUnavailableError("1C customer order result is uncertain.");
    if (!response.ok) throw new IntegrationHttpError();

    let value: unknown;
    try {
      value = JSON.parse(responseBody);
    } catch {
      console.error({
        event: "one_c_customer_order_failed",
        stage: "one_c_response_validation",
        resource: CUSTOMER_ORDER_RESOURCE,
        submissionKey: order.portalOrderReference,
        httpStatus: response.status,
        responseBodyLength: Buffer.byteLength(responseBody, "utf8"),
      });
      throw new IntegrationProviderUnavailableError("1C returned an invalid customer order response.");
    }
    if (!isCreatedOrderResponse(value) || value.Posted === true) {
      console.error({
        event: "one_c_customer_order_failed",
        stage: "one_c_response_validation",
        resource: CUSTOMER_ORDER_RESOURCE,
        submissionKey: order.portalOrderReference,
        httpStatus: response.status,
        responseBodyLength: Buffer.byteLength(responseBody, "utf8"),
      });
      throw new IntegrationProviderUnavailableError("1C returned an invalid customer order response.");
    }

    try {
      const verifiedOrder = await readBackCreatedOrder(this.config, order, value.Ref_Key);
      return toExportResult(verifiedOrder, order);
    } catch (error) {
      // A successful POST cannot safely be retried on malformed or conflicting evidence.
      if (error instanceof IntegrationProviderUnavailableError || error instanceof IntegrationTimeoutError) throw error;
      throw new IntegrationProviderUnavailableError("1C customer order verification is inconclusive.");
    }
  }

  async findExportedSalesOrders(order: SalesOrderDTO): Promise<SalesOrderExportResultDTO[]> {
    const { baseUrl, username, password } = this.config;
    if (!baseUrl || !username || !password) {
      throw new IntegrationProviderUnavailableError("1C order reconciliation is not configured.");
    }
    const url = new URL(`${baseUrl.replace(/\/$/, "")}/${CUSTOMER_ORDER_RESOURCE}`);
    url.searchParams.set("$select", readBackFields);
    url.searchParams.set("$filter", `substringof('${escapeODataLiteral(order.portalOrderReference)}',Комментарий) eq true`);
    url.searchParams.set("$top", "3");
    url.searchParams.set("$format", "json");

    const response = await fetchOneC(this.config, url, "1C order reconciliation is unavailable.");
    const responseBody = await response.text();
    if (!response.ok) throw new IntegrationProviderUnavailableError("1C order reconciliation is unavailable.");

    let value: unknown;
    try {
      value = JSON.parse(responseBody);
    } catch {
      throw new IntegrationValidationError("1C order reconciliation returned invalid JSON.");
    }
    if (!isOrderCollection(value)) {
      throw new IntegrationValidationError("1C order reconciliation returned an invalid response.");
    }

    // Empty results permit a new submission. A hit with conflicting evidence
    // must remain in reconciliation, even if another row matches the token.
    return value.value.map((candidate) => {
      if (!isCreatedOrderResponse(candidate)
        || !candidate.Комментарий?.includes(order.portalOrderReference)
        || !isVerifiedOrderReadBack(candidate, order, candidate.Ref_Key)) {
        throw new IntegrationProviderUnavailableError("1C reconciliation found a conflicting customer order.");
      }
      return toExportResult(candidate, order);
    });
  }

  async fetchSalesOrders(): Promise<IntegrationPageResultDTO<SalesOrderDTO>> {
    throw new IntegrationValidationError("1C customer order import is not implemented.");
  }

  async fetchGlobalOrderHistoryCounterparties(
    input: Parameters<NonNullable<OrderProvider["fetchGlobalOrderHistoryCounterparties"]>>[0],
  ): Promise<GlobalOrderHistoryPageResult<GlobalOrderHistoryCounterpartyDTO>> {
    return this.fetchGlobalPage(input, COUNTERPARTY_RESOURCE, [
      "Ref_Key", "DeletionMark", "ВидКонтрагента", "ВидГосударственногоОргана",
    ], "Ref_Key asc", (value) => {
      if (!isRecordValue(value)) return null;
      const reference = stringValue(value.Ref_Key);
      if (!isOneCGuid(reference) || typeof value.DeletionMark !== "boolean") return null;
      return {
        reference: externalReference(reference, "counterparty"),
        deletionMark: value.DeletionMark,
        counterpartyTypeCode: nullableString(value["ВидКонтрагента"]),
        governmentBodyTypeCode: nullableString(value["ВидГосударственногоОргана"]),
      };
    });
  }

  async fetchGlobalSalesOrderHistoryHeaders(
    input: Parameters<NonNullable<OrderProvider["fetchGlobalSalesOrderHistoryHeaders"]>>[0],
  ): Promise<GlobalOrderHistoryPageResult<GlobalSalesOrderHistoryHeaderDTO>> {
    const page = await this.fetchGlobalPage<{ parsed: ParsedHistoryRow; operationCode: string | null }>(input, CUSTOMER_ORDER_RESOURCE,
      [...HISTORY_ORDER_FIELDS.split(","), "ВидОперации"],
      "Date asc,Ref_Key asc", (value) => {
        if (!isRecordValue(value)) return null;
        const partnerRef = stringValue(value["Контрагент_Key"]);
        const parsed = parseHistoryRow(value, partnerRef);
        return parsed ? { parsed, operationCode: nullableString(value["ВидОперации"]) } : null;
      });
    const stateReferences = [...new Set(page.items.flatMap((item) => item.parsed.stateRef ? [item.parsed.stateRef] : []))];
    const currencyReferences = [...new Set(page.items.flatMap((item) => item.parsed.currencyRef ? [item.parsed.currencyRef] : []))];
    const context = { syncId: "global-order-history", page: globalPageNumber(input.page?.cursor, input.page?.limit) };
    const [stateEntries, currencyEntries] = await Promise.all([
      Promise.all(stateReferences.map(async (reference) => [reference, await this.resolveState(reference, context)] as const)),
      Promise.all(currencyReferences.map(async (reference) => [reference, await this.resolveCurrency(reference, context)] as const)),
    ]);
    const states = new Map(stateEntries);
    const currencies = new Map(currencyEntries);
    return {
      ...page,
      items: page.items.map(({ parsed, operationCode }) => ({
        ...parsed.dto,
        stateReference: parsed.stateRef ? externalReference(parsed.stateRef, "customer-order-state") : null,
        stateRaw: parsed.stateRef ? states.get(parsed.stateRef)?.description ?? null : null,
        stateCode: parsed.stateRef ? states.get(parsed.stateRef)?.code ?? "unknown" : null,
        currencyCode: parsed.currencyRef ? currencies.get(parsed.currencyRef)?.code ?? null : null,
        items: [],
        sourceCounterpartyTypeCode: null,
        sourceGovernmentBodyTypeCode: null,
        sourceOperationCode: operationCode,
      })),
    };
  }

  async fetchGlobalSalesOrderHistoryItems(
    input: Parameters<NonNullable<OrderProvider["fetchGlobalSalesOrderHistoryItems"]>>[0],
  ): Promise<GlobalOrderHistoryPageResult<GlobalSalesOrderHistoryItemDTO>> {
    return this.fetchGlobalPage(input, GLOBAL_ORDER_ITEM_RESOURCE, [
      "Ref_Key", "LineNumber", "Номенклатура", "Характеристика_Key",
      "Количество", "Цена", "Сумма", "Всего",
    ], "Ref_Key asc,LineNumber asc", (value) => {
      if (!isRecordValue(value)) return null;
      const orderRef = stringValue(value.Ref_Key);
      const item = parseHistoryItem(value, 0);
      return isOneCGuid(orderRef) && item
        ? { ...item, orderReference: externalReference(orderRef, "customer-order") }
        : null;
    }, isNonPositiveHistoryItem);
  }

  private async fetchGlobalPage<T>(
    input: import("../../dto").IntegrationSyncWindowDTO,
    resource: string,
    fields: string[],
    orderBy: string,
    map: (value: unknown) => T | null,
    isExcluded: (value: unknown) => boolean = () => false,
  ): Promise<GlobalOrderHistoryPageResult<T>> {
    const startedAt = performance.now();
    const limit = parseGlobalHistoryLimit(input.page?.limit);
    const cursor = input.page?.cursor ?? "0";
    const client = new OneCODataClient({
      baseUrl: this.config.baseUrl,
      username: this.config.username,
      password: this.config.password,
      requestTimeoutMs: this.config.requestTimeoutMs,
    });
    const payload = isContinuationCursor(cursor)
      ? await client.getContinuation(resource, cursor, { requestKind: "global-order-history-continuation" })
      : await client.get(resource, {
          $select: fields.join(","),
          $orderby: orderBy,
          $top: String(limit),
          $skip: String(parseHistoryCursor(cursor)),
          $format: "json",
        }, { requestKind: "global-order-history-page" });
    if (!isHistoryEnvelope(payload)) {
      throw new IntegrationValidationError("1C global order history returned an invalid response.");
    }
    const items: T[] = [];
    let excludedRowCount = 0;
    for (const value of payload.value) {
      const mapped = map(value);
      if (mapped) items.push(mapped);
      else if (isExcluded(value)) excludedRowCount += 1;
    }
    if (payload.value.length > 0 && items.length === 0 && excludedRowCount < payload.value.length) {
      throw new IntegrationValidationError("1C global order history page contains no valid rows.");
    }
    return {
      items,
      nextCursor: globalNextCursor(payload, cursor, limit),
      rawRowCount: payload.value.length,
      rejectedRowCount: payload.value.length - items.length - excludedRowCount,
      excludedRowCount,
      requestCount: 1,
      requestDurationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  }

  async fetchSalesOrderHistory(
    input: Parameters<OrderProvider["fetchSalesOrderHistory"]>[0],
  ): Promise<SalesOrderHistoryPageResult> {
    const partnerRef = input.partnerCompanyReference?.externalId.trim();
    if (!partnerRef || !isOneCGuid(partnerRef)) {
      throw new IntegrationValidationError("1C counterparty reference is invalid.");
    }

    const limit = parseHistoryLimit(input.page?.limit);
    const skip = parseHistoryCursor(input.page?.cursor);
    const headerOnly = input.historyReadMode === "incremental_headers" || input.historyReadMode === "integrity_headers";
    const dateFilter = input.historyReadMode === "incremental_headers" && input.historyDateFrom
      ? ` and Date ge datetime'${oneCDateLiteral(input.historyDateFrom)}'`
      : "";
    const orderBy = input.historyReadMode === "incremental_headers" ? "Date asc,Ref_Key asc" : "Ref_Key asc";
    const literalODataQuery =
      `$filter=Контрагент_Key eq guid'${partnerRef}'${dateFilter}` +
      `&$select=${HISTORY_ORDER_FIELDS}` +
      `&$orderby=${orderBy}&$top=${limit}&$skip=${skip}&$format=json`;
    const exactFinalUrl = `${requiredBaseUrl(this.config)}/${CUSTOMER_ORDER_RESOURCE}?${literalODataQuery}`;

    console.info({
      event: "one_c_order_history_request",
      deployedCommitSha: process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "local",
      historyProviderImplementation: this.constructor.name,
      historyQueryMode: input.historyReadMode ?? "full",
      queryBuilderMode: "literal_1c_compatible",
      urlSearchParamsUsed: false,
      filterLiteralPreserved: true,
      headerIncludesInventoryLines: false,
      orderByApplied: true,
      resource: CUSTOMER_ORDER_RESOURCE,
      literalODataQuery,
      exactFinalUrl,
      requestUrl: exactFinalUrl,
      skip,
      top: limit,
    });

    let response: Response;
    try {
      response = await fetchOneC(this.config, exactFinalUrl, "1C order history is unavailable.");
    } catch (error) {
      console.error({
        event: "one_c_order_history_request_failed",
        stage: "odata_transport",
        resource: CUSTOMER_ORDER_RESOURCE,
        requestUrl: exactFinalUrl,
        skip,
        top: limit,
        ...safeErrorDiagnostic(error),
      });
      throw error;
    }
    const responseBody = await response.text();
    if (!response.ok) {
      console.error({
        event: "one_c_order_history_request_failed",
        stage: "odata_http",
        resource: CUSTOMER_ORDER_RESOURCE,
        requestUrl: exactFinalUrl,
        skip,
        top: limit,
        httpStatus: response.status,
        responseBody: safeODataErrorBody(responseBody),
      });
      throw historyHttpError(response.status);
    }

    let envelope: unknown;
    try {
      envelope = JSON.parse(responseBody);
    } catch (error) {
      console.error({
        event: "one_c_order_history_request_failed",
        stage: "odata_json",
        resource: CUSTOMER_ORDER_RESOURCE,
        requestUrl: exactFinalUrl,
        skip,
        top: limit,
        httpStatus: response.status,
        contentType: response.headers.get("content-type"),
        ...safeErrorDiagnostic(error),
      });
      throw new IntegrationValidationError("1C order history returned invalid JSON.");
    }
    if (!isHistoryEnvelope(envelope)) {
      console.error({
        event: "one_c_order_history_request_failed",
        stage: "odata_envelope",
        resource: CUSTOMER_ORDER_RESOURCE,
        requestUrl: exactFinalUrl,
        skip,
        top: limit,
        httpStatus: response.status,
        resultShape: describeODataShape(envelope),
      });
      throw new IntegrationValidationError("1C order history returned an invalid response.");
    }

    const parsedRows = envelope.value.flatMap((row, index) => {
      const parsed = parseHistoryRow(row, partnerRef);
      if (!parsed) {
        console.warn({
          event: "one_c_order_history_row_rejected",
          resource: CUSTOMER_ORDER_RESOURCE,
          pageOffset: skip,
          rowIndex: index,
          reason: "invalid_shape",
        });
        return [];
      }
      return [parsed];
    });
    const rejectedRowCount = envelope.value.length - parsedRows.length;
    if (envelope.value.length > 0 && parsedRows.length === 0) {
      throw new IntegrationValidationError("1C order history page contains no valid order identities.");
    }
    const rowsByReference = new Map<string, ParsedHistoryRow>();
    let duplicateRowCount = 0;
    for (const row of parsedRows) {
      const reference = row.dto.reference.externalId.toLowerCase();
      if (rowsByReference.has(reference)) {
        duplicateRowCount += 1;
        console.warn({ event: "one_c_order_history_duplicate", resource: CUSTOMER_ORDER_RESOURCE, pageOffset: skip, orderRef: reference });
        continue;
      }
      rowsByReference.set(reference, row);
    }
    const rows = [...rowsByReference.values()];
    console.info({
      event: "one_c_order_history_page_received",
      resource: CUSTOMER_ORDER_RESOURCE,
      skip,
      top: limit,
      receivedRowCount: envelope.value.length,
      mappedRowCount: rows.length,
      firstRefKey: rows[0]?.dto.reference.externalId ?? null,
      lastRefKey: rows.at(-1)?.dto.reference.externalId ?? null,
    });
    if (headerOnly) {
      return {
        items: rows.map(toHistoryHeader),
        nextCursor: envelope.value.length === limit ? String(skip + limit) : null,
        rawRowCount: envelope.value.length,
        mappedRowCount: rows.length,
        rejectedRowCount,
        lineRowCount: 0,
        lineWarningCount: 0,
        lineReadFailedReferences: [],
        duplicateRowCount,
        enrichmentWarningCount: 0,
        requestCount: 1,
      };
    }
    const syncContext = input.historySyncContext ?? {
      syncId: "provider-only",
      page: Math.floor(skip / limit) + 1,
    };
    const stateReferences = [...new Set(rows.flatMap((row) => row.stateRef ? [row.stateRef] : []))];
    const currencyReferences = [...new Set(rows.flatMap((row) => row.currencyRef ? [row.currencyRef] : []))];
    const [stateEntries, currencyEntries] = await Promise.all([
      Promise.all(stateReferences.map(async (reference) => [reference, await this.resolveState(reference, syncContext)] as const)),
      Promise.all(currencyReferences.map(async (reference) => [reference, await this.resolveCurrency(reference, syncContext)] as const)),
    ]);
    const states = new Map(stateEntries);
    const currencies = new Map(currencyEntries);
    const enrichmentWarningCount = [...states.values(), ...currencies.values()]
      .filter((resolution) => resolution.warningReason !== null).length;
    console.info({
      event: "partner_order_history_page_enrichment_completed",
      syncId: syncContext.syncId,
      page: syncContext.page,
      stateReferenceCount: stateReferences.length,
      currencyReferenceCount: currencyReferences.length,
      warningCount: enrichmentWarningCount,
    });
    const resolvedRows = await mapWithConcurrency(rows, HISTORY_LINE_CONCURRENCY, (row, rowIndex) =>
      this.resolveHistoryRow(row, states, currencies, skip, rowIndex));
    const lineEligibleRows = resolvedRows.filter((row) => !row.dto.deletionMark);
    if (lineEligibleRows.length > 0 && lineEligibleRows.every((row) => row.lineReadFailed)) {
      throw new IntegrationProviderUnavailableError("1C order lines are unavailable.");
    }
    const items = resolvedRows.map((row) => row.dto);
    const lineWarningCount = resolvedRows.reduce((sum, row) => sum + row.lineWarningCount, 0);
    const lineReadFailedReferences = resolvedRows.flatMap((row) =>
      row.lineReadFailed ? [row.dto.reference.externalId] : []);

    return {
      items,
      nextCursor: envelope.value.length === limit ? String(skip + limit) : null,
      rawRowCount: envelope.value.length,
      mappedRowCount: items.length,
      rejectedRowCount,
      lineRowCount: items.reduce((sum, item) => sum + item.items.length, 0),
      lineWarningCount,
      lineReadFailedReferences,
      duplicateRowCount,
      enrichmentWarningCount,
    };
  }

  async fetchSalesOrderHistoryByReferences(
    input: Parameters<NonNullable<OrderProvider["fetchSalesOrderHistoryByReferences"]>>[0],
  ): Promise<SalesOrderHistoryPageResult> {
    const partnerRef = input.partnerCompanyReference?.externalId.trim();
    if (!partnerRef || !isOneCGuid(partnerRef)) throw new IntegrationValidationError("1C counterparty reference is invalid.");
    const references = [...new Set(input.orderReferences.map((item) => item.externalId.trim().toLowerCase()))];
    if (!references.length || references.length > 100 || references.some((reference) => !isOneCGuid(reference))) {
      throw new IntegrationValidationError("1C active order reference batch is invalid.");
    }
    const context = input.historySyncContext ?? { syncId: "active-order-refresh", page: 1 };
    let warningCount = 0;
    const items = await mapWithConcurrency(references, HISTORY_LINE_CONCURRENCY, async (reference, index) => {
      const url = new URL(`${requiredBaseUrl(this.config)}/${CUSTOMER_ORDER_RESOURCE}(guid'${reference}')`);
      url.searchParams.set("$select", `${HISTORY_ORDER_FIELDS},${HISTORY_LINES_FIELD}`);
      url.searchParams.set("$format", "json");
      const response = await fetchOneC(this.config, url, "1C active order refresh is unavailable.");
      const responseBody = await response.text();
      if (!response.ok) {
        console.error({ event: "one_c_active_order_refresh_failed", orderRef: reference, requestUrl: url.toString(), httpStatus: response.status, safeResponseBody: safeODataErrorBody(responseBody) });
        throw historyHttpError(response.status);
      }
      let value: unknown;
      try { value = JSON.parse(responseBody); }
      catch { throw new IntegrationValidationError("1C active order refresh returned invalid JSON."); }
      const parsed = parseHistoryRow(value, partnerRef);
      if (!parsed || !isRecordValue(value) || !Array.isArray(value[HISTORY_LINES_FIELD])) {
        throw new IntegrationValidationError(`1C active order row ${index} is invalid.`);
      }
      const lines = value[HISTORY_LINES_FIELD].map((line, lineIndex) => {
        const mapped = parseHistoryItem(line, lineIndex + 1);
        if (!mapped) throw new IntegrationValidationError(`1C active order line ${lineIndex} is invalid.`);
        return mapped;
      });
      const [state, currency] = await Promise.all([
        parsed.stateRef ? this.resolveState(parsed.stateRef, context) : Promise.resolve<StateResolution | null>(null),
        parsed.currencyRef ? this.resolveCurrency(parsed.currencyRef, context) : Promise.resolve<CurrencyResolution | null>(null),
      ]);
      warningCount += Number(Boolean(state?.warningReason)) + Number(Boolean(currency?.warningReason));
      return {
        ...parsed.dto,
        stateReference: parsed.stateRef ? externalReference(parsed.stateRef, "customer-order-state") : null,
        stateRaw: state?.description ?? null,
        stateCode: parsed.stateRef ? state?.code ?? "unknown" : null,
        currencyCode: currency?.code ?? null,
        items: lines,
      };
    });
    return {
      items,
      nextCursor: null,
      rawRowCount: items.length,
      mappedRowCount: items.length,
      rejectedRowCount: 0,
      lineRowCount: items.reduce((sum, item) => sum + item.items.length, 0),
      lineWarningCount: 0,
      lineReadFailedReferences: [],
      duplicateRowCount: references.length - items.length,
      enrichmentWarningCount: warningCount,
      requestCount: references.length,
    };
  }

  async verifySalesOrderHistoryReferences(
    input: Parameters<NonNullable<OrderProvider["verifySalesOrderHistoryReferences"]>>[0],
  ): Promise<SalesOrderHistoryExistenceResult> {
    const startedAt = performance.now();
    const partnerRef = input.partnerCompanyReference?.externalId.trim();
    if (!partnerRef || !isOneCGuid(partnerRef)) throw new IntegrationValidationError("1C counterparty reference is invalid.");
    const references = [...new Set(input.orderReferences.map((item) => item.externalId.trim().toLowerCase()))];
    if (!references.length || references.length > 25 || references.some((reference) => !isOneCGuid(reference))) {
      throw new IntegrationValidationError("1C order existence batch is invalid.");
    }

    const requestCount = 1;
    const referenceFilter = references.map((reference) => `Ref_Key eq guid'${reference}'`).join(" or ");
    const query = `$filter=Контрагент_Key eq guid'${partnerRef}' and (${referenceFilter})&$select=${HISTORY_ORDER_FIELDS}&$top=${references.length}&$format=json`;
    const requestUrl = `${requiredBaseUrl(this.config)}/${CUSTOMER_ORDER_RESOURCE}?${query}`;
    let response: Response;
    try {
      response = await fetchOneC(this.config, requestUrl, "1C order existence verification is unavailable.");
    } catch (error) {
      if (error instanceof IntegrationUnauthorizedError || error instanceof IntegrationForbiddenError) throw error;
      return unknownExistence(references, requestCount, performance.now() - startedAt);
    }
    const responseBody = await response.text();
    if (response.status === 401 || response.status === 403) throw historyHttpError(response.status);
    if (!response.ok) return unknownExistence(references, requestCount, performance.now() - startedAt);

    let envelope: unknown;
    try { envelope = JSON.parse(responseBody); }
    catch { return unknownExistence(references, requestCount, performance.now() - startedAt); }
    if (!isHistoryEnvelope(envelope)) return unknownExistence(references, requestCount, performance.now() - startedAt);

    const found = new Map<string, ParsedHistoryRow>();
    const conflicted = new Set<string>();
    for (const value of envelope.value) {
      const parsed = parseHistoryRow(value, partnerRef);
      if (!parsed) return unknownExistence(references, requestCount, performance.now() - startedAt);
      const reference = parsed.dto.reference.externalId.toLowerCase();
      if (!references.includes(reference)) return unknownExistence(references, requestCount, performance.now() - startedAt);
      const previous = found.get(reference);
      if (previous && previous.dto.sourceVersion !== parsed.dto.sourceVersion) conflicted.add(reference);
      else found.set(reference, parsed);
    }

    const envelopeRecord = envelope as Record<string, unknown>;
    const hasContinuation = typeof envelopeRecord["@odata.nextLink"] === "string"
      || typeof envelopeRecord["odata.nextLink"] === "string";
    return {
      results: references.map((reference) => {
        if (conflicted.has(reference)) return { reference: externalReference(reference, "customer-order"), status: "unknown" as const, header: null };
        const row = found.get(reference);
        const value = row
          ? existenceFromRow(row)
          : { status: hasContinuation ? "unknown" as const : "absent" as const, header: null };
        return { reference: externalReference(reference, "customer-order"), ...value };
      }),
      requestCount,
      requestDurationMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  }

  private async resolveHistoryRow(
    row: ParsedHistoryRow,
    states: ReadonlyMap<string, StateResolution>,
    currencies: ReadonlyMap<string, CurrencyResolution>,
    skip: number,
    rowIndex: number,
  ): Promise<{ dto: SalesOrderHistoryDTO; lineWarningCount: number; lineReadFailed: boolean }> {
    const lineResult = row.dto.deletionMark
      ? { items: [], warningCount: 0, readFailed: false }
      : await this.fetchHistoryLines(row.dto.reference.externalId, skip, rowIndex);
    return {
      dto: {
        ...row.dto,
        stateReference: row.stateRef ? externalReference(row.stateRef, "customer-order-state") : null,
        stateRaw: row.stateRef ? states.get(row.stateRef)?.description ?? null : null,
        stateCode: row.stateRef ? states.get(row.stateRef)?.code ?? "unknown" : null,
        currencyCode: row.currencyRef ? currencies.get(row.currencyRef)?.code ?? null : null,
        items: lineResult.items,
      },
      lineWarningCount: lineResult.warningCount,
      lineReadFailed: lineResult.readFailed,
    };
  }

  private async fetchHistoryLines(
    orderRef: string,
    skip: number,
    rowIndex: number,
  ): Promise<{ items: SalesOrderHistoryDTO["items"]; warningCount: number; readFailed: boolean }> {
    const url = new URL(`${requiredBaseUrl(this.config)}/${CUSTOMER_ORDER_RESOURCE}(guid'${orderRef}')`);
    url.searchParams.set("$select", "Ref_Key,Запасы");
    url.searchParams.set("$format", "json");
    let response: Response;
    try {
      response = await fetchOneC(this.config, url, "1C order lines are unavailable.");
    } catch (error) {
      if (error instanceof IntegrationUnauthorizedError || error instanceof IntegrationForbiddenError) throw error;
      logHistoryLineWarning("line_transport", orderRef, skip, rowIndex, null, null, error);
      return { items: [], warningCount: 1, readFailed: true };
    }
    const responseBody = await response.text();
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw historyHttpError(response.status);
      logHistoryLineWarning("line_http", orderRef, skip, rowIndex, response.status, responseBody);
      return { items: [], warningCount: 1, readFailed: true };
    }
    let value: unknown;
    try {
      value = JSON.parse(responseBody);
    } catch (error) {
      logHistoryLineWarning("line_json", orderRef, skip, rowIndex, response.status, responseBody, error);
      return { items: [], warningCount: 1, readFailed: true };
    }
    if (!isRecordValue(value) || stringValue(value.Ref_Key).toLowerCase() !== orderRef.toLowerCase() || !Array.isArray(value["Запасы"])) {
      logHistoryLineWarning("line_envelope", orderRef, skip, rowIndex, response.status, responseBody);
      return { items: [], warningCount: 1, readFailed: true };
    }
    let warningCount = 0;
    const items = value["Запасы"].flatMap((line, lineIndex) => {
      const parsed = parseHistoryItem(line, lineIndex + 1);
      if (!parsed) {
        warningCount += 1;
        console.warn({
          event: "one_c_order_history_line_rejected",
          stage: "line_mapping",
          orderRef,
          pageOffset: skip,
          rowIndex,
          lineIndex,
          rejectedField: invalidHistoryItemField(line),
        });
        return [];
      }
      return [parsed];
    });
    return { items, warningCount, readFailed: false };
  }

  private resolveState(reference: string, context: HistorySyncContext): Promise<StateResolution> {
    const cached = this.stateCache.get(reference);
    if (cached) {
      logReferenceCacheHit("state", ORDER_STATE_RESOURCE, reference, context, this.config);
      return cached;
    }
    const request = this.fetchState(reference, context);
    this.stateCache.set(reference, request);
    return request;
  }

  private async fetchState(reference: string, context: HistorySyncContext): Promise<StateResolution> {
    const result = await fetchHistoryReference(this.config, "state", ORDER_STATE_RESOURCE, reference, context);
    if (!result.row) return { code: "unknown", description: null, warningReason: result.warningReason };
    const row = result.row;
    const description = typeof row.Description === "string" ? row.Description.trim() : "";
    const stateCode = ORDER_STATE_CODES[normalizeStateDescription(description)] ?? "unknown";
    if (stateCode === "unknown") {
      console.warn({ event: "one_c_order_state_unmapped", stateReference: reference, description });
    }
    if (stateCode === "unknown") {
      logReferenceWarning("state", reference, context, result.exactFinalUrl, result.httpStatus,
        result.safeResponseBody, "unmapped_description", "odata_record", describeODataShape(row));
    }
    return {
      code: stateCode,
      description,
      warningReason: stateCode === "unknown" ? "unmapped_description" : null,
    };
  }

  private resolveCurrency(reference: string, context: HistorySyncContext): Promise<CurrencyResolution> {
    const cached = this.currencyCache.get(reference);
    if (cached) {
      logReferenceCacheHit("currency", CURRENCY_RESOURCE, reference, context, this.config);
      return cached;
    }
    const request = this.fetchCurrency(reference, context);
    this.currencyCache.set(reference, request);
    return request;
  }

  private async fetchCurrency(reference: string, context: HistorySyncContext): Promise<CurrencyResolution> {
    const result = await fetchHistoryReference(this.config, "currency", CURRENCY_RESOURCE, reference, context);
    if (!result.row) return { code: null, description: null, warningReason: result.warningReason };
    const row = result.row;
    const raw = typeof row.Code === "string" && row.Code.trim()
      ? row.Code.trim()
      : typeof row.Description === "string" ? row.Description.trim() : "";
    const code = raw ? normalizeOneCCurrencyCode(raw) : null;
    if (!code) {
      logReferenceWarning("currency", reference, context, result.exactFinalUrl, result.httpStatus,
        result.safeResponseBody, "unmapped_currency", "odata_record", describeODataShape(row));
    }
    return {
      code,
      description: typeof row.Description === "string" ? row.Description.trim() : null,
      warningReason: code ? null : "unmapped_currency",
    };
  }
}

const HISTORY_ORDER_FIELDS = [
  "Ref_Key",
  "Number",
  "Date",
  "Posted",
  "DeletionMark",
  "Контрагент_Key",
  "Договор_Key",
  "ДатаОтгрузки",
  "СуммаДокумента",
  "ВалютаДокумента_Key",
  "СостояниеЗаказа",
  "СостояниеЗаказа_Type",
  "DataVersion",
].join(",");

const HISTORY_LINE_CONCURRENCY = 5;
const HISTORY_LINES_FIELD = "\u0417\u0430\u043f\u0430\u0441\u044b";

const ORDER_STATE_CODES: Readonly<Record<string, SalesOrderHistoryStateCode>> = {
  "открыт": "open",
  "предзаказ": "preorder",
  "тест": "test",
  "завершен": "completed",
};

type ParsedHistoryRow = {
  stateRef: string | null;
  currencyRef: string | null;
  dto: Omit<SalesOrderHistoryDTO, "stateReference" | "stateRaw" | "stateCode" | "currencyCode">;
};

type HistorySyncContext = {
  syncId: string;
  page: number;
};

type ReferenceKind = "state" | "currency";

type StateResolution = {
  code: SalesOrderHistoryStateCode;
  description: string | null;
  warningReason: string | null;
};

type CurrencyResolution = {
  code: string | null;
  description: string | null;
  warningReason: string | null;
};

type HistoryReferenceResult = {
  row: Record<string, unknown> | null;
  exactFinalUrl: string;
  httpStatus: number | null;
  safeResponseBody: string | null;
  warningReason: string | null;
};

function toHistoryHeader(row: ParsedHistoryRow): SalesOrderHistoryDTO {
  return {
    ...row.dto,
    stateReference: row.stateRef ? externalReference(row.stateRef, "customer-order-state") : null,
    stateRaw: null,
    stateCode: null,
    currencyCode: null,
    items: [],
  };
}

function existenceFromRow(row: ParsedHistoryRow) {
  return {
    status: row.dto.deletionMark ? "deletion_marked" as const : "exists" as const,
    header: toHistoryHeader(row),
  };
}

function unknownExistence(references: string[], requestCount: number, durationMs: number): SalesOrderHistoryExistenceResult {
  return {
    results: references.map((reference) => ({
      reference: externalReference(reference, "customer-order"),
      status: "unknown",
      header: null,
    })),
    requestCount,
    requestDurationMs: Math.round(durationMs * 100) / 100,
  };
}

function oneCDateLiteral(value: string): string {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) throw new IntegrationValidationError("1C order history Date cursor is invalid.");
  return parsed.toISOString().replace(/\.\d{3}Z$/, "");
}

function parseHistoryRow(value: unknown, partnerRef: string): ParsedHistoryRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const reference = stringValue(row.Ref_Key);
  const counterpartyRef = stringValue(row["Контрагент_Key"]);
  const documentDate = dateValue(row.Date);
  const number = stringValue(row.Number);
  const total = finiteNumber(row["СуммаДокумента"]);
  if (
    !isOneCGuid(reference) ||
    counterpartyRef.toLowerCase() !== partnerRef.toLowerCase() ||
    !documentDate ||
    typeof row.Posted !== "boolean" ||
    typeof row.DeletionMark !== "boolean" ||
    total === null || total < 0
  ) {
    return null;
  }

  const stateRef = nullableOneCGuid(row["СостояниеЗаказа"]);
  const currencyRef = nullableOneCGuid(row["ВалютаДокумента_Key"]);
  const contractRef = nullableOneCGuid(row["Договор_Key"]);

  return {
    stateRef,
    currencyRef,
    dto: {
      reference: externalReference(reference, "customer-order"),
      partnerCompanyReference: externalReference(counterpartyRef, "counterparty"),
      contractReference: contractRef ? externalReference(contractRef, "customer-contract") : null,
      currencyReference: currencyRef ? externalReference(currencyRef, "currency") : null,
      number,
      documentDate,
      requestedDeliveryDate: dateValue(row["ДатаОтгрузки"]),
      posted: row.Posted,
      deletionMark: row.DeletionMark,
      documentTotal: total,
      sourceVersion: nullableString(row.DataVersion),
      items: [],
    },
  };
}

function parseHistoryItem(value: unknown, fallbackLineNumber: number) {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const productRef = stringValue(row["Номенклатура"]);
  const quantity = finiteNumber(row["Количество"]);
  const unitPrice = finiteNumber(row["Цена"]);
  const lineTotal = finiteNumber(row["Всего"] ?? row["Сумма"]);
  if (!isOneCGuid(productRef) || quantity === null || quantity <= 0 || unitPrice === null || unitPrice < 0 || lineTotal === null || lineTotal < 0) {
    return null;
  }
  const characteristicRef = nullableOneCGuid(row["Характеристика_Key"]);
  const sourceLine = finiteNumber(row.LineNumber);
  return {
    lineNumber: sourceLine !== null && Number.isInteger(sourceLine) && sourceLine > 0
      ? sourceLine
      : fallbackLineNumber,
    productReference: externalReference(productRef, "catalog-product"),
    characteristicReference: characteristicRef ? externalReference(characteristicRef, "product-characteristic") : null,
    quantity,
    unitPrice,
    lineTotal,
  };
}

function invalidHistoryItemField(value: unknown): string {
  if (!isRecordValue(value)) return "row";
  if (!isOneCGuid(stringValue(value["Номенклатура"]))) return "product";
  const quantity = finiteNumber(value["Количество"]);
  if (quantity === null) return "quantity";
  const unitPrice = finiteNumber(value["Цена"]);
  if (unitPrice === null || unitPrice < 0) return "unit_price";
  const lineTotal = finiteNumber(value["Всего"] ?? value["Сумма"]);
  if (lineTotal === null || lineTotal < 0) return "line_total";
  if (quantity <= 0) return "non_positive_quantity";
  return "unknown";
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function mapWithConcurrency<TValue, TResult>(
  values: readonly TValue[],
  concurrency: number,
  mapper: (value: TValue, index: number) => Promise<TResult>,
): Promise<TResult[]> {
  const results = new Array<TResult>(values.length);
  let nextIndex = 0;
  async function worker(): Promise<void> {
    while (nextIndex < values.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(values[index]!, index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, () => worker()));
  return results;
}

async function fetchHistoryReference(
  config: OneCProviderConfig,
  referenceKind: ReferenceKind,
  resource: string,
  reference: string,
  context: HistorySyncContext,
): Promise<HistoryReferenceResult> {
  const exactFinalUrl = buildHistoryReferenceUrl(config, resource, reference);
  console.info({
    event: "one_c_order_history_reference_lookup_started",
    syncId: context.syncId,
    page: context.page,
    referenceKind,
    referenceRef: reference,
    exactFinalUrl,
    cacheHit: false,
    expectedResponseShape: expectedReferenceShape(referenceKind),
  });

  let response: Response;
  try {
    response = await fetchOneC(config, exactFinalUrl, "1C order reference data is unavailable.");
  } catch (error) {
    logReferenceWarning(referenceKind, reference, context, exactFinalUrl, null, null,
      "transport_error", expectedReferenceShape(referenceKind), safeErrorDiagnostic(error));
    return { row: null, exactFinalUrl, httpStatus: null, safeResponseBody: null, warningReason: "transport_error" };
  }

  const responseBody = await response.text();
  const safeResponseBody = safeODataErrorBody(responseBody);
  if (!response.ok) {
    logReferenceWarning(referenceKind, reference, context, exactFinalUrl, response.status,
      safeResponseBody, "http_error", expectedReferenceShape(referenceKind), { responseType: "http_error" });
    return { row: null, exactFinalUrl, httpStatus: response.status, safeResponseBody, warningReason: "http_error" };
  }

  let body: unknown;
  try {
    body = JSON.parse(responseBody);
  } catch {
    logReferenceWarning(referenceKind, reference, context, exactFinalUrl, response.status,
      safeResponseBody, "invalid_json", expectedReferenceShape(referenceKind), { responseType: "invalid_json" });
    return { row: null, exactFinalUrl, httpStatus: response.status, safeResponseBody, warningReason: "invalid_json" };
  }

  if (!isHistoryReferenceRow(body, reference, referenceKind)) {
    logReferenceWarning(referenceKind, reference, context, exactFinalUrl, response.status,
      safeResponseBody, "invalid_shape", expectedReferenceShape(referenceKind), describeODataShape(body));
    return { row: null, exactFinalUrl, httpStatus: response.status, safeResponseBody, warningReason: "invalid_shape" };
  }

  console.info({
    event: "one_c_order_history_reference_lookup_succeeded",
    syncId: context.syncId,
    page: context.page,
    referenceKind,
    referenceRef: reference,
    exactFinalUrl,
    httpStatus: response.status,
    safeResponseBody,
    cacheHit: false,
    expectedResponseShape: expectedReferenceShape(referenceKind),
    actualResponseShape: describeODataShape(body),
    resolvedCode: typeof body.Code === "string" ? body.Code.trim() : null,
    resolvedDescription: typeof body.Description === "string" ? body.Description.trim() : null,
  });
  return { row: body, exactFinalUrl, httpStatus: response.status, safeResponseBody, warningReason: null };
}

function buildHistoryReferenceUrl(config: OneCProviderConfig, resource: string, reference: string): string {
  if (!isOneCGuid(reference)) throw new IntegrationValidationError("1C order reference is invalid.");
  const select = resource === ORDER_STATE_RESOURCE
    ? "Ref_Key,Description,DeletionMark"
    : "Ref_Key,Code,Description,DeletionMark";
  return `${requiredBaseUrl(config)}/${resource}(guid'${reference}')` +
    `?$select=${select}&$format=json`;
}

function isHistoryReferenceRow(
  value: unknown,
  reference: string,
  referenceKind: ReferenceKind,
): value is Record<string, unknown> {
  if (
    !isRecordValue(value) ||
    stringValue(value.Ref_Key).toLowerCase() !== reference.toLowerCase() ||
    value.DeletionMark === true
  ) {
    return false;
  }
  return referenceKind !== "state" || (
    typeof value.Description === "string" && value.Description.trim().length > 0
  );
}

function expectedReferenceShape(referenceKind: ReferenceKind): string {
  return referenceKind === "state"
    ? `${ORDER_STATE_TYPE} record with Ref_Key, Description, DeletionMark`
    : "StandardODATA.Catalog_Валюты record with Ref_Key, Code, Description, DeletionMark";
}

function normalizeStateDescription(value: string): string {
  return value.trim().toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
}

function logReferenceCacheHit(
  referenceKind: ReferenceKind,
  resource: string,
  reference: string,
  context: HistorySyncContext,
  config: OneCProviderConfig,
): void {
  console.info({
    event: "one_c_order_history_reference_cache_hit",
    syncId: context.syncId,
    page: context.page,
    referenceKind,
    referenceRef: reference,
    exactFinalUrl: buildHistoryReferenceUrl(config, resource, reference),
    cacheHit: true,
  });
}

function logReferenceWarning(
  referenceKind: ReferenceKind,
  reference: string,
  context: HistorySyncContext,
  exactFinalUrl: string,
  httpStatus: number | null,
  safeResponseBody: string | null,
  warningReason: string,
  expectedResponseShape: string,
  actualResponseShape: unknown,
): void {
  console.warn({
    event: "one_c_order_history_reference_lookup_warning",
    syncId: context.syncId,
    page: context.page,
    referenceKind,
    referenceRef: reference,
    exactFinalUrl,
    httpStatus,
    safeResponseBody,
    cacheHit: false,
    expectedResponseShape,
    actualResponseShape,
    resolvedCode: null,
    resolvedDescription: null,
    warningReason,
  });
}

function historyHttpError(status: number): Error {
  if (status === 401) return new IntegrationUnauthorizedError();
  if (status === 403) return new IntegrationForbiddenError();
  if (status >= 500) return new IntegrationProviderUnavailableError("1C order history is unavailable.");
  return new IntegrationHttpError();
}

function safeODataErrorBody(body: string): string {
  const category = classifyOneCResponseBody(body);
  return JSON.stringify({
    category,
    bodyLength: Buffer.byteLength(body, "utf8"),
  });
}

function logHistoryLineWarning(
  stage: "line_transport" | "line_http" | "line_json" | "line_envelope",
  orderRef: string,
  pageOffset: number,
  rowIndex: number,
  httpStatus: number | null,
  responseBody: string | null,
  error?: unknown,
): void {
  console.warn({
    event: "one_c_order_history_line_warning",
    stage,
    resource: CUSTOMER_ORDER_RESOURCE,
    orderRef,
    pageOffset,
    rowIndex,
    httpStatus,
    errorCategory: responseBody ? classifyOneCResponseBody(responseBody) : "transport_error",
    responseBodyLength: responseBody ? Buffer.byteLength(responseBody, "utf8") : null,
    errorType: error?.constructor?.name ?? (error === undefined ? null : typeof error),
    errorName: error instanceof Error ? error.name : null,
  });
}

function classifyOneCResponseBody(body: string): string {
  const normalized = body.toLocaleLowerCase("ru");
  if (normalized.includes("лиценз") || normalized.includes("license")) return "one_c_license_unavailable";
  if (normalized.includes("odata.error") || normalized.includes('"error"')) return "odata_error";
  if (normalized.trimStart().startsWith("<")) return "unexpected_xml";
  return normalized.trim() ? "unexpected_response" : "empty_response";
}

function safeErrorDiagnostic(error: unknown): { errorType: string; errorName: string | null; errorMessage: string | null } {
  return {
    errorType: error?.constructor?.name ?? typeof error,
    errorName: error instanceof Error ? error.name : null,
    errorMessage: error instanceof Error ? error.message : null,
  };
}

function describeODataShape(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { rootType: Array.isArray(value) ? "array" : typeof value, rootKeys: [] };
  }
  const record = value as Record<string, unknown>;
  return {
    rootType: "object",
    rootKeys: Object.keys(record).slice(0, 20),
    valueType: Array.isArray(record.value) ? "array" : typeof record.value,
    valueLength: Array.isArray(record.value) ? record.value.length : null,
  };
}

function requiredBaseUrl(config: OneCProviderConfig): string {
  if (!config.baseUrl || !config.username || !config.password) {
    throw new IntegrationProviderUnavailableError("1C order history is not configured.");
  }
  return config.baseUrl.replace(/\/$/, "");
}

function parseHistoryCursor(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new IntegrationValidationError("1C order history cursor is invalid.");
  }
  return parsed;
}

function parseHistoryLimit(value: number | undefined): number {
  const limit = value ?? 100;
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw new IntegrationValidationError("1C order history page size is invalid.");
  }
  return Math.min(limit, 250);
}

function isNonPositiveHistoryItem(value: unknown): boolean {
  if (!isRecordValue(value)) return false;
  return isOneCGuid(stringValue(value.Ref_Key))
    && invalidHistoryItemField(value) === "non_positive_quantity";
}

function parseGlobalHistoryLimit(value: number | undefined): number {
  const limit = value ?? 1000;
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 1000) {
    throw new IntegrationValidationError("1C global order history page size is invalid.");
  }
  return limit;
}

function isContinuationCursor(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function globalNextCursor(
  envelope: { value: unknown[] },
  cursor: string,
  limit: number,
): string | null {
  const record = envelope as Record<string, unknown>;
  const continuation = record["@odata.nextLink"] ?? record["odata.nextLink"];
  if (typeof continuation === "string" && continuation.trim()) return continuation.trim();
  if (envelope.value.length < limit) return null;
  return String(globalCursorOffset(cursor) + limit);
}

function globalCursorOffset(cursor: string | null | undefined): number {
  if (!cursor) return 0;
  if (isContinuationCursor(cursor)) {
    const skip = new URL(cursor).searchParams.get("$skip");
    return parseHistoryCursor(skip);
  }
  return parseHistoryCursor(cursor);
}

function globalPageNumber(cursor: string | null | undefined, limit: number | undefined): number {
  return Math.floor(globalCursorOffset(cursor) / parseGlobalHistoryLimit(limit)) + 1;
}

function isHistoryEnvelope(value: unknown): value is { value: unknown[] } {
  return Boolean(value && typeof value === "object" && Array.isArray((value as { value?: unknown }).value));
}

function isOneCGuid(value: string): boolean {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) &&
    value.toLowerCase() !== "00000000-0000-0000-0000-000000000000";
}

function nullableOneCGuid(value: unknown): string | null {
  const text = stringValue(value);
  return isOneCGuid(text) ? text.toLowerCase() : null;
}

function externalReference(externalId: string, externalType: string) {
  return { providerCode: "one-c", externalId: externalId.toLowerCase(), externalType };
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nullableString(value: unknown): string | null {
  const text = stringValue(value);
  return text || null;
}

function finiteNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function dateValue(value: unknown): string | null {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return value;
}

async function readExportBody(response: Response) {
  try {
    return await response.text();
  } catch {
    throw new IntegrationProviderUnavailableError("1C customer order response is incomplete.");
  }
}

async function readBackCreatedOrder(
  config: OneCProviderConfig,
  order: SalesOrderDTO,
  externalId: string,
): Promise<CreatedOrderResponse> {
  const url = new URL(
    `${config.baseUrl!.replace(/\/$/, "")}/${CUSTOMER_ORDER_RESOURCE}(guid'${externalId}')`,
  );
  url.searchParams.set("$select", readBackFields);
  url.searchParams.set("$format", "json");

  const response = await fetchOneC(config, url, "1C customer order read-back is unavailable.");

  const responseBody = await readExportBody(response);
  if (!response.ok) {
    console.error({
      event: "one_c_customer_order_read_back",
      stage: "one_c_order_read_back",
      resource: CUSTOMER_ORDER_RESOURCE,
      submissionKey: order.portalOrderReference,
      httpStatus: response.status,
      errorCategory: "http_error",
      safeResponseBody: safeODataErrorBody(responseBody),
    });
    throw new IntegrationProviderUnavailableError(
      "1C customer order read-back is unavailable.",
    );
  }

  let value: unknown;
  try {
    value = JSON.parse(responseBody);
  } catch {
    console.error({
      event: "one_c_customer_order_read_back",
      stage: "one_c_order_read_back",
      resource: CUSTOMER_ORDER_RESOURCE,
      submissionKey: order.portalOrderReference,
      httpStatus: response.status,
      errorCategory: "invalid_json",
      responseBodyLength: Buffer.byteLength(responseBody, "utf8"),
    });
    throw new IntegrationProviderUnavailableError(
      "1C customer order read-back is invalid.",
    );
  }
  if (!isVerifiedOrderReadBack(value, order, externalId)) {
    throw new IntegrationProviderUnavailableError(
      "1C customer order read-back does not match the submitted order.",
    );
  }
  console.info({
    event: "one_c_customer_order_read_back",
    stage: "one_c_order_read_back",
    resource: CUSTOMER_ORDER_RESOURCE,
    submissionKey: order.portalOrderReference,
    httpStatus: response.status,
    external1cRef: externalId,
    posted: (value as Record<string, unknown>).Posted === true,
    lineCount: order.items.length,
    verificationResult: "matched",
  });
  return value;
}

export function buildOneCCustomerOrderPayload(order: SalesOrderDTO, now = new Date()) {
  const checkout = checkoutFields(order);
  return {
    Date: toOneCChisinauLocalDateTime(now),
    Posted: false,
    Контрагент_Key: order.partnerCompanyReference.externalId,
    Договор_Key: order.contractReference.externalId,
    Автор_Key: order.authorReference.externalId,
    Организация_Key: order.organizationReference.externalId,
    ВидЦен_Key: order.priceTypeReference.externalId,
    ВалютаДокумента_Key: order.currencyReference.externalId,
    Курс: 1,
    Кратность: 1,
    СостояниеЗаказа: order.orderStateReference.externalId,
    СтруктурнаяЕдиницаПродажи_Key: order.salesStructuralUnitReference.externalId,
    СтруктурнаяЕдиницаРезерв_Key: order.reservationStructuralUnitReference.externalId,
    ВидОперации: "ЗаказНаПродажу",
    ...checkout,
    УчитыватьВНУ: true,
    ДатаОтгрузки: order.requestedDeliveryDate,
    СуммаДокумента: roundMoney(order.documentTotal),
    Комментарий: order.comment,
    Запасы: order.items.map((item, index) => ({
      Номенклатура: item.productReference.externalId,
      Номенклатура_Type: PRODUCT_TYPE,
      Характеристика_Key: item.characteristicReference.externalId,
      ЕдиницаИзмерения: item.unitReference.externalId,
      ЕдиницаИзмерения_Type: UNIT_TYPE,
      Цена: item.price?.amount,
      Количество: item.quantity,
      Сумма: roundMoney(item.lineTotal),
      Всего: roundMoney(item.lineTotal),
      СтавкаНДС_Key: item.vatRateReference.externalId,
      СуммаНДС: item.vatAmount,
      ДатаОтгрузки: order.requestedDeliveryDate,
      СтруктурнаяЕдиницаРезерв_Key: order.reservationStructuralUnitReference.externalId,
      ТипНоменклатурыЗапас: true,
      Резерв: 0,
      РезервОтгрузка: 0,
      КлючСвязи: index + 1,
    })),
  };
}

export function buildLegacyMinimalOneCCustomerOrderPayload(
  order: SalesOrderDTO,
  now = new Date(),
) {
  const requestedDeliveryDate = toOneCDateTime(order.requestedDeliveryDate);
  const checkout = checkoutFields(order);

  return {
    Date: toOneCChisinauLocalDateTime(now),
    ДатаОтгрузки: requestedDeliveryDate,
    Контрагент_Key: order.partnerCompanyReference.externalId,
    Договор_Key: order.contractReference.externalId,
    Организация_Key: order.organizationReference.externalId,
    ВидЦен_Key: order.priceTypeReference.externalId,
    ВалютаДокумента_Key: order.currencyReference.externalId,
    Кратность: 1,
    СуммаДокумента: roundMoney(order.documentTotal),
    ...checkout,
    Комментарий: order.comment,
    Запасы: order.items.map((item, index) => ({
      СтавкаНДС_Key: item.vatRateReference.externalId,
      СуммаНДС: item.vatAmount,
      LineNumber: index + 1,
      ТипНоменклатурыЗапас: true,
      Номенклатура: item.productReference.externalId,
      Номенклатура_Type: PRODUCT_TYPE,
      Характеристика_Key: item.characteristicReference.externalId,
      ЕдиницаИзмерения: item.unitReference.externalId,
      ЕдиницаИзмерения_Type: UNIT_TYPE,
      Цена: item.price?.amount,
      Сумма: roundMoney(item.lineTotal),
      Количество: item.quantity,
      Всего: roundMoney(item.lineTotal),
    })),
  };
}

function checkoutFields(order: SalesOrderDTO) {
  const paymentMethod = requirePaymentMethod(order);
  const fulfillmentMethod = order.fulfillmentMethod ?? "pickup";
  const plannedPaymentDate = requirePlannedPaymentDate(order);
  const carrierRef = fulfillmentMethod === "delivery"
    ? order.carrierReference?.externalId
    : null;
  if (fulfillmentMethod === "delivery" && !carrierRef) {
    throw new IntegrationValidationError("1C delivery carrier is required.");
  }
  validateIncludedOrderVat(order);
  if (order.items.some((item) => !isOneCGuid(item.vatRateReference?.externalId))) {
    throw new IntegrationValidationError("1C VAT rate reference is missing.");
  }
  return {
    НалогообложениеНДС: "ОблагаетсяНДС",
    НДСВключатьВСтоимость: true,
    СуммаВключаетНДС: order.vatIncluded,
    ТипДенежныхСредств: paymentMethod === "cash" ? "Наличные" : "Безналичные",
    СпособДоставки: fulfillmentMethod === "delivery" ? "Курьер" : "Самовывоз",
    ...(carrierRef ? { СлужбаДоставки_Key: carrierRef } : {}),
    ЗапланироватьОплату: true,
    ПлатежныйКалендарь: [{
      LineNumber: 1,
      ДатаОплаты: toOneCDateTime(plannedPaymentDate),
      ПроцентОплаты: 100,
      СуммаОплаты: roundMoney(order.documentTotal),
      СуммаНДСОплаты: order.vatAmount,
    }],
  };
}

function toOneCDateTime(value: Date | string): string {
  if (value instanceof Date) {
    return toOneCChisinauLocalDateTime(value);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${value}T00:00:00`;
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new IntegrationValidationError("1C customer order date is invalid.");
  }
  return parsed.toISOString().slice(0, 19);
}

function roundMoney(value: number): number {
  return new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

export function toOneCChisinauLocalDateTime(value: Date): string {
  if (!Number.isFinite(value.getTime())) {
    throw new IntegrationValidationError("1C customer order date is invalid.");
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Chisinau",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value;
  const year = part("year");
  const month = part("month");
  const day = part("day");
  const hour = part("hour");
  const minute = part("minute");
  const second = part("second");
  if (!year || !month || !day || !hour || !minute || !second) {
    throw new IntegrationValidationError("1C customer order date is invalid.");
  }
  return `${year}-${month}-${day}T${hour}:${minute}:${second}`;
}

function isCreatedOrderResponse(value: unknown): value is { Ref_Key: string; Number: string; Date: string; Posted?: boolean } {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.Ref_Key === "string" && isOneCGuid(row.Ref_Key)
    && typeof row.Number === "string" && row.Number.trim().length > 0
    && typeof row.Date === "string" && Number.isFinite(Date.parse(row.Date))
    && (row.Posted === undefined || typeof row.Posted === "boolean");
}

type CreatedOrderResponse = {
  СуммаВключаетНДС?: boolean;
  НалогообложениеНДС?: string;
  НДСВключатьВСтоимость?: boolean;
  Организация_Key?: string;
  Ref_Key: string;
  Number: string;
  Date: string;
  Posted: boolean;
  Контрагент_Key?: string;
  Договор_Key?: string;
  ДатаОтгрузки?: string;
  СуммаДокумента?: number | string;
  Комментарий?: string;
  Запасы?: unknown[];
  ВидЦен_Key?: string;
  ВалютаДокумента_Key?: string;
  ТипДенежныхСредств?: string;
  ЗапланироватьОплату?: boolean;
  ПлатежныйКалендарь?: unknown[];
  СпособДоставки?: string;
  СлужбаДоставки_Key?: string;
};

const readBackFields = "Ref_Key,Number,Date,Posted,Контрагент_Key,Договор_Key,Организация_Key,ВидЦен_Key,ВалютаДокумента_Key,ТипДенежныхСредств,ЗапланироватьОплату,ПлатежныйКалендарь,СпособДоставки,СлужбаДоставки_Key,ДатаОтгрузки,СуммаДокумента,СуммаВключаетНДС,НДСВключатьВСтоимость,НалогообложениеНДС,Комментарий,Запасы";

function isVerifiedOrderReadBack(
  value: unknown,
  order: SalesOrderDTO,
  externalId: string,
): value is CreatedOrderResponse {
  if (!isCreatedOrderResponse(value) || value.Posted !== false) return false;
  const row = value as CreatedOrderResponse;
  const paymentMethod = requirePaymentMethod(order);
  const fulfillmentMethod = order.fulfillmentMethod ?? "pickup";
  const expectedPaymentDate = requirePlannedPaymentDate(order);
  const paymentRow = Array.isArray(row.ПлатежныйКалендарь)
    ? row.ПлатежныйКалендарь.find((item) => item && typeof item === "object") as Record<string, unknown> | undefined
    : undefined;
  const carrierMatches = fulfillmentMethod === "pickup"
    ? !row.СлужбаДоставки_Key || row.СлужбаДоставки_Key === "00000000-0000-0000-0000-000000000000"
    : row.СлужбаДоставки_Key?.toLowerCase() === order.carrierReference?.externalId.toLowerCase();
  // Previously submitted documents do not carry the new VAT evidence.
  const verifyVat = order.vatIncluded !== undefined || order.vatAmount !== undefined;
  if (verifyVat && (row.СуммаВключаетНДС !== true || order.vatIncluded !== true
    || row.НалогообложениеНДС !== "ОблагаетсяНДС" || row.НДСВключатьВСтоимость !== true
    || row.Организация_Key?.toLowerCase() !== order.organizationReference.externalId.toLowerCase()
    || row.ПлатежныйКалендарь?.length !== 1 || readVatNumber(paymentRow?.СуммаНДСОплаты) !== order.vatAmount)) return false;
  if (
    row.Ref_Key.toLowerCase() !== externalId.toLowerCase() ||
    row.Контрагент_Key?.toLowerCase() !== order.partnerCompanyReference.externalId.toLowerCase() ||
    row.Договор_Key?.toLowerCase() !== order.contractReference.externalId.toLowerCase() ||
    row.ВидЦен_Key?.toLowerCase() !== order.priceTypeReference.externalId.toLowerCase() ||
    row.ВалютаДокумента_Key?.toLowerCase() !== order.currencyReference.externalId.toLowerCase() ||
    row.ТипДенежныхСредств !== (paymentMethod === "cash" ? "Наличные" : "Безналичные") ||
    row.ЗапланироватьОплату !== true ||
    normalizeOneCDate(typeof paymentRow?.ДатаОплаты === "string" ? paymentRow.ДатаОплаты : undefined) !== expectedPaymentDate ||
    !moneyEquals(Number(paymentRow?.СуммаОплаты), order.documentTotal) ||
    row.СпособДоставки !== (fulfillmentMethod === "delivery" ? "Курьер" : "Самовывоз") ||
    !carrierMatches ||
    normalizeOneCDate(row.ДатаОтгрузки) !== normalizeOneCDate(order.requestedDeliveryDate) ||
    !moneyEquals(Number(row.СуммаДокумента), order.documentTotal) ||
    !Array.isArray(row.Запасы) ||
    row.Запасы.length !== order.items.length
  ) {
    return false;
  }

  const unmatched = [...row.Запасы];
  return order.items.every((expected) => {
    const matchIndex = unmatched.findIndex((item) => {
      if (!item || typeof item !== "object") return false;
      const actual = item as Record<string, unknown>;
      if (verifyVat && (stringValue(actual.СтавкаНДС_Key).toLowerCase() !== expected.vatRateReference.externalId.toLowerCase()
        || readVatNumber(actual.СуммаНДС) !== expected.vatAmount
        || readVatNumber(actual.Сумма) !== expected.lineTotal
        || readVatNumber(actual.Всего) !== expected.lineTotal)) return false;
      return actual.Номенклатура === expected.productReference.externalId &&
        Number(actual.Количество) === expected.quantity &&
        moneyEquals(Number(actual.Цена), expected.price?.amount ?? Number.NaN);
    });
    if (matchIndex < 0) return false;
    unmatched.splice(matchIndex, 1);
    return true;
  });
}

async function fetchOneC(config: OneCProviderConfig, url: string | URL, message: string): Promise<Response> {
  try {
    recordLiveProviderCall();
    return await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Basic ${Buffer.from(`${config.username}:${config.password}`, "utf8").toString("base64")}`,
      },
      signal: AbortSignal.timeout(config.requestTimeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      throw new IntegrationTimeoutError(message);
    }
    throw new IntegrationProviderUnavailableError(message);
  }
}

function isOrderCollection(value: unknown): value is { value: CreatedOrderResponse[] } {
  return Boolean(value && typeof value === "object" && Array.isArray((value as { value?: unknown }).value));
}

function readVatNumber(value: unknown): number | null {
  if (typeof value !== "number" && !(typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function toExportResult(order: CreatedOrderResponse, expected: SalesOrderDTO): SalesOrderExportResultDTO {
  const paymentRow = Array.isArray(order.ПлатежныйКалендарь)
    ? order.ПлатежныйКалендарь.find((item) => item && typeof item === "object") as Record<string, unknown> | undefined
    : undefined;
  return {
    orderReference: { providerCode: "one-c", externalId: order.Ref_Key, externalType: CUSTOMER_ORDER_TYPE },
    orderNumber: order.Number,
    documentDate: new Date(order.Date).toISOString(),
    status: "unposted",
    exportedAt: new Date().toISOString(),
    requestedDeliveryDate: expected.requestedDeliveryDate,
    documentTotal: Number(order.СуммаДокумента),
    itemCount: expected.items.length,
    totalUnits: expected.items.reduce((total, item) => total + item.quantity, 0),
    readBack: {
      priceTypeRef: order.ВидЦен_Key ?? "",
      paymentMethod: requirePaymentMethod(expected),
      plannedPaymentDate: requirePlannedPaymentDate(expected),
      fulfillmentMethod: expected.fulfillmentMethod ?? "pickup",
      carrierRef: expected.fulfillmentMethod === "delivery" ? order.СлужбаДоставки_Key ?? null : null,
      paymentAmount: Number(paymentRow?.СуммаОплаты),
      paymentVatAmount: readVatNumber(paymentRow?.СуммаНДСОплаты),
    },
  };
}

function requirePlannedPaymentDate(order: SalesOrderDTO): string {
  const value = order.plannedPaymentDate?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new IntegrationValidationError("1C payment date is required.");
  }
  return value;
}

function requirePaymentMethod(order: SalesOrderDTO): "cashless" | "cash" {
  if (order.paymentMethod !== "cashless" && order.paymentMethod !== "cash") {
    throw new IntegrationValidationError("1C payment method is required.");
  }
  return order.paymentMethod;
}

function normalizeOneCDate(value: string | undefined): string | null {
  if (!value) return null;
  const calendarDate = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(value)?.[1];
  if (calendarDate) return calendarDate;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : null;
}

function moneyEquals(left: number, right: number): boolean {
  return Number.isFinite(left) && Number.isFinite(right)
    && new Decimal(left).minus(right).abs().lt("0.005");
}

function escapeODataLiteral(value: string): string {
  return value.replaceAll("'", "''");
}
