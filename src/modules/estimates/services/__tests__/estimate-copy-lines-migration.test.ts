import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("supabase/migrations/20261213090200_estimate_copy_lines.sql", "utf8");

describe("atomic estimate line copies", () => {
  it("gates the locked draft and both permissions before looking up retries", () => {
    expect(source).toContain("security definer\nset search_path = ''");
    expect(source).toContain("from public, anon, service_role;");
    expect(source).toContain("to authenticated;");
    const gate = source.slice(0, source.indexOf("into prior"));
    expect(gate).toContain("where id = target_estimate_id for update");
    expect(gate).toContain("target.status <> 'draft'");
    expect(gate).toContain("public.can_access_estimates(target.company_id, 'estimates.manage')");
    expect(gate).toContain("public.can_access_estimates(target.company_id, 'estimates.pricing.manage')");
    expect(source).toContain("prior.created_by <> auth.uid() or prior.request_fingerprint <> fingerprint");
    expect(source.indexOf("return cardinality(prior.estimate_item_ids)")).toBeLessThan(source.indexOf("target.revision is distinct from expected_revision"));
  });

  it("copies only complete same-estimate selections and preserves section, pricing and external identity", () => {
    expect(source).toContain("not between 1 and 100");
    expect(source).toContain("line_count + cardinality(target_item_ids) > 500");
    expect(source).toContain("section.estimate_id = target.id");
    expect(source).toContain("item.estimate_id = target.id and item.id = any(target_item_ids)");
    expect(source).toContain("cardinality(copied_ids) is distinct from cardinality(target_item_ids)");
    for (const column of ["product_id", "service_id", "external_nomenclature_id", "section_id", "pricing_mode", "pricing_input_value", "line_discount_percent", "converted_cost_unit_price", "source_currency_code"]) {
      expect(source).toContain(`item.${column}`);
    }
    expect(source.match(/perform public\.recalculate_estimate_totals/g)).toHaveLength(1);
    expect(source).not.toMatch(/estimate_versions|cart_items|order_items|external_item_requests/);
  });
});
