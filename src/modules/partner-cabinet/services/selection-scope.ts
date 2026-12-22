import { createHash } from "node:crypto";
import type { PartnerWorkspaceContext } from "./workspace-context.service";

// A storage partition, never an authorization credential. Contracts are chosen
// at checkout, not in this workspace. Do not persist contract quotes.
export function selectionScope(c: PartnerWorkspaceContext) {
  if (!c.userId || !c.companyId || !c.membershipId ||
      !["active", "missing_price_type"].includes(c.accessState)) return undefined;
  return createHash("sha256").update(JSON.stringify([
    c.userId, c.companyId, c.membershipId, c.membershipRoleCode, c.accessState,
    c.external1cCode, c.external1cPriceTypeId, c.capabilities,
  ])).digest("hex");
}
