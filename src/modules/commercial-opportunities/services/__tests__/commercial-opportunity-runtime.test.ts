import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { secondaryCopy } from "@/src/modules/partner-locale";

const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");

describe("commercial opportunity runtime boundaries", () => {
  it("keeps partner navigation and a private canonical route outside the dashboard", () => {
    expect(read("src/modules/partner-cabinet/services/workspace-capability.service.ts")).toContain('/cabinet/opportunities');
    expect(read("src/modules/partner-cabinet/components/OperationalDashboard.tsx")).not.toContain("/cabinet/opportunities");
    expect(read("app/(partner)/cabinet/opportunities/page.tsx")).toContain("getPartnerWorkspaceContextAction()");
    expect(secondaryCopy("ru").opportunitiesTitle).toBe("Возможности для закупки");
    expect(secondaryCopy("ro").opportunitiesTitle).toBe("Oportunități de achiziție");
  });

  it("delegates cart mutations and never creates orders directly", () => {
    const card = read("src/modules/commercial-opportunities/components/OpportunityCard.tsx");
    expect(card).toContain("CatalogQuantityCartAction");
    expect(read("src/modules/catalog/components/CatalogQuantityCartAction.tsx")).toContain("<AddToCartButton");
    expect(read("src/modules/orders/components/AddToCartButton.tsx")).toContain("addToCartAction(productId, quantity, cartId)");
    expect(card).not.toMatch(/createOrder|submitOrder|Document_Заказ/);
  });

  it("uses one bounded opportunity read only on the dedicated page", () => {
    const repository = read("src/modules/commercial-opportunities/repositories/supabase/commercial-opportunity.supabase-repository.ts");
    expect(repository.match(/\.rpc\(/g)).toHaveLength(2);
    expect(repository).toContain("list_partner_commercial_opportunities");
    expect(read("src/modules/partner-cabinet/services/workspace-home.service.ts")).not.toMatch(/opportunityRepository|CommercialOpportunityRepository/);
    expect(read("src/modules/partner-cabinet/actions/service-factory.ts")).not.toContain("CommercialOpportunityRepository");
    expect(read("app/(partner)/cabinet/opportunities/page.tsx")).toContain("listCommercialOpportunitiesAction({ filter, page: 1, pageSize: 50 })");
    const page = read("app/(partner)/cabinet/opportunities/page.tsx");
    expect(page.match(/listCommercialOpportunitiesAction\(/g)).toHaveLength(1);
    expect(page).toContain("pageSize: 50");
    expect(page).toContain("<OpportunityCard");
  });

  it("protects the worker with canonical cron authorization", () => {
    const route = read("app/api/cron/commercial-opportunities/route.ts");
    expect(route).toContain("authorizeCronRequest");
    expect(route).toContain("createAdminClient");
    expect(route).not.toContain("ONEC_");
  });
});
