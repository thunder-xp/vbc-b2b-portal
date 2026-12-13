"use server";

import { withAccessReads } from "@/src/modules/access-control/services/access-read-scope";
import { z } from "zod";

import { getAuthenticatedUser } from "../../access-control/actions/service-factory";
import { getPartnerLocale } from "../../partner-locale/server";
import { dashboardRowCards } from "../components/DashboardRowCards";
import { createWorkspaceHomeService } from "./service-factory";

const offset = z.number().int().nonnegative().max(2_147_483_647);
const pageSchema = z.discriminatedUnion("row", [
  z.object({ row: z.literal("repeat"), offset, period: z.union([z.literal(30), z.literal(60), z.literal(90), z.literal(365)]) }),
  z.object({ row: z.literal("offers"), offset, within: offset }),
  z.object({ row: z.literal("opportunities"), offset }),
  z.object({ row: z.literal("discovery"), offset, signals: z.array(z.enum(["HOT", "NEW", "TOP", "ARRIVAL"]))
    .min(1).max(4).refine((values) => new Set(values).size === values.length) }),
]);

export async function getDashboardRowAction(input: unknown) {
  return withAccessReads(() => loadDashboardRow(input));
}

async function loadDashboardRow(input: unknown) {
  const cursor = pageSchema.parse(input);
  const user = await getAuthenticatedUser();
  const [data, locale] = await Promise.all([
    createWorkspaceHomeService().getDashboardPage(user.id, user.loginGeneration, cursor),
    getPartnerLocale(),
  ]);
  return { items: dashboardRowCards(cursor.row, data, locale), next: data.next };
}
