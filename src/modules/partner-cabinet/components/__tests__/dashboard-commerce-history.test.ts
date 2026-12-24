import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { hiddenDashboardProductCount } from "../OperationalDashboard";

describe("dashboard commerce and history UX", () => {
  it("computes hidden eligible cards and suppresses a zero badge", () => {
    expect(hiddenDashboardProductCount(29, 5)).toBe(24);
    expect(hiddenDashboardProductCount(5, 5)).toBe(0);
    expect(hiddenDashboardProductCount(3, 5)).toBe(0);
  });

  it("keeps the repeat-purchase route on the shared catalog card/table contract", () => {
    const page = readFileSync(resolve(process.cwd(), "app/(partner)/cabinet/repeat-purchase/page.tsx"), "utf8");
    const selection = readFileSync(resolve(process.cwd(), "src/modules/orders/components/RepeatSelection.tsx"), "utf8");
    expect(page).toContain("<RepeatSelection");
    expect(selection).toContain("!selection.choosing || !catalog.capabilities.canAddToOrder");
    expect(selection).toContain("<CatalogPresentation {...catalog} />");
    expect(page).toContain("parseCatalogViewMode");
    expect(page).toContain("<PartnerTopCategoryFilterBar");
    expect(page).toContain("<NumberedPagination");
    expect(page).toContain("detailReturnHref={currentHref}");
    expect(page).not.toContain("companyId={single(params");
  });

  it("keeps one compact discovery teaser and routes it to the storefront", () => {
    const dashboard = readFileSync(resolve(process.cwd(), "src/modules/partner-cabinet/components/OperationalDashboard.tsx"), "utf8");
    expect(dashboard).toContain('actionHref="/cabinet/catalog" actionLabel={partnerText(locale, "dashboard.openShowcase")}');
    expect(dashboard).toContain('section="discovery"');
    expect(dashboard).not.toContain('analyticsSurface="dashboard_popular"');
    expect(dashboard).not.toContain('analyticsSurface="dashboard_new"');
    expect(dashboard).not.toContain('analyticsSurface="dashboard_hot"');
    expect(dashboard).toContain("bg-blue-700");
    expect(dashboard).toContain("text-white");
    expect(dashboard).not.toContain("CampaignCard");
  });

  it("keeps recommendations, repeat purchases and special offers on shared paging", () => {
    const dashboard = readFileSync(resolve(process.cwd(), "src/modules/partner-cabinet/components/OperationalDashboard.tsx"), "utf8");
    expect([...dashboard.matchAll(/<DashboardRow row="([^"]+)"/g)].map((match) => match[1]))
      .toEqual(["discovery", "repeat", "offers"]);
    expect(dashboard.match(/<DashboardProductCarousel/g)).toHaveLength(1);
    expect(dashboard).not.toContain("VisibilityClass");
    expect(dashboard).toMatch(/<FinanceControlCenter[^]*?<SalesSection[^]*?<DashboardFulfilment/);
  });
});
