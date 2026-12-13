import type { CatalogRepository, CatalogPartnerPageRecord } from "../../catalog/repositories/catalog.repository";
import type { PartnerOrderHistoryRepository } from "../../orders/repositories/order-history.repository";
import type { CatalogProductCardDto } from "../../catalog/services";
import { measurePerformanceStage } from "@/src/lib/performance/request-diagnostics";
import type { ProductReferenceService } from "../../catalog/services";
import type { ProductReferenceDto } from "../../catalog/types";
import { InvalidStateError } from "../../access-control/services";
import { evaluateFreshness, type FreshnessView } from "../../integration/freshness";
import type {
  PricingInventoryService,
  ProductCommercialViewDto,
} from "../../pricing-inventory";
import type { CommercialFreshnessReadModel } from "../repositories/commercial-freshness.repository";
import type {
  WorkspaceDashboardProductCandidate,
  WorkspaceDashboardProjection,
  WorkspaceDashboardRepository,
} from "../repositories/workspace-dashboard.repository";
import type { WorkspaceNavigationItem } from "./workspace-capability.service";
import type {
  NotificationRepository,
} from "../../notifications";
import type {
  PartnerWorkspaceContext,
  PartnerWorkspaceContextService,
} from "./workspace-context.service";
import type { CommercialOpportunity, CommercialOpportunityRepository } from "../../commercial-opportunities";
import { loadDisplayBatch, projectOpportunityPrices } from "../../commercial-opportunities/services/opportunity-prices";
import { enrichOpportunityProductReferences, opportunityProductReferenceIds, withRelevantOffers } from "../../commercial-opportunities/services";
import type { CommercialCampaignRepository } from "../../commercial-campaigns/repositories/commercial-campaign.repository";
import type { DocumentRepository } from "../../documents/repositories";
import type { PartnerDocumentListItem } from "../../documents/types";
import type { PartnerMomentumRepository } from "../../partner-momentum/repositories";
import type { PartnerMomentumSummary } from "../../partner-momentum/types";
import type { PartnerSupportRepository, SupportDashboardItem } from "../../partner-support";
import type { PartnerEstimateSalesOpportunity, PartnerSalesWorkspaceService } from "../../partner-sales-workspace";
import type { FinanceRepository } from "../../finance/repositories";
import type { FinanceControl, PaymentCalendarView } from "../../finance/types";
import { buildWorkspaceFinance } from "../../finance/services/finance-control.service";
import type { WarehouseArrivalRepository } from "../../warehouse-arrivals/repositories";
import { financeBusinessDate } from "../../finance/services/finance.service";
import { type EffectiveRollingPeriod } from "../../commerce-period";

export type WorkspaceQuickActionDto = {
  key: string;
  label: string;
  href: string;
};

export type WorkspaceAttentionItemDto = {
  id: string;
  kind: string;
  title: string;
  consequence: string;
  href: string;
  occurredAt: string;
  sourceFingerprint: string;
  dismissPolicy: "until_source_change" | "cooldown_7_days";
  severity: "info" | "warning";
  orderNumber: string | null;
  plannedDate: string | null;
  isTest: boolean;
  ctaLabel: string;
  consequenceSource?: "platform" | "source";
};

export type WorkspaceOrderDto = {
  id: string;
  number: string;
  date: string;
  statusCode: ReturnType<typeof orderStatus>;
  plannedDate: string | null;
  positionCount: number;
  formattedTotal: string | null;
  href: string;
  isTest: boolean;
};

export type WorkspaceShipmentDto = {
  id: string;
  orderNumber: string;
  plannedDate: string;
  statusCode: ReturnType<typeof orderStatus>;
  positionCount: number;
  totalUnits: number;
  pendingDateChange: boolean;
  href: string;
  isTest: boolean;
};

export type WorkspaceContinuationDto = {
  id: string;
  kind: "cart" | "estimate" | "purchasing_list";
  title: string;
  detail: string;
  updatedAt: string;
  href: string;
};

export type WorkspaceProductDto = {
  product: CatalogProductCardDto;
  commercialView?: ProductCommercialViewDto;
  purchaseCount?: number;
  lastPurchasedAt?: string;
  typicalQuantity?: number;
  sourceCodes?: Array<"TOP" | "NEW" | "HOT" | "ARRIVAL">;
  primaryDiscoverySignal?: DashboardDiscoverySignal;
};

export type DashboardDiscoverySignal = "HOT" | "NEW" | "TOP" | "ARRIVAL";

const batchSize = 12;

export type DashboardCursor =
  | { row: "repeat"; offset: number; period: EffectiveRollingPeriod }
  | { row: "discovery"; offset: number; signals: DashboardDiscoverySignal[] }
  | { row: "offers"; offset: number; within: number }
  | { row: "opportunities"; offset: number };

export type DashboardAnalyticsPeriod = 30 | 60 | 90 | 180;

export type FinanceGuidancePeriodDto = {
  days: DashboardAnalyticsPeriod | 120;
  state: "overdue" | "due_soon" | "healthy" | "unavailable";
  totals: Array<{ currency: string; outstanding: number | null; overdue: number | null }>;
  nextDueDate: string | null;
  fresh: boolean;
  calendar: {
    startDate: string;
    endDate: string;
    today: string;
    todayPosition: number;
    amountScaleMaximum: number;
    axisLabels: Array<{
      date: string;
      kind: "start" | "today" | "payment" | "end";
      positionPercent: number;
      track: 0 | 1;
      showOnMobile: boolean;
      align: "start" | "center" | "end";
    }>;
  };
  paymentGraph: Array<{
    id: string;
    eventDate: string;
    orderNumber: string;
    amount: number;
    currency: string;
    timing: "overdue" | "today" | "upcoming" | "paid";
    relativeHeight: number;
    positionPercent: number;
    stackIndex: number;
    stackCount: number;
  }>;
};

