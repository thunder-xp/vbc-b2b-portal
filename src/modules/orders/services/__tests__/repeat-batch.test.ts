import { describe, expect, it } from "vitest";
import { reviewBatch } from "../repeat-batch";
import type { RepeatSnapshot } from "../../repositories/supabase/repeat-batch.supabase-repository";

const line = { id: "p", quantity: 4 };
const row: RepeatSnapshot = {
  id: "p", sku: "camera", before: 1, added: 4, unit: "order-unit",
  amount: 81, currency: "USD", rate: 18.041, updated: "2026-12-22", published: "2026-12-22",
  stock: 10, problem: null,
};
const intent = { key: "key", proof: "proof" };

describe("signed repeat review", () => {
  it("uses the existing checkout rate, checks the final quantity and redacts exact stock", () => {
    expect(reviewBatch([line], [row], false, intent)).toMatchObject({
      state: "review", intent, rows: [{ id: "p", before: 1, added: 4, after: 5, price: 1461, available: null }],
    });
    expect(reviewBatch([line], [{ ...row, currency: "MDL" }], true, intent)).toMatchObject({
      rows: [{ price: 81, available: 10 }],
    });
  });
  it.each([{ unit: null }, { rate: null }, { stock: 4 }, { currency: "GBP" }, { amount: null },
    { before: 9996 }, { problem: "price" as const }])("withholds confirmation for %o", value => {
    expect(reviewBatch([line], [{ ...row, ...value }], true, intent)).toMatchObject({ intent: null });
  });
  it("rejects partial, duplicate, swapped, or mismatched identities and quantities", () => {
    for (const data of [[], [row, row], [{ ...row, id: "other" }], [{ ...row, added: 3 }]]) {
      expect(() => reviewBatch([line], data, true, intent)).toThrow();
    }
  });
  it("remaps canonical SQL order to the installer's selection", () => {
    expect(reviewBatch([line, { ...line, id: "a" }], [{ ...row, id: "a" }, row], true, intent))
      .toMatchObject({ rows: [{ id: "p" }, { id: "a" }] });
  });
});
