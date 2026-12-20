import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = (name: string) =>
  readFileSync(`supabase/migrations/${name}.sql`, "utf8").replace(/\r\n/g, "\n");

const previous = migration("20260914135944_partner_price_insert_trigger_headroom");
const current = migration("20261220195500_price_publication_anti_join");

describe("atomic partner price publication", () => {
  it("counts actual removals once, without scanning the snapshot in advance", () => {
    expect(current).not.toContain("into v_removed");
    expect(current.match(/not exists \(\s*select 1\s+from public\.product_price_sync_stage staged/g)).toHaveLength(1);
    expect(current).toMatch(/get diagnostics v_deactivated = row_count;\s*v_removed := v_deactivated;/);
    expect(current).toContain("'removed', v_removed");
  });

  it("keeps the staging join independent of the outer price for newly allocated sync IDs", () => {
    const removal = current.split("set is_active = false\n  where current_price.company_id")[1].split(";")[0];
    const join = removal.split("join public.catalog_products product")[1];
    const [on, where] = join.split("where staged.sync_id = p_sync_id");
    expect(on).not.toContain("current_price.");
    expect(where).toContain("product.id = current_price.product_id");
    expect(where).toContain("staged.external_price_type_ref = current_price.external_1c_price_type_id");
  });

  it("preserves every other predicate, publication guard, write, result and privilege", () => {
    const normalize = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
    const expected = previous
      .replace(/select count\(\*\)::integer into v_removed[\s\S]*?\);/, "")
      .replace(/and product.id = current_price.product_id\s+where staged.sync_id = p_sync_id/,
        "where staged.sync_id = p_sync_id and product.id = current_price.product_id");
    expect(normalize(current)).toBe(normalize(expected));
  });
});