export type WorkspaceHomeDto = {
  viewer?: { companyId: string; userId: string };
  identity: {
    firstName: string;
    greeting: string;
  };
  company: {
    name: string;
    role: string;
    priceType: string | null;
  };
  capabilities: PartnerWorkspaceContext["capabilities"];
  attentionItems: WorkspaceAttentionItemDto[];
  orderSummary: {
    active: number;
    confirmed: number;
    attention: number;
    portalProcessing: number;
    recent: WorkspaceOrderDto[];
  };
  shipmentSummary: {
    overdue: number;
    today: number;
    nextThreeDays: number;
    later: number;
    items: WorkspaceShipmentDto[];
  };
  quickActions: WorkspaceQuickActionDto[];
  continuationItems: WorkspaceContinuationDto[];
  sourceCounts?: Partial<Record<DashboardCursor["row"], number>>;
  cursors?: Partial<Record<DashboardCursor["row"], DashboardCursor | null>>;
  reorderProducts: WorkspaceProductDto[];
  reorderProductTotalCount: number;
  discoveryProducts: WorkspaceProductDto[];
  specialOfferProducts: WorkspaceProductDto[];
  opportunities: CommercialOpportunity[];
  recentDocuments: PartnerDocumentListItem[];
  financeControl: FinanceControl | null;
  financeSummary: null | {
    totals: Array<{
      currency: string;
      receivable: number;
      advance: number;
    }>;
    contractCount: number;
    lastSuccessfulAt: string | null;
    stale: boolean;
  };
  financeGuidance: null | (FinanceGuidancePeriodDto & { periods: FinanceGuidancePeriodDto[] });
  salesAnalytics: null | {
    businessDate: string;
    periodStart: string;
    periodEnd: string;
    totalOrderCount: number;
    series: Array<{
      currency: string;
      total: number;
      orderCount: number;
      averageOrder: number;
      comparisons: SalesTrendComparisonDto[];
      points: Array<{
        month: string;
        amount: number;
        orderCount: number;
        xPercent: number;
        yPercent: number;
        showLabel: boolean;
        showLabelOnMobile: boolean;
        labelAlign: "start" | "center" | "end";
      }>;
    }>;
  };
  companySummary: null | {
    activeEmployees: number;
    pendingInvitations: number;
    suspendedEmployees: number;
    retailOnlyEmployees: number;
    expiringInvitations: number;
    portalStatus: string;
    commercialReady: boolean;
  };
  commercialConfigurationMissing: boolean;
  purchasingDynamics: PartnerMomentumSummary | null;
  commercialFreshness: Array<{
    domain: "rates" | "prices" | "stock" | "arrivals";
    label: string;
    freshness: FreshnessView;
  }>;
  supportTickets?: SupportDashboardItem[];
  estimateSalesOpportunities?: PartnerEstimateSalesOpportunity[];
};

export type SalesTrendPeriod = DashboardAnalyticsPeriod;

export type SalesTrendState =
  | "INCREASE"
  | "DECREASE"
  | "UNCHANGED"
  | "NEW_ACTIVITY"
  | "NO_ACTIVITY";

export type SalesTrendComparisonDto = {
  days: SalesTrendPeriod;
  currentStart: string;
  currentEnd: string;
  previousStart: string;
  previousEnd: string;
  currentAmount: number;
  previousAmount: number;
  currentOrderCount: number;
  previousOrderCount: number;
  currentAverageOrder: number;
  changePercent: number | null;
  state: SalesTrendState;
};

export type WorkspaceSelectionPeriods = { repeat: EffectiveRollingPeriod };

export interface WorkspaceHomeService {
  getWorkspaceHome(userId: string, loginGeneration?: string, periods?: WorkspaceSelectionPeriods): Promise<WorkspaceHomeDto>;
  dismissAttention(userId: string, itemId: string, sourceFingerprint: string): Promise<void>;
}

export class DefaultWorkspaceHomeService implements WorkspaceHomeService {
  constructor(
    private readonly workspaceContextService: PartnerWorkspaceContextService,
    private readonly commercialFreshnessReadModel: CommercialFreshnessReadModel,
    private readonly dashboardRepository: WorkspaceDashboardRepository,
    private readonly pricingInventoryService: PricingInventoryService,
    private readonly notificationRepository?: NotificationRepository,
    private readonly opportunityRepository?: CommercialOpportunityRepository,
    private readonly campaignRepository?: CommercialCampaignRepository,
    private readonly documentRepository?: DocumentRepository,
    private readonly productReferenceService?: ProductReferenceService,
    private readonly momentumRepository?: PartnerMomentumRepository,
    private readonly supportRepository?: PartnerSupportRepository,
    private readonly salesWorkspaceService?: PartnerSalesWorkspaceService,
    private readonly financeRepository?: FinanceRepository,
    _warehouseArrivalRepository?: WarehouseArrivalRepository,
    private readonly catalogPages?: Pick<CatalogRepository, "listPartnerPage">,
    private readonly purchasePages?: Pick<PartnerOrderHistoryRepository, "listPreviouslyPurchasedProducts">,
  ) {
    void _warehouseArrivalRepository;
  }

  async dismissAttention(
    userId: string,
    itemId: string,
    sourceFingerprint: string,
  ): Promise<void> {
    const context = await this.workspaceContextService.getWorkspaceContext(userId);
    if (!context.companyId || !this.dashboardRepository.dismissAttention) {
      throw new InvalidStateError("Dashboard attention cannot be dismissed.");
    }
    await this.dashboardRepository.dismissAttention(
      context.companyId,
      itemId,
      sourceFingerprint,
    );
  }

  private async activeContext(userId: string) {
    const context = await this.workspaceContextService.getWorkspaceContext(userId);
    if (
      (context.accessState !== "active"
        && context.accessState !== "missing_price_type")
      || !context.companyId
    ) {
      throw new InvalidStateError("Partner workspace access is not active.");
    }
    return { ...context, companyId: context.companyId };
  }

  private async hydrateProducts(
    userId: string,
    { repeat: reorderCandidates, discovery: discoveryCandidates, offers: specialOfferCandidates }: ProductPools,
    opportunityCandidates: CommercialOpportunity[],
  ) {
    const candidates = uniqueCandidates([
      ...reorderCandidates,
      ...discoveryCandidates.map((item) => item.candidate),
      ...specialOfferCandidates,
    ]);
    const opportunityProductIds = opportunityProductReferenceIds(opportunityCandidates);
    const referenceProductIds = [...new Set([
      ...candidates.map((candidate) => candidate.id),
      ...opportunityProductIds,
    ])];
    const [{ views: commercialViews, pricing }, references] = await timedDashboardRead(
      "reference_enrichment",
      () => Promise.all([
        loadDisplayBatch(this.pricingInventoryService, userId, candidates.map(({ id }) => id), opportunityProductIds),
        referenceProductIds.length && this.productReferenceService
          ? this.productReferenceService.getProductReferencesByIds(userId, referenceProductIds)
          : Promise.resolve([]),
      ]),
    );
    const commercialByProduct = new Map(
      commercialViews.map((view) => [view.productId, view]),
    );
    const referenceByProduct = new Map(references.map((reference) => [reference.productId, reference]));
    const opportunities = projectOpportunityPrices(
      enrichOpportunityProductReferences(opportunityCandidates, references),
      pricing,
    );
    console.info({
      event: "dashboard_opportunity_image_enrichment_completed",
      productReferences: opportunityProductIds.length,
      mappedImages: opportunities.filter((item) => item.product?.reference?.thumbnail).length,
      fallbackImages: opportunities.filter((item) => item.product && !item.product.reference?.thumbnail).length,
      templateOpportunities: opportunities.filter((item) => item.template && !item.product).length,
    });
    const reorderProducts = reorderCandidates.flatMap((candidate) => {
      const commercialView = commercialByProduct.get(candidate.id);
      return isCurrentlySellable(commercialView)
        ? [{
            product: toProduct(candidate, referenceByProduct.get(candidate.id)),
            commercialView,
            purchaseCount: candidate.purchaseCount,
            lastPurchasedAt: candidate.lastPurchasedAt,
            typicalQuantity: candidate.typicalQuantity,
          }]
        : [];
    });
    const discoveryProducts = discoveryCandidates.map(({ candidate, signal }) => ({
      product: toProduct(
        candidate,
        referenceByProduct.get(candidate.id),
        signal === "ARRIVAL" ? [] : [signal],
      ),
      commercialView: commercialByProduct.get(candidate.id),
      sourceCodes: candidate.sourceCodes,
      primaryDiscoverySignal: signal,
    }));
    const specialOfferProducts = specialOfferCandidates.flatMap((candidate) => {
      const commercialView = commercialByProduct.get(candidate.id);
      return isCurrentlySellable(commercialView)
        ? [{
            product: toProduct(candidate, referenceByProduct.get(candidate.id), ["SPECIAL_OFFER"]),
            commercialView,
            sourceCodes: candidate.sourceCodes,
          }]
        : [];
    });

    return { reorderProducts, discoveryProducts, specialOfferProducts, opportunities };
  }

