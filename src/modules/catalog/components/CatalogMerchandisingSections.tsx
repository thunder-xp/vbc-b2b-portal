import { OfferFeedEvidence } from "../../commercial-campaigns/components/OfferFeedEvidence";
import { DashboardProductCarousel } from "../../partner-cabinet/components/DashboardProductCarousel";
import {
  BehaviorTrackedCatalogLink,
  BehaviorViewEvent,
} from "../../behavior-analytics/components/BehaviorViewEvent";
import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";
import {
  resolveRollingPeriod,
  RollingPeriodSelector,
  type RollingPeriod,
  type RollingPeriodState,
} from "../../commerce-period";
import type { CatalogMerchandisingSection } from "../actions/list-merchandising-sections.action";
import { getShowcasePageAction, type ShowcaseCursor } from "../actions/showcase-page.action";
import { showcaseCards, type ShowcaseOptions } from "./ShowcaseCards";

export function CatalogMerchandisingSections({
  locale = "ru",
  periods = { popular: null, new: null, hot: null },
  sections,
  ...options
}: Omit<ShowcaseOptions, "locale"> & {
  locale?: PartnerLocale;
  periods?: { popular: RollingPeriodState; new: RollingPeriodState; hot: RollingPeriodState };
  sections: CatalogMerchandisingSection[];
}) {
  const copy = getCatalogCopy(locale);
  const titles = {
    TOP: copy.popular,
    NEW: copy.newItems,
    HOT: copy.hotPrice,
    SPECIAL_OFFER: copy.specialOffers,
    REPLENISHMENT: copy.latestArrival,
  };
  if (!sections.length) return null;
  return (
    <div className="min-w-0 space-y-7" data-testid="catalog-merchandising-sections">
      {sections.map((section) => {
        const label = section.labelCode;
        const title = titles[label];
        const key = label === "TOP" ? "popular" : label === "NEW" ? "new" : label === "HOT" ? "hot" : null;
        const period = resolveRollingPeriod(key ? periods[key] : null);
        const items = showcaseCards({ ...options, locale }, section);
        if (!items.length && (!key || !periods[key])) return null;
        const next: ShowcaseCursor | null =
          options.companyId && section.totalCount > items.length
            ? { company: options.companyId, label, period, page: label === "SPECIAL_OFFER" ? 2 : 1 }
            : null;
        const row = (
          <DashboardProductCarousel
            items={items}
            next={next}
            locale={locale}
            sourceCount={section.totalCount}
            loadPageAction={getShowcasePageAction}
            heading={
              <>
                <h2 className="text-lg font-semibold text-zinc-950" id={`section-${label}`}>
                  {title}
                </h2>
                {key && (
                  <RollingPeriodSelector
                    activePeriod={periods[key]}
                    hrefForPeriod={(target) => curatedPeriodHref(periods, key, target)}
                    locale={locale}
                  />
                )}
              </>
            }
            action={
              <BehaviorTrackedCatalogLink
                ariaLabel={`${copy.showAll}: ${title}`}
                className="shrink-0 text-sm font-semibold text-emerald-700 hover:text-emerald-800"
                href={section.href ?? `/cabinet/catalog?label=${label}`}
                sourceSurface={label}
              >
                {copy.showAll}
              </BehaviorTrackedCatalogLink>
            }
          />
        );
        return (
          <section
            className="min-w-0"
            aria-labelledby={`section-${label}`}
            key={`${options.companyId}:${locale}:${label}:${period}:${items.map((i) => i.id).join(",")}`}
          >
            {items.length > 0 && (
              <BehaviorViewEvent
                dedupeKey={`merchandising-section:${label}:${key ? period : "editorial"}`}
                eventName="merchandising_section_viewed"
                route="/cabinet/catalog"
                sourceSurface={label}
                metadataSafe={
                  section.offers ? { sortMode: "recommended", action: "showcase_impression" } : undefined
                }
              />
            )}
            {section.offers ? (
              <OfferFeedEvidence
                route="/cabinet/catalog"
                sourceSurface="SPECIAL_OFFER"
                trackImpression={false}
                scope="showcase-recommended"
                count={section.offers.length}
                page={1}
                filterUsed={false}
                sortUsed={false}
              >
                {row}
              </OfferFeedEvidence>
            ) : (
              row
            )}
            {!items.length && (
              <p role="status" className="text-sm text-zinc-600">
                {locale === "ro"
                  ? "Nu există produse pentru perioada selectată."
                  : "За выбранный период товаров нет."}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function curatedPeriodHref(
  states: { popular: RollingPeriodState; new: RollingPeriodState; hot: RollingPeriodState },
  key: "popular" | "new" | "hot",
  target: RollingPeriod,
): string {
  const query = new URLSearchParams();
  const popular = key === "popular" ? target : states.popular;
  const fresh = key === "new" ? target : states.new;
  const hot = key === "hot" ? target : states.hot;
  if (popular) query.set("period", String(popular));
  if (fresh) query.set("newPeriod", String(fresh));
  if (hot) query.set("hotPeriod", String(hot));
  return `/cabinet/catalog?${query}`;
}
