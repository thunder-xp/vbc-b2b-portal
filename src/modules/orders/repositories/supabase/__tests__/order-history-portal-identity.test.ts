import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve("src/modules/orders/repositories/supabase/order-history.supabase-repository.ts"),
  "utf8",
);
const orderSource = readFileSync(
  resolve("src/modules/orders/repositories/supabase/order.supabase-repository.ts"),
  "utf8",
);

describe("order history portal identity resolution", () => {
  it("resolves a synchronized order by history or linked portal order id", () => {
    expect(source).toContain(
      ".or(`id.eq.${orderId},portal_order_id.eq.${orderId}`)",
    );
    expect(source).toContain('.eq("partner_visible", true).maybeSingle()');
  });

  it("merges hidden and visible identities in one bounded partner page without admin reads", () => {
    expect(source).not.toContain("get_partner_order_history_merge_identity_matches");
    expect(source).toContain('createClient()).rpc("get_partner_order_history_page_v2"');
    expect(source).toContain("p_from: input.from");
    expect(source).toContain("p_to: input.to");
    expect(source).not.toContain('.select("external_1c_order_ref, portal_order_id")');
  });

  it("uses the unified authority candidate and atomic apply RPCs", () => {
    expect(source).toContain('.rpc("get_partner_order_authority_candidates"');
    expect(source).toContain('.rpc("apply_partner_order_authority_batch"');
    expect(source).not.toContain('.rpc("get_partner_order_history_existence_candidates"');
  });

  it("suppresses only authoritative-missing confirmed portal fallbacks in the existing read", () => {
    expect(orderSource).toMatch(/authoritative_presence,\s*last_authority_verified_at,\s*last_authority_result/);
    expect(orderSource).toContain('.neq("authoritative_presence", "confirmed_missing_from_1c")');
  });
});
