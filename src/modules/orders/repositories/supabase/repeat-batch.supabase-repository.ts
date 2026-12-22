import { z } from "zod";
import { createClient } from "@/src/lib/supabase/server";
import type { BatchIntent, RepeatLine } from "../../services/repeat-batch";

const row = z.object({
  // Catalog IDs include deterministic 1C mappings, not just RFC versioned UUIDs.
  id: z.guid(), sku: z.string().min(1), before: z.number().int().nonnegative(),
  added: z.number().int().positive(), unit: z.string().uuid().nullable(),
  problem: z.enum(["stock", "unit", "limit", "price"]).nullable(),
  stock: z.number().nullable(), amount: z.number().nullable(), currency: z.string().nullable(),
  updated: z.string().nullable(), rate: z.number().nullable(), published: z.string().nullable(),
});
export type RepeatSnapshot = z.infer<typeof row>;
const response = z.discriminatedUnion("state", [
  z.object({ state: z.literal("review"), rows: z.array(row).min(1).max(50),
    proof: z.string().regex(/^[a-f0-9]{64}$/).nullable() }),
  z.object({ state: z.literal("applied"), version: z.number().int().nonnegative() }),
  z.object({ state: z.literal("changed") }),
  z.object({ state: z.literal("unknown") }),
]);

export async function repeatBatchRpc(company: string, cart: string, lines: RepeatLine[],
  action: "review" | "commit" | "status", intent: BatchIntent) {
  const { data, error } = await (await createClient()).rpc("partner_repeat_purchase_v1", {
    p_company: company, p_cart: cart, p_lines: lines, p_action: action,
    p_key: intent.key, p_proof: intent.proof,
  });
  if (error?.code === "PT409") return { state: "changed" } as const;
  if (error?.code === "42501") return { state: "denied" } as const;
  const parsed = response.safeParse(data);
  if (error || !parsed.success) throw new Error("Repeat response unavailable");
  return parsed.data;
}
