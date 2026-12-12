import type {
  ExternalReferenceDTO,
  IntegrationPageResultDTO,
  IntegrationSyncWindowDTO,
  SalesOrderDTO,
  GlobalOrderHistoryCounterpartyDTO,
  GlobalSalesOrderHistoryHeaderDTO,
  GlobalSalesOrderHistoryItemDTO,
  SalesOrderHistoryDTO,
  SalesOrderExportResultDTO,
} from "../dto";

export type SalesOrderStatusFetchRequestDTO = IntegrationSyncWindowDTO & {
  orderReferences?: ExternalReferenceDTO[];
  partnerCompanyReference?: ExternalReferenceDTO | null;
  historySyncContext?: {
    syncId: string;
    page: number;
  };
  historyReadMode?: "full" | "incremental_headers" | "integrity_headers";
  historyDateFrom?: string;
};

export type SalesOrderHistoryPageResult = IntegrationPageResultDTO<SalesOrderHistoryDTO> & {
  rawRowCount: number;
  mappedRowCount: number;
  rejectedRowCount: number;
  lineRowCount: number;
  lineWarningCount: number;
  lineReadFailedReferences: string[];
  duplicateRowCount: number;
  enrichmentWarningCount: number;
  requestCount?: number;
  requestDurationMs?: number;
};

export type GlobalOrderHistoryPageResult<T> = IntegrationPageResultDTO<T> & {
  rawRowCount: number;
  rejectedRowCount: number;
  excludedRowCount?: number;
  requestCount: number;
  requestDurationMs: number;
};

export type SalesOrderHistoryExistenceStatus = "exists" | "deletion_marked" | "absent" | "unknown";

export type SalesOrderHistoryExistenceResult = {
  results: Array<{
    reference: ExternalReferenceDTO;
    status: SalesOrderHistoryExistenceStatus;
    header: SalesOrderHistoryDTO | null;
  }>;
  requestCount: number;
  requestDurationMs: number;
};

export interface OrderProvider {
  resolveSalesOrderVat?(input: {
    productRefs: string[];
    priceTypeRefs: string[];
    contractRef: string;
    organizationRef: string;
  }): Promise<{
    vatIncluded: boolean;
    rates: ReadonlyMap<string, { rateRef: string; ratePercent: number }>;
  }>;
  exportSalesOrder(order: SalesOrderDTO): Promise<SalesOrderExportResultDTO>;
  findExportedSalesOrders(order: SalesOrderDTO): Promise<SalesOrderExportResultDTO[]>;
  fetchSalesOrders(
    input: SalesOrderStatusFetchRequestDTO,
  ): Promise<IntegrationPageResultDTO<SalesOrderDTO>>;
  fetchSalesOrderHistory(
    input: SalesOrderStatusFetchRequestDTO,
  ): Promise<SalesOrderHistoryPageResult>;
  fetchSalesOrderHistoryByReferences?(
    input: SalesOrderStatusFetchRequestDTO & { orderReferences: ExternalReferenceDTO[] },
  ): Promise<SalesOrderHistoryPageResult>;
  verifySalesOrderHistoryReferences?(
    input: SalesOrderStatusFetchRequestDTO & { orderReferences: ExternalReferenceDTO[] },
  ): Promise<SalesOrderHistoryExistenceResult>;
  fetchGlobalOrderHistoryCounterparties?(
    input: IntegrationSyncWindowDTO,
  ): Promise<GlobalOrderHistoryPageResult<GlobalOrderHistoryCounterpartyDTO>>;
  fetchGlobalSalesOrderHistoryHeaders?(
    input: IntegrationSyncWindowDTO,
  ): Promise<GlobalOrderHistoryPageResult<GlobalSalesOrderHistoryHeaderDTO>>;
  fetchGlobalSalesOrderHistoryItems?(
    input: IntegrationSyncWindowDTO,
  ): Promise<GlobalOrderHistoryPageResult<GlobalSalesOrderHistoryItemDTO>>;
}
