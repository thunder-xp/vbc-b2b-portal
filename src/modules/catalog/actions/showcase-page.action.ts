"use server";

import { withAccessReads } from "@/src/modules/access-control/services/access-read-scope";
import { z } from "zod";
import { presentationSession } from "../../customer-presentation/session";
import { listPartnerOfferFeedAction } from "../../commercial-campaigns/actions/partner-offer-feed.actions";
import { showcaseCards } from "../components/ShowcaseCards";
import { listCatalogProductsAction } from "./list-products.action";

const schema = z.object({
  label: z.enum(["TOP", "NEW", "HOT", "REPLENISHMENT", "SPECIAL_OFFER"]),
  period: z.union([z.literal(30), z.literal(60), z.literal(90), z.literal(365)]),
  page: z.number().int().positive().max(10000),
  company: z.string().min(1).max(64),
});
export type ShowcaseCursor = z.infer<typeof schema>;

export async function getShowcasePageAction(input: ShowcaseCursor) {
  return withAccessReads(() => loadShowcasePage(input));
}

async function loadShowcasePage(input: ShowcaseCursor) {
  const cursor = schema.parse(input);
  const access = await presentationSession();
  if (
    !access?.catalog ||
    access.mode ||
    access.context.accessState !== "active" ||
    access.context.companyId !== cursor.company
  )
    throw new Error("Showcase unavailable");
  const { label, period, page } = cursor;
  const { capabilities, userId, companyId } = access.context;
  const options = { capabilities: capabilities.productCard, companyId, userId, locale: access.locale };
  const next = { ...cursor, page: page + 1 };
  if (label === "SPECIAL_OFFER") {
    if (!capabilities.navigation.some((item) => item.key === "offers" && item.availability === "available"))
      throw new Error("Offers unavailable");
    const result = await listPartnerOfferFeedAction({ sort: "recommended", page, pageSize: 5 });
    if (!result.success) throw new Error("Offer feed unavailable");
    const { items: offers, totalCount } = result.data;
    return {
      items: showcaseCards(
        { ...options, commercialViews: {} },
        { labelCode: label, title: "", products: [], offers, totalCount },
        (page - 1) * 5,
      ),
      next: offers.length && page * 5 < totalCount ? next : null,
    };
  }

  // The seeded preview rotates the first ranks. Start at the beginning of
  // the ranked feed and let the carousel de-duplicate by product identity.
  const result = await listCatalogProductsAction({
    page,
    pageSize: 12,
    period,
    sort: "default",
    ...(label === "REPLENISHMENT" ? { collection: "replenishment" } : { merchandisingLabel: label }),
  });
  if (!result.success) throw new Error("Catalog unavailable");
  const { commercialViews, products, hasNextPage } = result.data;
  return {
    items: showcaseCards(
      {
        ...options,
        commercialViews: Object.fromEntries((commercialViews ?? []).map((v) => [v.productId, v])),
      },
      { labelCode: label, title: "", products, totalCount: result.data.totalCount },
    ),
    next: products.length && hasNextPage ? next : null,
  };
}
