import "server-only";

import { z } from "zod";
import { createClient } from "@/src/lib/supabase/server";
import { getSafeDatabaseError } from "@/src/lib/observability/safe-database-error";

import { OrderHistoryBootstrapRepositoryError } from "../../orders/repositories";
import type {
  PartnerHistoryBootstrapEnsurer,
  PartnerPriceTypeReadModel,
  PartnerShellSummary,
} from "../services/workspace-context.service";

const count = z.number().int().nonnegative();
const cartId = z.string().uuid();
const summarySchema = z.object({
  priceName: z.string().nullable(),
  needsBootstrap: z.boolean(),
  cart: z.object({
    active: cartId.nullable(),
    submitting: z.boolean(),
    units: count,
    choices: z.array(z.tuple([cartId, z.string().nullable(), count])),
  }).refine(({ active, choices }) => !active || choices.some(([id]) => id === active)).nullable(),
});

export class SupabasePartnerPriceTypeReadModel implements PartnerPriceTypeReadModel {
  async readSummary(companyId: string): Promise<PartnerShellSummary> {
    const { data, error } = await (await createClient()).rpc("get_partner_shell_summary_v1", {
      target_company_id: companyId,
    });
    if (error) throw error;
    const { priceName, needsBootstrap, cart } = summarySchema.parse(data);
    return {
      priceName,
      needsBootstrap,
      cart: cart && {
        activeCartId: cart.active,
        carts: cart.choices.map(([id, name, positionCount]) => ({
          id, name, positionCount, isDefault: name === null,
          submitting: id === cart.active && cart.submitting,
          ...(id === cart.active ? { totalUnitCount: cart.units } : {}),
        })),
      },
    };
  }

  async findName(externalReference: string): Promise<string | null> {
    const { data, error } = await (await createClient())
      .from("price_types")
      .select("name")
      .eq("external_ref", externalReference)
      .eq("is_active", true)
      .maybeSingle();

    if (error) throw error;
    return typeof data?.name === "string" ? data.name : null;
  }
}

export class SupabasePartnerHistoryBootstrapEnsurer
  implements PartnerHistoryBootstrapEnsurer
{
  async ensureFirstAccess(companyId: string, userId: string): Promise<unknown> {
    const { data, error } = await (await createClient()).rpc(
      "enqueue_partner_order_history_bootstrap",
      {
        p_company_id: companyId,
        p_requested_by_source: "first_access",
        p_requested_by_user_id: userId,
        p_force: false,
      },
    );

    if (error) {
      const safe = getSafeDatabaseError(error);
      throw new OrderHistoryBootstrapRepositoryError(
        "enqueue_partner_order_history_bootstrap",
        safe.code,
        safe.message,
        safe.details,
        safe.hint,
        safe.constraint,
      );
    }
    return data;
  }
}