  async getDashboardPage(userId: string, loginGeneration: string, cursor: DashboardCursor) {
    const context = await this.activeContext(userId);
    const { companyId, capabilities } = context;
    const viewer = { companyId, userId };
    const { offset } = cursor;
    const candidates: ProductPools = { repeat: [], discovery: [], offers: [] };
    let opportunities: CommercialOpportunity[] = [];
    let next: DashboardCursor | null = null;

    switch (cursor.row) {
      case "repeat": {
        if (!this.purchasePages?.listPreviouslyPurchasedProducts) throw new InvalidStateError("Unavailable history");
        const page = await this.purchasePages.listPreviouslyPurchasedProducts({
          companyId, period: cursor.period, categoryIds: [], search: null, offset, limit: batchSize,
        });
        candidates.repeat = sessionOrder(page.items.map(({ product, purchaseCount, lastPurchasedAt }) => ({
          ...catalogCandidate(product), purchaseCount, lastPurchasedAt,
        })), loginGeneration, "previous-purchases");
        if (page.items.length && offset + page.items.length < page.totalCount) {
          next = { ...cursor, offset: offset + page.items.length };
        }
        break;
      }
      case "discovery": {
        const pages = await Promise.all(cursor.signals.map(async (signal) => {
          if (!this.catalogPages?.listPartnerPage) throw new InvalidStateError("Unavailable catalog");
          const page = await this.catalogPages.listPartnerPage({
            companyId, availability: "all", attributeFilters: {}, sort: "default", period: 365,
            ...(signal === "ARRIVAL" ? { collection: "replenishment" as const } : { merchandisingLabel: signal }),
            limit: batchSize, offset,
          });
          return { signal, items: page.items.map(catalogCandidate), more: page.items.length > 0 && offset + page.items.length < page.totalCount };
        }));
        const pool = (signal: DashboardDiscoverySignal) => pages.find((page) => page.signal === signal)?.items ?? [];
        candidates.discovery = mixDashboardDiscoveryCandidates({
          hot: pool("HOT"), new: pool("NEW"), popular: pool("TOP"), arrival: pool("ARRIVAL"),
        });
        const signals = pages.filter((page) => page.more).map((page) => page.signal);
        if (signals.length) next = { ...cursor, offset: offset + batchSize, signals };
        break;
      }
      case "offers": {
        if (!this.campaignRepository) throw new InvalidStateError("Unavailable offers");
        const page = await this.campaignRepository.listPartner({ companyId, filter: "active", limit: batchSize, offset });
        const offers = offerBatch(page, loginGeneration, offset, cursor.within);
        candidates.offers = offers.candidates;
        next = offers.next;
        break;
      }
      case "opportunities": {
        if (!this.opportunityRepository || !this.campaignRepository) throw new InvalidStateError("Unavailable opportunities");
        const [page, offers] = await Promise.all([
          this.opportunityRepository.list({ companyId, filter: "all", limit: batchSize, offset }),
          this.campaignRepository.listPartner({ companyId, filter: "active", limit: batchSize, offset: 0 }),
        ]);
        opportunities = rankOpportunities(page.items, offers.items, loginGeneration);
        next = nextOpportunities(page, offset);
        break;
      }
    }
    return { viewer, capabilities, next, ...await this.hydrateProducts(userId, candidates, opportunities) };
  }

