import type { PricingInventoryService } from "../../pricing-inventory/services/pricing-inventory.service";
import { projectOpportunityPrices } from "./opportunity-prices";
import { InvalidStateError } from "../../access-control/services";
import type { PartnerWorkspaceContextService } from "../../partner-cabinet/services";
import type { ProductReferenceService } from "../../catalog/services";
import type { ProductReferenceDto } from "../../catalog/types";
import type { CommercialCampaignRepository } from "../../commercial-campaigns/repositories";
import type { PartnerCampaign } from "../../commercial-campaigns/types";
import { campaignTimeState } from "../../commercial-campaigns/services/campaign-lifecycle";
import type { CommercialOpportunityRepository } from "../repositories";
import type { CommercialOpportunity, CommercialOpportunityFilter, CommercialOpportunityPage } from "../types";

export class CommercialOpportunityService {
  constructor(
    private readonly repository: CommercialOpportunityRepository,
    private readonly workspaceContext: PartnerWorkspaceContextService,
    private readonly productReferences?: ProductReferenceService,
    private readonly campaigns?: Pick<CommercialCampaignRepository, "listPartner">,
    private readonly pricing?: PricingInventoryService,
  ) {}

  async list(userId: string, input: { filter?: CommercialOpportunityFilter; page?: number; pageSize?: number } = {}): Promise<CommercialOpportunityPage & { page: number; totalPages: number }> {
    const context = await this.workspaceContext.getWorkspaceContext(userId);
    if (context.accessState !== "active" || !context.companyId) throw new InvalidStateError("Partner workspace access is not active.");
    const page = Math.max(1, Math.trunc(input.page ?? 1));
    const pageSize = Math.min(50, Math.max(1, Math.trunc(input.pageSize ?? 24)));
    const result = await this.repository.list({
      companyId: context.companyId,
      // An active campaign can match any projected purchase interest.
      filter: input.filter === "offers" ? "all" : input.filter ?? "all",
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    const productIds = opportunityProductReferenceIds(result.items);
    const [references, campaigns, views] = await Promise.all([
      this.productReferences && productIds.length
        ? this.productReferences.getProductReferencesByIds(userId, productIds)
        : [],
      this.campaigns && result.items.some(item => item.product && item.allowOffers)
        ? this.campaigns.listPartner({ companyId: context.companyId, filter: "active", limit: 12, offset: 0 })
          .then(page => page.items).catch(() => [])
        : [],
      this.pricing && productIds.length ? this.pricing.getProductCommercialViews(userId, productIds) : [],
    ]);
    const current = withRelevantOffers(result.items, campaigns)
      .filter(item => input.filter !== "offers" || item.offer);
    const enriched = enrichOpportunityProductReferences(current, references);
    const items = this.pricing ? await projectOpportunityPrices(enriched, views, this.pricing, userId) : enriched;
    const totalCount = input.filter === "offers" ? items.length : Math.max(items.length, result.totalCount - result.items.length + items.length);
    return { items, totalCount, page, totalPages: Math.max(1, Math.ceil(totalCount / pageSize)) };
  }

  async dismiss(userId: string, opportunityId: string): Promise<void> {
    const context = await this.workspaceContext.getWorkspaceContext(userId);
    if (context.accessState !== "active" || !context.companyId) throw new InvalidStateError("Partner workspace access is not active.");
    await this.repository.dismiss(opportunityId);
  }
}

/** Match only the authorized feed against already projected demand. Never infer
 * campaign eligibility or discounts from the merchandising label alone. */
export function withRelevantOffers(
  items: CommercialOpportunity[],
  campaigns: PartnerCampaign[],
  now = new Date(),
): CommercialOpportunity[] {
  const byProduct = new Map<string, NonNullable<CommercialOpportunity["offer"]>>();
  for (const campaign of campaigns) {
    if (campaignTimeState(campaign.startsAt, campaign.endsAt, now) !== "ACTIVE") continue;
    for (const { productId } of campaign.products) {
      if (!byProduct.has(productId)) byProduct.set(productId, {
        id: campaign.id, title: campaign.title, endsAt: campaign.endsAt,
      });
    }
  }
  const seen = new Set<string>();
  const visible: CommercialOpportunity[] = [];
  for (const item of items) {
    const product = item.product;
    if (seen.has(item.id) || (item.expiresAt && !(Date.parse(item.expiresAt) > now.getTime()))) continue;
    const offer = item.allowOffers && product ? byProduct.get(product.id) : undefined;
    if (!isCurrent(item, offer !== undefined)) continue;
    seen.add(item.id);
    const secondaryReasons = item.secondaryReasons.filter(reason =>
      reason === "repeat_purchase" || (reason === "back_in_stock" && (product?.availableQuantity ?? 0) > 0) ||
      (reason === "confirmed_arrival" && product?.expectedArrivalDate && (product.expectedArrivalQuantity ?? 0) > 0) ||
      (reason === "low_stock" && product?.availableQuantity && product.availableQuantity <= 5));
    const reasonMetadata = { ...item.reasonMetadata };
    if (item.type === "relevant_product_arrival_confirmed") {
      reasonMetadata.expectedDate = product?.expectedArrivalDate;
      reasonMetadata.expectedQuantity = product?.expectedArrivalQuantity;
    }
    if (item.type === "repeat_purchase_available" && typeof reasonMetadata.lastPurchasedAt === "string") {
      const age = now.getTime() - Date.parse(reasonMetadata.lastPurchasedAt);
      if (age >= 0) reasonMetadata.daysSinceLastPurchase = Math.floor(age / 86_400_000);
    }
    visible.push({ ...item, offer, secondaryReasons, reasonMetadata });
  }
  return visible;
}

function isCurrent(item: CommercialOpportunity, matchedOffer: boolean) {
  if (item.type === "purchase_template_ready") return Boolean(item.template);
  if (item.type === "previous_order_repeatable") return Boolean(item.sourceId);
  const p = item.product;
  if (!p?.slug) return false;
  switch (item.type) {
    case "relevant_merchandising_offer": return matchedOffer;
    case "relevant_product_arrival_confirmed": return (p.availableQuantity ?? 0) <= 0 && Boolean(p.expectedArrivalDate) && (p.expectedArrivalQuantity ?? 0) > 0;
    case "relevant_product_low_stock": return p.availableQuantity !== null && p.availableQuantity > 0 && p.availableQuantity <= 5;
    case "source_product_low_stock_with_available_analog": return (p.availableQuantity ?? 0) <= 5;
    case "relevant_product_price_decreased": return Boolean(p.retailPrice && !p.partnerPrice);
    default: return (p.availableQuantity ?? 0) > 0;
  }
}

export function enrichOpportunityProductReferences(
  items: CommercialOpportunity[],
  references: ProductReferenceDto[],
): CommercialOpportunity[] {
  const byProduct = new Map(references.map((reference) => [reference.productId, reference]));
  return items.map((item) => {
    const reference = item.product ? byProduct.get(item.product.id) : undefined;
    const sourceProductId = structuredSourceProductId(item);
    const sourceProduct = sourceProductId ? byProduct.get(sourceProductId) : undefined;
    return reference || sourceProduct ? {
      ...item,
      ...(item.product && reference ? { product: {
        ...item.product,
        reference,
        imageUrl: reference.thumbnail,
        thumbnailFit: reference.thumbnailFit,
      } } : {}),
      ...(sourceProduct ? { sourceProduct } : {}),
    } : item;
  });
}

export function opportunityProductReferenceIds(items: CommercialOpportunity[]): string[] {
  return [...new Set(items.flatMap((item) => {
    const sourceProductId = structuredSourceProductId(item);
    return [
      ...(item.product ? [item.product.id] : []),
      ...(sourceProductId ? [sourceProductId] : []),
    ];
  }))];
}

function structuredSourceProductId(item: CommercialOpportunity): string | null {
  const value = item.reasonMetadata.sourceProductId;
  return item.reasonCode === "related_to_regular_purchase" && typeof value === "string" && value.trim()
    ? value.trim()
    : null;
}
