import type {
  ExternalReferenceDTO,
  IntegrationMetadataDTO,
  MoneyAmountDTO,
} from "./common";

export type SalesOrderItemDTO = {
  productReference: ExternalReferenceDTO;
  sku: string;
  name: string;
  quantity: number;
  unitCode: string | null;
  price: MoneyAmountDTO | null;
  characteristicReference: ExternalReferenceDTO;
  unitReference: ExternalReferenceDTO;
  vatRateReference: ExternalReferenceDTO;
  /** Optional only for reading historical snapshots. New exports require both. */
  vatRatePercent?: number;
  vatAmount?: number;
  lineTotal: number;
};

export type SalesOrderDTO = {
  reference: ExternalReferenceDTO | null;
  partnerCompanyReference: ExternalReferenceDTO;
  contractReference: ExternalReferenceDTO;
  authorReference: ExternalReferenceDTO;
  organizationReference: ExternalReferenceDTO;
  priceTypeReference: ExternalReferenceDTO;
  currencyReference: ExternalReferenceDTO;
  orderStateReference: ExternalReferenceDTO;
  salesStructuralUnitReference: ExternalReferenceDTO;
  reservationStructuralUnitReference: ExternalReferenceDTO;
  portalOrderReference: string;
  status: string;
  currency: string | null;
  requestedDeliveryDate: string;
  paymentMethod?: "cashless" | "cash";
  plannedPaymentDate?: string;
  fulfillmentMethod?: "pickup" | "delivery";
  carrierReference?: ExternalReferenceDTO | null;
  documentTotal: number;
  vatIncluded?: boolean;
  vatAmount?: number;
  items: SalesOrderItemDTO[];
  comment: string | null;
  metadata: IntegrationMetadataDTO | null;
};

export type SalesOrderExportResultDTO = {
  orderReference: ExternalReferenceDTO;
  orderNumber: string;
  documentDate: string;
  status: string;
  exportedAt: string;
  requestedDeliveryDate: string;
  documentTotal: number;
  itemCount: number;
  totalUnits: number;
  readBack?: {
    priceTypeRef: string;
    paymentMethod: "cashless" | "cash";
    plannedPaymentDate: string;
    fulfillmentMethod: "pickup" | "delivery";
    carrierRef: string | null;
    paymentAmount: number;
    paymentVatAmount: number | null;
  };
};

export type SalesOrderHistoryStateCode =
  | "open"
  | "preorder"
  | "test"
  | "completed"
  | "unknown";

export type SalesOrderHistoryItemDTO = {
  lineNumber: number;
  productReference: ExternalReferenceDTO;
  characteristicReference: ExternalReferenceDTO | null;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type SalesOrderHistoryDTO = {
  reference: ExternalReferenceDTO;
  partnerCompanyReference: ExternalReferenceDTO;
  contractReference: ExternalReferenceDTO | null;
  currencyReference: ExternalReferenceDTO | null;
  currencyCode: string | null;
  number: string;
  documentDate: string;
  requestedDeliveryDate: string | null;
  posted: boolean;
  deletionMark: boolean;
  stateReference: ExternalReferenceDTO | null;
  stateRaw: string | null;
  stateCode: SalesOrderHistoryStateCode | null;
  documentTotal: number;
  sourceVersion: string | null;
  items: SalesOrderHistoryItemDTO[];
};

export type GlobalOrderHistoryCounterpartyDTO = {
  reference: ExternalReferenceDTO;
  deletionMark: boolean;
  counterpartyTypeCode: string | null;
  governmentBodyTypeCode: string | null;
};

export type GlobalSalesOrderHistoryHeaderDTO = SalesOrderHistoryDTO & {
  sourceCounterpartyTypeCode: string | null;
  sourceGovernmentBodyTypeCode: string | null;
  sourceOperationCode: string | null;
};

export type GlobalSalesOrderHistoryItemDTO = SalesOrderHistoryItemDTO & {
  orderReference: ExternalReferenceDTO;
};