  async getWorkspaceHome(userId: string, loginGeneration = "legacy-session", periods: WorkspaceSelectionPeriods = { repeat: 365 }): Promise<WorkspaceHomeDto> {
    const context = await this.activeContext(userId);
    const companyId = context.companyId;

    const canViewFinance = context.capabilities.navigation.some((item) => item.key === "finance" && item.availability === "available");
    const canViewSales = context.capabilities.navigation.some((item) => item.key === "orders" && item.availability === "available");
    const dashboardRead = timedDashboardRead("dashboard_aggregate", () => this.dashboardRepository.getDashboard(companyId));
    // The aggregate is only a fallback when there is no selection snapshot.
    // Hydrate the rows as soon as their own inputs are ready.
    const rows = Promise.all([
      timedDashboardRead("product_selections", () => this.dashboardRepository.getProductSelections?.(userId, companyId, loginGeneration, {
        repeat: periods.repeat,
        popular: 365,
        new: 365,
        hot: 365,
      }) ?? Promise.resolve(null)),
      timedDashboardRead("special_offers", () => this.campaignRepository?.listPartner({ companyId, filter: "active", limit: batchSize, offset: 0 })
        ?? Promise.resolve({ items: [], totalCount: 0 })),
      timedDashboardRead("opportunities", () => this.opportunityRepository?.list({ companyId, filter: "all", limit: batchSize, offset: 0 })
        ?? Promise.resolve({ items: [], totalCount: 0 })),
    ]).then(async ([selections, campaignPage, opportunityPage]) => {
      const reorderCandidates = sessionOrder(
        selections?.previousProducts ?? (await dashboardRead).reorderProducts,
        loginGeneration,
        "previous-purchases",
      );
      const merchandisingCandidates = selections?.merchandisingProducts ?? (await dashboardRead).merchandisingProducts;
      const popularCandidates = selections?.popularProducts ?? [];
      const newCandidates = selections?.newProducts ?? [];
      const hotCandidates = selections?.hotProducts ?? [];
      const offers = offerBatch(campaignPage, loginGeneration, 0, 0);
      const specialOfferCandidates = offers.candidates;
      const arrivalCandidates = selections?.arrivalProducts
        ?? merchandisingCandidates.filter((candidate) => candidate.sourceCodes?.includes("ARRIVAL"));
      const discoveryCandidates = mixDashboardDiscoveryCandidates({
        arrival: arrivalCandidates,
        hot: hotCandidates,
        new: newCandidates,
        popular: popularCandidates,
      });
      const opportunityCandidates = rankOpportunities(opportunityPage.items, campaignPage.items, loginGeneration);
      const discoveryPools: [DashboardDiscoverySignal, number, number][] = [
        ["HOT", selections?.hotCandidateCount ?? 0, hotCandidates.length],
        ["NEW", selections?.newCandidateCount ?? 0, newCandidates.length],
        ["TOP", selections?.popularCandidateCount ?? 0, popularCandidates.length],
        ["ARRIVAL", selections?.arrivalCandidateCount ?? 0, arrivalCandidates.length],
      ];
      const remainingSignals = discoveryPools.flatMap(([signal, count, shown]) => count > shown ? [signal] : []);
      const activePools = discoveryPools.filter(([, count]) => count > 0);
      const { reorderProducts, discoveryProducts, specialOfferProducts, opportunities } = await this.hydrateProducts(
        userId, { repeat: reorderCandidates, discovery: discoveryCandidates, offers: specialOfferCandidates }, opportunityCandidates,
      );
      return {
        selections, offers, opportunityPage, remainingSignals, activePools, reorderCandidates,
        reorderProducts, discoveryProducts, specialOfferProducts, opportunities,
      };
    });
    const [freshness, dashboard, products, supportTickets, estimateSalesOpportunities, financeData] = await Promise.all([
      timedDashboardRead("commercial_freshness", () => this.commercialFreshnessReadModel.getFreshness()),
      dashboardRead,
      rows,
      timedDashboardRead("support_tickets", () => this.supportRepository?.dashboard(companyId) ?? Promise.resolve([])),
      timedDashboardRead("estimate_sales_opportunities", () => this.salesWorkspaceService?.listEstimateOpportunities(companyId, userId, {
        canView: context.capabilities.canViewEstimates,
        canSend: context.capabilities.canSendProposal,
        canConvert: context.capabilities.canConvertEstimates,
        canManageOrders: context.capabilities.productCard.canAddToOrder,
      }, 6) ?? Promise.resolve([])),
      timedDashboardRead("finance_guidance", () => canViewFinance && this.financeRepository
        ? this.financeRepository.getOverviewData(companyId).catch(() => {
          console.warn({ event: "dashboard_finance_unavailable" });
          return null;
        })
        : Promise.resolve(null)),
    ]);
    const now = Date.now();
    const finance = canViewFinance ? buildWorkspaceFinance(financeData, now) : null;
    const financeControl = finance?.control ?? null;
    const {
      selections, offers, opportunityPage, remainingSignals, activePools, reorderCandidates,
      reorderProducts, discoveryProducts, specialOfferProducts, opportunities,
    } = products;
    const featuredEstimate = estimateSalesOpportunities[0];
    const continuationItems = dashboard.continuationItems.filter((item) => {
      if (item.kind === "estimate") {
        return context.capabilities.canViewEstimates && context.capabilities.canCreateCommercialProposal
          && item.id !== featuredEstimate?.estimateId;
      }
      if (item.kind === "cart") {
        return context.capabilities.productCard.canAddToOrder && item.positionCount > 0
          && featuredEstimate?.type !== "resume_checkout";
      }
      return true;
    }).map(toContinuation);
    const freshnessByDomain = new Map(
      freshness.map((item) => [item.domain, item.updatedAt]),
    );
    const attentionItems = dashboard.attentionItems.map(toAttentionItem);
    logDashboardShortage("previous_purchases", reorderProducts.length, 5);
    logDashboardShortage("opportunities", opportunities.length, 5);
    logDashboardShortage("discovery", discoveryProducts.length, 6);
    logDashboardShortage("special_offers", specialOfferProducts.length, 5);

    return {
      viewer: { companyId, userId },
      identity: {
        firstName: firstName(context.userDisplayName),
        greeting: greeting(),
      },
      company: {
        name: context.companyName ?? "Компания",
        role: context.membershipRole ?? "Партнёр",
        priceType: context.capabilities.productCard.showPartnerPrice
          ? context.priceTypeName
          : null,
      },
      capabilities: context.capabilities,
      attentionItems: attentionItems.slice(0, 8),
      orderSummary: {
        ...dashboard.orderSummary,
        recent: dashboard.orderSummary.recent.map((order) => ({
          id: order.id,
          number: order.number,
          date: order.date,
          statusCode: orderStatus(order.posted, order.stateCode),
          plannedDate: order.plannedDate,
          positionCount: order.positionCount,
          formattedTotal: formatMoney(order.total, order.currency),
          href: order.href,
          isTest: order.isTest,
        })),
      },
      shipmentSummary: {
        ...dashboard.shipmentSummary,
        items: dashboard.shipmentSummary.items.map((shipment) => ({
          id: shipment.id,
          orderNumber: shipment.orderNumber,
          plannedDate: shipment.plannedDate,
          statusCode: orderStatus(shipment.posted, shipment.stateCode),
          positionCount: shipment.positionCount,
          totalUnits: shipment.totalUnits,
          pendingDateChange: shipment.pendingDateChange,
          href: `/cabinet/orders/${shipment.id}`,
          isTest: shipment.isTest,
        })),
      },
      quickActions: buildQuickActions(
        context.capabilities.navigation,
      ),
      continuationItems,
      reorderProducts,
      sourceCounts: {
        repeat: selections?.previousCandidateCount,
        offers: offers.total,
        opportunities: opportunityPage.totalCount - opportunityPage.items.length + opportunities.length,
        discovery: activePools.length === 1 ? activePools[0][1] : undefined,
      },
      cursors: {
        // Session snapshots sample the ranked pools. Resume at zero and merge by product ID,
        // otherwise a rotated sample would skip products near the start of the source.
        repeat: (selections?.previousCandidateCount ?? 0) > reorderCandidates.length
          ? { row: "repeat", period: periods.repeat, offset: 0 } : null,
        discovery: remainingSignals.length ? { row: "discovery", signals: remainingSignals, offset: 0 } : null,
        offers: offers.next,
        opportunities: nextOpportunities(opportunityPage, 0),
      },
      reorderProductTotalCount: selections?.previousCandidateCount ?? reorderProducts.length,
      discoveryProducts,
      specialOfferProducts,
      opportunities,
      recentDocuments: [],
      financeControl,
      financeSummary: finance && !finance.control.stale ? {
        totals: finance.control.currencies.flatMap(({ currency, debt, advance }) =>
          debt !== null && advance !== null && (debt > 0 || advance > 0)
            ? [{ currency, receivable: debt, advance }] : []),
        contractCount: finance.contractCount,
        lastSuccessfulAt: finance.control.synchronizedAt,
        stale: false,
      } : null,
      financeGuidance: finance?.calendar && financeData
        ? buildFinanceGuidance(financeData.obligations, finance.calendar, now)
        : null,
      salesAnalytics: canViewSales ? buildSalesAnalytics(dashboard.salesAnalytics) : null,
      companySummary: dashboard.companySummary,
      commercialConfigurationMissing: context.accessState === "missing_price_type",
      purchasingDynamics: null,
      commercialFreshness: [
        freshnessItem("prices", "Цены", freshnessByDomain.get("prices")),
        freshnessItem("stock", "Остатки", freshnessByDomain.get("stock")),
        freshnessItem("rates", "Коммерческие курсы", freshnessByDomain.get("rates")),
        freshnessItem(
          "arrivals",
          "Ожидаемые поступления",
          freshnessByDomain.get("arrivals"),
        ),
      ],
      supportTickets,
      estimateSalesOpportunities,
    };
  }
}

