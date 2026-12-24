"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { withAccessReads } from "../../access-control/services/access-read-scope";
import { getPartnerWorkspaceContextAction } from "../../partner-cabinet/actions/workspace-context.action";
import { selectionScope } from "../../partner-cabinet/services/selection-scope";
import { validSelectionLines } from "../../catalog/services/live-commerce-selection";
import { repeatBatchRpc } from "../repositories/supabase/repeat-batch.supabase-repository";
import { reviewBatch, type BatchIntent, type BatchResponse, type RepeatLine } from "../services/repeat-batch";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export async function repeatBatchAction(scope: string, cart: string, items: RepeatLine[],
  action: "review" | "commit" | "status", token?: BatchIntent): Promise<BatchResponse> {
  if (!scope || typeof cart !== "string" || !uuid.test(cart) || !validSelectionLines(items)
    || !["review", "commit", "status"].includes(action)
    || (action === "review" ? !!token : !token || typeof token.key !== "string" || !uuid.test(token.key)
      || typeof token.proof !== "string" || !/^[0-9a-f]{64}$/.test(token.proof))) return { state: "denied" };
  try {
    return await withAccessReads(async (): Promise<BatchResponse> => {
      const session = await getPartnerWorkspaceContextAction();
      if (!session.success) return { state: "unknown" };
      const { companyId, capabilities: { productCard: rights } } = session.data;
      if (!companyId || selectionScope(session.data) !== scope ||
        !rights.canAddToOrder || !rights.showPartnerPrice || !rights.showStock) return { state: "denied" };
      const key = token?.key ?? randomUUID();
      const lines = items.map(({ id, quantity }) => ({ id, quantity }));
      const result = await repeatBatchRpc(companyId, cart, lines, action, { key, proof: token?.proof ?? null });
      if (result.state === "review") {
        if (action !== "review") return { state: "unknown" };
        return reviewBatch(lines, result.rows, !!rights.showExactQuantity, { key, proof: result.proof });
      }
      if (result.state === "applied") {
        if (action === "review") return { state: "unknown" };
        // Failure to refresh cannot undo an acknowledged transaction.
        try { revalidatePath("/cabinet/cart"); } catch { /* The cart is read again on navigation. */ }
      }
      return result;
    });
  } catch {
    return { state: "unknown" };
  }
}
