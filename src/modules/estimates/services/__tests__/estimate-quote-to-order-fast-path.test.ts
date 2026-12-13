import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const sql = readFileSync(join(
  process.cwd(),
  "supabase/migrations/20260926143000_fix_partner_quote_to_order_conflict_code.sql",
), "utf8");
const revokeSql = readFileSync(join(
  process.cwd(),
  "supabase/migrations/20260926141000_revoke_legacy_estimate_cart_transfer.sql",
), "utf8");
const cartRepository = readFileSync(join(
  process.cwd(),
  "src/modules/orders/repositories/supabase/order.supabase-repository.ts",
), "utf8");

describe("accepted Estimate quote-to-order database boundary", () => {
  it("binds one idempotent cart transfer to the immutable accepted version", () => {
    expect(sql).toContain("transfer_accepted_estimate_to_cart_v3");
    expect(sql).toContain("target_estimate.accepted_version_id is distinct from target_version.id");
    expect(sql).toContain("target_version.status <> 'accepted'");
    expect(sql).toContain("target_estimate.revision <> expected_estimate_revision");
    expect(sql).not.toContain("target_version.estimate_revision <> expected_estimate_revision");
    expect(sql).toContain("using errcode = 'PT409'");
    expect(sql).not.toContain("using errcode = '40001'");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("order by conversion.created_at, conversion.id");
    expect(sql).not.toContain("estimate_cart_conversions_one_per_version_idx");
    expect(sql).not.toMatch(/delete\s+from\s+public\.estimate_cart_conversions/i);
  });

  it("derives allowed product identity and quantity from the stored version snapshot", () => {
    expect(sql).toContain("jsonb_array_elements(target_version.snapshot -> 'items')");
    expect(sql).toContain("item ->> 'id' = row.line_id::text");
    expect(sql).toContain("item ->> 'product_id' = row.product_id::text");
    expect(sql).toContain("row.requested_quantity <> (accepted.item ->> 'quantity')::numeric");
  });

  it("reuses the canonical cart and unmet-demand mutation and preserves version linkage", () => {
    expect(sql).toContain("public.transfer_estimate_to_cart_v2");
    expect(sql).toContain("set version_id = target_version.id");
    expect(sql).toContain("grant execute on function public.transfer_accepted_estimate_to_cart_v3");
    expect(sql).toContain("set search_path = ''");
    expect(revokeSql).toContain("revoke all on function public.transfer_estimate_to_cart_v2(uuid, uuid, jsonb)");
    expect(revokeSql).toContain("from public, anon, authenticated");
  });

  it("routes accepted snapshots and live estimates through one atomic checked Multi-Cart transfer", () => {
    const transfer = readFileSync(join(process.cwd(), "supabase/migrations/20261213090000_estimate_project_carts.sql"), "utf8");
    expect(cartRepository).toContain('rpc("transfer_estimate_to_project_cart"');
    expect(cartRepository).toContain("target_version_id: input.versionId");
    expect(cartRepository).toContain("target_cart_id: input.cartId");
    expect(transfer).toContain("source.accepted_version_id is distinct from accepted.id");
    expect(transfer).toContain("v.product_id = line.product_id and v.quantity = line.quantity");
    expect(transfer).toContain("source.revision <> expected_estimate_revision");
    expect(transfer).toContain("private.partner_base_price_context_v1");
    expect(transfer).toContain("stock.freshness_state = 'authoritative'");
    expect(transfer).toContain("private.lock_partner_cart_context");
    expect(transfer).toContain("public.transfer_estimate_to_cart_v2(source.id, target_request_key, checked_items)");
    expect(transfer).toContain("prior.summary->>'selectionHash' is distinct from fingerprint");
    expect(transfer).toContain("from public, anon, authenticated, service_role");
    expect(transfer).not.toMatch(/selling_unit_price|insert into public\.(partner_orders|cart_items)|submit_order/i);
  });
});