export function buildSalesAnalytics(
  analytics: WorkspaceDashboardProjection["salesAnalytics"],
): NonNullable<WorkspaceHomeDto["salesAnalytics"]> {
  return {
    businessDate: analytics.businessDate,
    periodStart: analytics.periodStart,
    periodEnd: analytics.periodEnd,
    totalOrderCount: analytics.series.reduce((total, series) => total + series.orderCount, 0),
    series: analytics.series.map((series) => {
      const maximum = Math.max(0, ...series.points.map((point) => point.amount));
      const lastIndex = Math.max(0, series.points.length - 1);
      return {
        currency: series.currency,
        total: series.total,
        orderCount: series.orderCount,
        averageOrder: series.averageOrder,
        comparisons: series.comparisons.map(buildSalesTrendComparison),
        points: series.points.map((point, index) => {
          const relativeHeight = point.amount > 0 && maximum > 0
            ? Math.max(12, Math.round((point.amount / maximum) * 100))
            : 0;
          return {
            ...point,
            xPercent: lastIndex === 0 ? 50 : 2.5 + (index / lastIndex) * 95,
            yPercent: 90 - relativeHeight * 0.7,
            showLabel: index === 0 || index === lastIndex || index % 3 === 0,
            showLabelOnMobile: index === 0 || index === Math.ceil(lastIndex / 2) || index === lastIndex,
            labelAlign: index === 0 ? "start" : index === lastIndex ? "end" : "center",
          };
        }),
      };
    }),
  };
}

export function buildSalesTrendComparison(
  comparison: WorkspaceDashboardProjection["salesAnalytics"]["series"][number]["comparisons"][number],
): SalesTrendComparisonDto {
  const { currentAmount, previousAmount, currentOrderCount } = comparison;
  let state: SalesTrendState;
  let changePercent: number | null;

  if (previousAmount === 0) {
    state = currentAmount > 0 ? "NEW_ACTIVITY" : "NO_ACTIVITY";
    changePercent = null;
  } else {
    changePercent = Math.round((((currentAmount - previousAmount) / previousAmount) * 100) * 10) / 10;
    state = currentAmount > previousAmount
      ? "INCREASE"
      : currentAmount < previousAmount
        ? "DECREASE"
        : "UNCHANGED";
  }

  return {
    ...comparison,
    currentAverageOrder: currentOrderCount > 0 ? currentAmount / currentOrderCount : 0,
    changePercent,
    state,
  };
}

export function buildFinanceGuidance(
  obligations: Awaited<ReturnType<FinanceRepository["getOverviewData"]>>["obligations"],
  calendar: PaymentCalendarView,
  now = Date.now(),
): NonNullable<WorkspaceHomeDto["financeGuidance"]> {
  // Periods change only the chart window. All totals come from the same Finance snapshot.
  const today = financeBusinessDate(new Date(now));
  const fresh = calendar.freshness === "FINANCE_DATA_FRESH" && calendar.unavailableCount === 0;
  const totals = calendar.summaries.map(({ currency, outstanding, overdue }) => ({
    currency,
    outstanding: outstanding === null ? null : Number(outstanding),
    overdue: overdue === null ? null : Number(overdue),
  }));
  const nextDueDate = calendar.current[0]?.dueDate ?? null;
  const state: FinanceGuidancePeriodDto["state"] = !fresh ? "unavailable"
    : totals.some((row) => row.overdue !== null && row.overdue > 0) ? "overdue"
      : nextDueDate && nextDueDate <= addDays(today, 7) ? "due_soon" : "healthy";
  const summary = { totals, nextDueDate, fresh, state };
  const period = (days: DashboardAnalyticsPeriod | 120) =>
    buildFinanceGuidancePeriod(obligations, calendar.current, today, summary, days);
  return { ...period(120), periods: ([30, 60, 90, 180] as const).map(period) };
}

