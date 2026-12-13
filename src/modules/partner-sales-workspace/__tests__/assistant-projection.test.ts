import { expect, it, vi } from "vitest";

import { SupabaseEstimateSalesOpportunityRepository } from "../supabase.repository";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/src/lib/supabase/server", () => ({ createClient: async () => ({ from }) }));

it("reads the same PostgreSQL catalog GUID from a proposal snapshot and a project cart", async () => {
  const product = "a6f44ce2-6f55-e22d-4d37-1a37ed887304";
  const [user, company, cart, version, estimate, key] = Array.from({ length: 6 }, () => crypto.randomUUID());
  const amount = { product_id: product, quantity: "3" };
  const proposal = {
    id: version, estimate_id: estimate, estimate_number: "1", status: "accepted", total_amount: 0,
    currency_code: "MDL", sent_at: null, accepted_at: "2026-12-01", created_at: "2026-11-30",
    product_requirements: [{ ...amount, line_type: "product" }], documents: [], deliveries: [],
    estimate: {
      name: "Site", customer_name: null, project_name: null, status: "draft", lifecycle_status: "accepted",
      lifecycle_expires_at: null, accepted_version_id: version,
      conversions: [{ version_id: version, request_key: key, created_by: user, direction: "estimate_to_cart", cart_id: cart }],
    },
  };
  from.mockImplementation(() => ({
    select() { return this; }, eq() { return this; }, in() { return this; }, neq() { return this; },
    limit() { return this; }, order() { return this; }, data: [proposal],
    maybeSingle: () => ({ data: {
      id: cart, company_id: company, created_by: user, status: "active", items: [{ ...amount, commercial_source: "STANDARD" }],
    } }),
  }));
  const [result] = await new SupabaseEstimateSalesOpportunityRepository().listCurrent(company, user, 6);
  expect(result.productRequirements).toEqual([{ productId: product, quantity: 3 }]);
  expect(result.cartConversions[0].cart?.items[0]).toMatchObject({ productId: product, quantity: 3 });
  expect(from.mock.calls).toEqual([["estimate_versions"], ["carts"]]);
});
