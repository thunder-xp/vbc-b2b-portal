import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (relative: string) => fs.readFileSync(path.join(process.cwd(), relative), "utf8");

describe("partner platform visual unification contract", () => {
  it("keeps locale in UserMenu and removes the permanent header control", () => {
    expect(read("src/modules/partner-cabinet/components/PartnerHeader.tsx")).not.toContain("PartnerLanguageSwitch");
    expect(read("src/modules/partner-cabinet/components/UserMenu.tsx")).toContain('variant="menu"');
  });

  it("uses partner-scoped card and control tokens with explicit semantic exceptions", () => {
    const css = read("app/globals.css");
    for (const file of ["src/modules/orders/components/RepeatSelection.module.css",
      "src/modules/partner-cabinet/components/OperationalDashboard.module.css",
      "src/modules/partner-cabinet/components/workspace-shell.css"]) {
      const styles = read(file);
      expect(styles).toContain("var(--color-blue-700)");
      expect(styles).not.toMatch(/--green|--partner-green|--color-emerald|#00703a|#006037|#45b685/);
    }
    expect(css).toContain("--partner-card: 0");
    expect(css).toContain("--partner-control: 0");
    expect(css).not.toContain("font-family: Inter");
    expect(css.match(/height: var\(--partner-header-height\)/g)).toHaveLength(2);
    expect(css).toContain('[data-partner-radius="semantic"]');
    expect(read("src/modules/partner-cabinet/components/PartnerLayout.tsx")).toContain("data-partner-portal");
  });

  it("isolates sidebar state from nested hover and focus helper groups", () => {
    const layout = read("src/modules/partner-cabinet/components/PartnerLayout.tsx");
    expect(layout).toContain("group/partner-shell");
    expect(read("src/modules/partner-cabinet/components/workspace-shell.css")).toContain('[data-partner-portal][data-sidebar-collapsed="true"] { --nav-size: 5rem; }');
    expect(layout).not.toContain('className="group min-h-screen');
  });

  it("aligns header search and breadcrumbs with the content gutter in both sidebar states", () => {
    const layout = read("src/modules/partner-cabinet/components/PartnerLayout.tsx");
    const header = read("src/modules/partner-cabinet/components/PartnerHeader.tsx");
    const breadcrumbs = read("src/modules/partner-cabinet/components/PartnerPageBreadcrumbs.tsx");

    expect(layout).toContain("data-partner-main-shell");
    expect(read("src/modules/partner-cabinet/components/workspace-shell.css")).toContain("padding-left: var(--nav-size)");
    expect(layout).toMatch(/<main className=.*px-4 py-4 lg:px-6.*data-partner-content>/);
    expect(header.match(/<CatalogSearch\b/g)).toHaveLength(1);
    expect(header).toContain("px-4 py-2 lg:px-6");
    expect(header).not.toContain("lg:max-w-xl");
    for (const file of ["app/globals.css", "src/modules/partner-cabinet/components/OperationalDashboard.module.css"]) {
      expect(read(file)).toContain("grid-template-columns: var(--partner-workspace-columns)");
    }
    expect(header).not.toContain("lg:justify-end");
    expect(header).not.toContain("lg:grid-cols-[minmax(18rem,36rem)_auto]");
    expect(layout).toMatch(/<PartnerHeader[\s\S]*<PartnerPageBreadcrumbs[\s\S]*<main /);
    expect(breadcrumbs).toContain("px-4 py-2 text-xs lg:px-6");
  });

  it("keeps Orders controls in one compact desktop row without explanatory header copy", () => {
    const orders = read("app/(partner)/cabinet/orders/page.tsx");
    expect(orders).not.toContain("copy.eyebrow");
    expect(orders).not.toContain("copy.description");
    expect(orders).toContain("sm:flex-row sm:items-center");
  });

  it("keeps the dashboard workspace and its information rail responsive", () => {
    const dashboard = read("src/modules/partner-cabinet/components/OperationalDashboard.tsx");
    const layout = read("src/modules/partner-cabinet/components/OperationalDashboard.module.css");
    expect(read("src/modules/partner-cabinet/components/ContinuationPanel.tsx")).toContain('data-dashboard-section="priority-work"');
    expect(dashboard).toContain("data-dashboard-workspace");
    expect(dashboard).toContain("data-dashboard-rail");
    expect(read("app/globals.css")).toContain("--partner-rail-width: clamp(19rem, 24vw, 24rem)");
    expect(layout).toContain("grid-template-columns: var(--partner-workspace-columns)");
    expect(layout).toContain(".workspace, .rail { display: contents; }");
    expect(layout).not.toContain("data-opportunity-zone");
    expect(layout).toContain('@container partner-page (min-width: 60rem)');
    expect(dashboard).toContain('<h1 className="sr-only">');
    expect(dashboard).not.toContain("<header");
    expect(layout).not.toContain("opportunities");
    expect(dashboard).not.toContain("purchase-opportunities");
    expect(dashboard).not.toContain("dismissDashboardAttentionAction");
  });

  it("uses deterministic opportunity and catalog working geometry", () => {
    const opportunities = read("app/(partner)/cabinet/opportunities/page.tsx");
    expect(opportunities).toContain('data-opportunity-lane="compact"');
    expect(opportunities.indexOf('data-opportunity-lane="compact"')).toBeLessThan(opportunities.indexOf('data-opportunity-lane="wide"'));
    expect(opportunities).toContain("presentationPage * 3");
    expect(opportunities).toContain("presentationPage * 2");
    expect(opportunities).toContain("--business-order");
    const list = read("src/modules/catalog/components/ProductList.tsx");
    expect(list).toContain("min-[1440px]:flex-nowrap");
    expect(list).toContain('variant="list"');
    expect(list).toContain("flex-wrap gap-1 overflow-hidden");
  });

  it("persists only a governed self-profile locale with no anonymous grant", () => {
    const migration = read("supabase/migrations/20260906183239_add_partner_locale_preference_20260906.sql");
    expect(migration).toContain("preferred_locale in ('ru', 'ro')");
    expect(migration).toContain("grant update (preferred_locale) on public.user_profiles to authenticated");
    expect(migration).not.toMatch(/grant .*preferred_locale.* anon/i);
  });
});