function buildFinanceGuidancePeriod(
  obligations: Awaited<ReturnType<FinanceRepository["getOverviewData"]>>["obligations"],
  current: PaymentCalendarView["current"],
  today: string,
  summary: Pick<FinanceGuidancePeriodDto, "totals" | "nextDueDate" | "fresh" | "state">,
  days: DashboardAnalyticsPeriod | 120,
): FinanceGuidancePeriodDto {
  const calendarWindow = getPaymentCalendarWindow(obligations, today, days);
  const recentlyPaid = obligations.filter((row) => {
    const settledDate = row.settlementLastPaymentAt?.slice(0, 10);
    return row.reconciliationStatus === "READY"
      && row.paymentStatus === "SETTLED"
      && Number(row.paidAmount) > 0
      && Boolean(settledDate && settledDate >= calendarWindow.rangeStart && settledDate <= calendarWindow.rangeEnd);
  });
  const currentGraphCandidates = current
    .filter((row) => Number(row.remainingAmount) > 0 && row.dueDate >= calendarWindow.rangeStart && row.dueDate <= calendarWindow.rangeEnd)
    .sort((left, right) => {
      const timingRank = (dueDate: string) => dueDate < today ? 0 : dueDate === today ? 1 : 2;
      return timingRank(left.dueDate) - timingRank(right.dueDate)
        || left.dueDate.localeCompare(right.dueDate)
        || left.id.localeCompare(right.id);
    })
    .slice(0, 24);
  const paidGraphCandidates = recentlyPaid
    .sort((left, right) => (right.settlementLastPaymentAt ?? "").localeCompare(left.settlementLastPaymentAt ?? ""))
    .slice(0, Math.max(0, 24 - currentGraphCandidates.length));
  const graphCandidates = [
    ...currentGraphCandidates.map((row) => ({ row, eventDate: row.dueDate, timing: row.dueDate < today ? "overdue" as const : row.dueDate === today ? "today" as const : "upcoming" as const, amount: Number(row.remainingAmount) })),
    ...paidGraphCandidates.map((row) => ({ row, eventDate: row.settlementLastPaymentAt!.slice(0, 10), timing: "paid" as const, amount: Number(row.paidAmount) })),
  ];
  const stackCounts = new Map<string, number>();
  for (const item of graphCandidates) {
    stackCounts.set(item.eventDate, (stackCounts.get(item.eventDate) ?? 0) + 1);
  }
  const stackIndexes = new Map<string, number>();
  const amountScaleMaximum = Math.max(0, ...graphCandidates.map((item) => item.amount));
  const axisLabels = buildPaymentCalendarAxisLabels(
    graphCandidates.map((item) => ({ date: item.eventDate, amount: item.amount })),
    calendarWindow.rangeStart,
    calendarWindow.rangeEnd,
    today,
  );
  return {
    days,
    ...summary,
    calendar: {
      startDate: calendarWindow.rangeStart,
      endDate: calendarWindow.rangeEnd,
      today,
      todayPosition: timelinePosition(today, calendarWindow.rangeStart, calendarWindow.rangeEnd),
      amountScaleMaximum,
      axisLabels,
    },
    paymentGraph: graphCandidates.map((item) => {
      const stackIndex = stackIndexes.get(item.eventDate) ?? 0;
      stackIndexes.set(item.eventDate, stackIndex + 1);
      return {
        id: item.row.id,
        eventDate: item.eventDate,
        orderNumber: item.row.orderNumber,
        amount: item.amount,
        currency: item.row.currency,
        timing: item.timing,
        relativeHeight: Math.max(22, Math.min(100, Math.round((item.amount / (amountScaleMaximum || 1)) * 100))),
        positionPercent: Math.max(2.5, Math.min(97.5, timelinePosition(item.eventDate, calendarWindow.rangeStart, calendarWindow.rangeEnd))),
        stackIndex,
        stackCount: stackCounts.get(item.eventDate) ?? 1,
      };
    }),
  };
}

export function getPaymentCalendarWindow(
  payments: Awaited<ReturnType<FinanceRepository["getOverviewData"]>>["obligations"],
  today: string,
  days = 120,
): {
  rangeStart: string;
  rangeEnd: string;
  today: string;
  latestRelevantPaymentDate: string | null;
} {
  const relevantDates = payments.flatMap((payment) => {
    if (payment.reconciliationStatus !== "READY") return [];
    if (payment.paymentStatus === "SETTLED") {
      const paidDate = payment.settlementLastPaymentAt?.slice(0, 10);
      return Number(payment.paidAmount) > 0 && paidDate ? [paidDate] : [];
    }
    return Number(payment.remainingAmount) > 0 ? [payment.dueDate] : [];
  }).filter(isIsoDate);
  const latestRelevantPaymentDate = relevantDates.sort().at(-1) ?? null;
  const rangeEnd = latestRelevantPaymentDate && latestRelevantPaymentDate > today
    ? latestRelevantPaymentDate
    : today;
  const nominalRangeStart = addDays(rangeEnd, -days);

  return {
    rangeStart: nominalRangeStart > today ? today : nominalRangeStart,
    rangeEnd,
    today,
    latestRelevantPaymentDate,
  };
}

function buildPaymentCalendarAxisLabels(
  payments: Array<{ date: string; amount: number }>,
  rangeStart: string,
  rangeEnd: string,
  today: string,
): NonNullable<WorkspaceHomeDto["financeGuidance"]>["calendar"]["axisLabels"] {
  const labels: Array<Omit<NonNullable<WorkspaceHomeDto["financeGuidance"]>["calendar"]["axisLabels"][number], "track">> = [];
  const addAnchor = (date: string, kind: "start" | "today" | "end", align: "start" | "center" | "end") => {
    const existing = labels.find((label) => label.date === date);
    if (existing) {
      if (kind === "today") {
        existing.kind = "today";
        existing.align = align;
      }
      return;
    }
    labels.push({
      date,
      kind,
      positionPercent: timelinePosition(date, rangeStart, rangeEnd),
      showOnMobile: true,
      align,
    });
  };

  addAnchor(rangeStart, "start", "start");
  addAnchor(rangeEnd, "end", "end");
  addAnchor(today, "today", today === rangeStart ? "start" : today === rangeEnd ? "end" : "center");

  const amountByDate = new Map<string, number>();
  for (const payment of payments) {
    amountByDate.set(payment.date, Math.max(amountByDate.get(payment.date) ?? 0, payment.amount));
  }
  const internalDates = [...amountByDate.keys()]
    .filter((date) => date !== rangeStart && date !== rangeEnd && date !== today)
    .sort();
  const significantDates = [...internalDates].sort((left, right) =>
    (amountByDate.get(right) ?? 0) - (amountByDate.get(left) ?? 0)
      || left.localeCompare(right));
  for (const date of [...new Set([...significantDates, internalDates[0], internalDates.at(-1)])]) {
    if (!date || labels.filter((label) => label.kind === "payment").length >= 2) break;
    const positionPercent = timelinePosition(date, rangeStart, rangeEnd);
    if (labels.some((label) => Math.abs(label.positionPercent - positionPercent) < 15)) continue;
    labels.push({
      date,
      kind: "payment",
      positionPercent,
      showOnMobile: false,
      align: "center",
    });
  }

  const lastPositionByTrack = [-Infinity, -Infinity];
  return labels
    .sort((left, right) => left.positionPercent - right.positionPercent)
    .map((label) => {
      const trackZeroGap = label.positionPercent - lastPositionByTrack[0];
      const trackOneGap = label.positionPercent - lastPositionByTrack[1];
      const track = (trackZeroGap >= 18 ? 0 : trackOneGap >= 18 ? 1 : trackZeroGap >= trackOneGap ? 0 : 1) as 0 | 1;
      lastPositionByTrack[track] = label.positionPercent;
      return { ...label, track };
    });
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));
}

function timelinePosition(value: string, start: string, end: string): number {
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  const valueMs = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(valueMs) || endMs <= startMs) return 0;
  return Math.max(0, Math.min(100, ((valueMs - startMs) / (endMs - startMs)) * 100));
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function logDashboardShortage(section: string, eligibleCount: number, targetCount: number): void {
  if (eligibleCount >= targetCount) return;
  console.info({
    event: "dashboard_product_selection_shortage",
    section,
    eligibleCount,
    targetCount,
    reason: eligibleCount === 0 ? "no_eligible_candidates" : "insufficient_eligible_candidates",
  });
}

async function timedDashboardRead<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  return measurePerformanceStage("dashboard", stage, operation);
}

