import { CampaignCountdown } from "../../commercial-campaigns/components/CampaignCountdown";
import { PartnerOfferFeedCard } from "../../commercial-campaigns/components/PartnerOfferFeedCard";
import type { ProductCommercialViewDto } from "../../pricing-inventory";
import type { ProductCardCapabilityModel } from "../../partner-cabinet/services";
import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";
import type { CatalogMerchandisingSection } from "../actions/list-merchandising-sections.action";
import { ProductCard } from "./ProductCard";

export type ShowcaseOptions = {
  capabilities: ProductCardCapabilityModel;
  commercialViews: Record<string, ProductCommercialViewDto>;
  companyId: string | null;
  userId: string | null;
  locale: PartnerLocale;
};

export function showcaseCards(
  { capabilities, commercialViews, companyId, userId, locale }: ShowcaseOptions,
  section: CatalogMerchandisingSection,
  offset = 0,
) {
  if (section.labelCode === "SPECIAL_OFFER") {
    return (section.offers ?? []).map((offer, index) => ({
      id: offer.offerId,
      content: <PartnerOfferFeedCard offer={offer} locale={locale} rankPosition={offset + index + 1} />,
    }));
  }
  return section.products.map((product) => {
    const countdown = section.offerRemainingSeconds?.[product.id];
    return {
      id: product.id,
      content: (
        <>
          {countdown !== undefined && <CampaignCountdown remainingSeconds={countdown} locale={locale} compact />}
          <ProductCard
            analyticsSurface={section.labelCode}
            capabilities={capabilities}
            commercialView={commercialViews[product.id]}
            companyId={companyId}
            contextBadge={
              section.labelCode === "REPLENISHMENT" ? getCatalogCopy(locale).replenishment : section.contextBadge
            }
            locale={locale}
            product={product}
            userId={userId}
          />
        </>
      ),
    };
  });
}