function freshnessItem(
  domain: "rates" | "prices" | "stock" | "arrivals",
  label: string,
  updatedAt: string | null | undefined,
) {
  return {
    domain,
    label,
    freshness: evaluateFreshness(
      updatedAt,
      domain === "stock" || domain === "arrivals" ? "stock" : "price",
      label,
    ),
  };
}

function toAttentionItem(
  item: Awaited<
    ReturnType<WorkspaceDashboardRepository["getDashboard"]>
  >["attentionItems"][number],
): WorkspaceAttentionItemDto {
  const metadata = attentionMetadata(item);
  if (
    item.kind === "notification_cart_product_price_changed"
    || item.kind === "notification_cart_product_availability_changed"
  ) {
    return {
      ...metadata,
      title: item.title ?? "Корзина требует проверки",
      consequence: item.description ?? "Проверьте актуальные цены и наличие перед отправкой заказа.",
    };
  }
  if (item.kind === "notification_warehouse_arrival_completed") {
    return {
      ...metadata,
      title: item.title ?? "Новое пополнение склада",
      consequence: item.description ?? "Товары поступили на склад и доступны для отгрузки.",
    };
  }
  switch (item.kind) {
    case "test_return_overdue": {
      const days = daysSince(item.plannedDate);
      return {
        ...metadata,
        title: "Тестовый период завершён",
        consequence: `Тестовый период завершён ${days} дн. назад. Просим вернуть оборудование в товарном виде на склад Novotech.`,
      };
    }
    case "test_return_today":
      return {
        ...metadata,
        title: "Тестовый период завершается сегодня",
        consequence: "Просим подготовить оборудование к возврату.",
      };
    case "portal_order_failure":
      return {
        ...metadata,
        title: item.objectNumber
          ? `Заказ ${item.objectNumber} требует проверки`
          : "Отправка заказа требует проверки",
        consequence: "Корзина сохранена. Откройте заказ и проверьте статус.",
      };
    case "shipment_overdue":
      return {
        ...metadata,
        title: `Отгрузка заказа ${item.objectNumber ?? ""} просрочена`.trim(),
        consequence: "Проверьте текущую дату и при необходимости запросите перенос.",
      };
    case "shipment_today":
      return {
        ...metadata,
        title: `Отгрузка заказа ${item.objectNumber ?? ""} запланирована сегодня`.trim(),
        consequence: "Откройте заказ, чтобы проверить позиции и текущий статус.",
      };
    case "date_change_rejected":
      return {
        ...metadata,
        title: `Перенос даты по заказу ${item.objectNumber ?? ""} отклонён`.trim(),
        consequence: item.comment || "Откройте заказ для просмотра решения.",
        consequenceSource: item.comment ? "source" : "platform",
      };
    case "date_change_pending":
      return {
        ...metadata,
        title: `Запрос переноса по заказу ${item.objectNumber ?? ""} рассматривается`.trim(),
        consequence: "Novotech проверяет возможность изменения даты отгрузки.",
      };
    default:
      return {
        ...metadata,
        title: "Заказ требует внимания",
        consequence: "Откройте заказ и проверьте актуальное состояние.",
      };
  }
}

function attentionMetadata(
  item: Awaited<ReturnType<WorkspaceDashboardRepository["getDashboard"]>>["attentionItems"][number],
) {
  return {
    id: item.id,
    kind: item.kind,
    href: item.href,
    occurredAt: item.occurredAt,
    sourceFingerprint: item.sourceFingerprint,
    dismissPolicy: item.dismissPolicy,
    severity: item.severity,
    orderNumber: item.objectNumber,
    plannedDate: item.plannedDate,
    isTest: item.kind === "test_return_overdue" || item.kind === "test_return_today",
    ctaLabel: item.ctaLabel,
  };
}

function daysSince(value: string | null): number {
  if (!value) return 0;
  const date = Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.floor((today - date) / 86_400_000));
}

function toContinuation(
  item: Awaited<
    ReturnType<WorkspaceDashboardRepository["getDashboard"]>
  >["continuationItems"][number],
): WorkspaceContinuationDto {
  if (item.kind === "cart") {
    return {
      id: item.id,
      kind: item.kind,
      title: "Активная корзина",
      detail: `${item.positionCount} поз. · ${item.totalUnits} шт.`,
      updatedAt: item.updatedAt,
      href: "/cabinet/cart",
    };
  }
  if (item.kind === "estimate") {
    return {
      id: item.id,
      kind: item.kind,
      title: item.name || "",
      detail: `${item.positionCount} позиций`,
      updatedAt: item.updatedAt,
      href: `/cabinet/estimates/${item.id}`,
    };
  }
  return {
    id: item.id,
    kind: item.kind,
    title: item.name || "Комплект",
    detail: `${item.positionCount} поз. · ${item.totalUnits} шт.`,
    updatedAt: item.updatedAt,
    href: `/cabinet/purchasing-lists/${item.id}`,
  };
}

export function buildQuickActions(
  navigation: WorkspaceNavigationItem[],
): WorkspaceQuickActionDto[] {
  const hrefs = new Map(
    navigation.flatMap((item) =>
      item.availability === "available" && item.href
        ? [[item.key, item.href] as const]
        : [],
    ),
  );
  const candidates: Array<readonly [string, string, string | undefined]> = [
    ["cart", "Открыть корзину", hrefs.get("cart")],
    ["quick_product_selection", "Быстрый подбор товаров", hrefs.get("catalog") && hrefs.get("cart") ? "/cabinet/quick-order" : undefined],
    ["repeat_order", "Повторить заказ", hrefs.get("orders")],
    ["estimate", "Создать смету", hrefs.get("proposals") ? `${hrefs.get("proposals")}/new` : undefined],
    ["register_warranty", "Создать сервисную заявку", hrefs.get("warranty") ? `${hrefs.get("warranty")}/new` : undefined],
    ["it_support", "Обратиться в IT-поддержку", hrefs.get("support") ? `${hrefs.get("support")}/new` : undefined],
    ["documents", "Найти документ", hrefs.get("documents")],
  ];

  return candidates.flatMap(([key, label, href]) =>
    href ? [{ key, label, href }] : [],
  ).slice(0, 8);
}

function toProduct(
  candidate: WorkspaceDashboardProductCandidate,
  reference?: ProductReferenceDto,
  merchandisingLabels: CatalogProductCardDto["merchandisingLabels"] = candidate.labelCodes,
): CatalogProductCardDto {
  return {
    id: candidate.id,
    sku: reference?.sku ?? candidate.sku,
    name: reference?.name ?? candidate.name,
    slug: reference?.slug ?? candidate.slug,
    shortDescription: null,
    imageUrl: reference?.thumbnail ?? candidate.imageUrl,
    brand: null,
    category: candidate.categoryId
      ? {
          id: candidate.categoryId,
          parentId: null,
          name: candidate.categoryName ?? "Каталог",
          slug: "",
          description: null,
        }
      : null,
    keyCharacteristics: [],
    datasheet: null,
    merchandisingLabels,
  };
}

type ProductPools = {
  repeat: WorkspaceDashboardProductCandidate[];
  discovery: ReturnType<typeof mixDashboardDiscoveryCandidates>;
  offers: WorkspaceDashboardProductCandidate[];
};
type CampaignPage = Awaited<ReturnType<CommercialCampaignRepository["listPartner"]>>;

function catalogCandidate(product: CatalogPartnerPageRecord): WorkspaceDashboardProductCandidate {
  const { id, name, sku, slug, imageUrl, category } = product;
  return { id, name, sku, slug, imageUrl, labelCodes: [], categoryId: category?.id ?? null, categoryName: category?.name ?? null };
}

function offerBatch(page: CampaignPage, login: string, offset: number, within: number) {
  const products = sessionOrder(campaignProductCandidates(page.items), login, "special-offers");
  // One campaign may contain more products than a single enrichment batch.
  const candidates = products.slice(within, within + batchSize);
  const after = offset + page.items.length;
  let next: DashboardCursor | null = null;
  if (within + candidates.length < products.length) {
    next = { row: "offers", offset, within: within + candidates.length };
  } else if (page.items.length && after < page.totalCount) {
    next = { row: "offers", offset: after, within: 0 };
  }
  return { candidates, next, total: after >= page.totalCount ? products.length : undefined };
}

function rankOpportunities(items: CommercialOpportunity[], campaigns: CampaignPage["items"], login: string) {
  const ranked = sessionOrder(withRelevantOffers(items, campaigns).filter((item) => item.product), login, "opportunities")
    .sort((left, right) => opportunityGroup(left) - opportunityGroup(right) || left.priority - right.priority);
  const seen = new Set<string>();
  return ranked.filter(({ product }) => {
    if (!product || seen.has(product.id)) return false;
    seen.add(product.id);
    return true;
  });
}

function nextOpportunities(page: { items: CommercialOpportunity[]; totalCount: number }, offset: number): DashboardCursor | null {
  const after = offset + page.items.length;
  return page.items.length && after < page.totalCount ? { row: "opportunities", offset: after } : null;
}

function campaignProductCandidates(
  campaigns: Awaited<ReturnType<CommercialCampaignRepository["listPartner"]>>["items"],
): WorkspaceDashboardProductCandidate[] {
  const candidates = campaigns.flatMap((campaign) => campaign.products.map((product) => ({
    id: product.productId,
    sku: product.sku,
    name: product.name,
    slug: product.slug,
    imageUrl: product.imageUrl,
    categoryId: null,
    categoryName: null,
    labelCodes: [],
  })));
  return uniqueCandidates(candidates);
}

export function mixDashboardDiscoveryCandidates(
  sources: {
    hot: WorkspaceDashboardProductCandidate[];
    new: WorkspaceDashboardProductCandidate[];
    popular: WorkspaceDashboardProductCandidate[];
    arrival: WorkspaceDashboardProductCandidate[];
  },
): Array<{ candidate: WorkspaceDashboardProductCandidate; signal: DashboardDiscoverySignal }> {
  const pools: Array<{
    signal: DashboardDiscoverySignal;
    candidates: WorkspaceDashboardProductCandidate[];
  }> = [
    { signal: "HOT", candidates: sources.hot },
    { signal: "NEW", candidates: sources.new },
    { signal: "TOP", candidates: sources.popular },
    { signal: "ARRIVAL", candidates: sources.arrival },
  ];
  const selected: Array<{ candidate: WorkspaceDashboardProductCandidate; signal: DashboardDiscoverySignal }> = [];
  const selectedIds = new Set<string>();
  const cursorBySignal = new Map<DashboardDiscoverySignal, number>();

  const takeNext = (pool: (typeof pools)[number]): boolean => {
    let cursor = cursorBySignal.get(pool.signal) ?? 0;
    while (cursor < pool.candidates.length) {
      const candidate = pool.candidates[cursor++];
      cursorBySignal.set(pool.signal, cursor);
      if (selectedIds.has(candidate.id)) continue;
      selectedIds.add(candidate.id);
      selected.push({ candidate, signal: pool.signal });
      return true;
    }
    return false;
  };

  let added: boolean;
  do {
    added = false;
    for (const pool of pools) added = takeNext(pool) || added;
  } while (added);
  return selected;
}

function uniqueCandidates(
  candidates: WorkspaceDashboardProductCandidate[],
): WorkspaceDashboardProductCandidate[] {
  return [...new Map(candidates.map((item) => [item.id, item])).values()];
}

function sessionOrder<T extends { id: string }>(
  items: readonly T[],
  loginGeneration: string,
  scope: string,
): T[] {
  if (items.length < 2) return [...items];
  return [...items].sort((left, right) => {
    const leftRank = createHash("sha256")
      .update(`${scope}:${loginGeneration}:${left.id}`)
      .digest("hex");
    const rightRank = createHash("sha256")
      .update(`${scope}:${loginGeneration}:${right.id}`)
      .digest("hex");
    return leftRank.localeCompare(rightRank) || left.id.localeCompare(right.id);
  });
}

function opportunityGroup(item: CommercialOpportunity): number {
  if (item.type === "watched_product_back_in_stock" || item.type === "relevant_product_arrival_confirmed") return 0;
  return item.offer ? 1 : 2;
}

function isCurrentlySellable(
  view: ProductCommercialViewDto | undefined,
): boolean {
  const hasPermittedPrice = Boolean(view?.partnerPrice || view?.retailPrice);
  const hasSupply = Boolean(
    view?.stock
    && (
      (view.stock.exactAvailableQuantity ?? 0) > 0
      || view.stock.expectedArrival
    ),
  );
  return hasPermittedPrice && hasSupply;
}

function orderStatus(posted: boolean, stateCode: string | null) {
  if (!posted) return "processing" as const;
  switch (stateCode) {
    case "completed":
    case "preorder":
    case "test":
    case "open":
      return stateCode;
    default:
      return "unknown" as const;
  }
}

function formatMoney(amount: number | null, currency: string | null): string | null {
  if (amount === null || !currency) return null;
  try {
    return new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency,
      currencyDisplay: "code",
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] || "партнёр";
}

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat("ru-RU", {
      hour: "2-digit",
      hour12: false,
      timeZone: "Europe/Chisinau",
    }).format(new Date()),
  );
  if (hour < 12) return "Доброе утро";
  if (hour < 18) return "Добрый день";
  return "Добрый вечер";
}
import { createHash } from "node:crypto";
