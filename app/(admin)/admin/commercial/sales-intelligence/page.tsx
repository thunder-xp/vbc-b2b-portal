import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { SalesDashboard } from "@/src/modules/admin/components/sales-intelligence/SalesDashboard";
import { salesAccess } from "@/src/modules/admin/sales-access";
import { getAdminWorkspaceContext } from "@/src/modules/admin/services/admin-workspace.service";
import { readSalesSnapshot } from "@/src/modules/admin/repositories/supabase/sales-intelligence.repository";
import { salesPeriod } from "@/src/modules/admin/services/sales-period";
import { salesReport } from "@/src/modules/admin/services/sales-intelligence.service";
import {
  isPartnerLocale,
  PARTNER_LOCALE_COOKIE,
} from "@/src/modules/partner-locale/locale";

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getAdminWorkspaceContext();
  if (!salesAccess(context.isPlatformAdmin, context.permissions)) notFound();
  const [query, jar] = await Promise.all([searchParams, cookies()]);
  const lang = isPartnerLocale(query.lang)
    ? query.lang
    : jar.get(PARTNER_LOCALE_COOKIE)?.value;
  const locale = lang === "ro" ? "ro" : "ru";
  const scalar = (k: string) =>
    typeof query[k] === "string" ? query[k] : undefined;
  const range = salesPeriod({
    period: scalar("period"),
    from: scalar("from"),
    to: scalar("to"),
  });
  const snapshot = await readSalesSnapshot(range);
  return (
    <SalesDashboard
      report={salesReport(snapshot, range, locale)}
      locale={locale}
    />
  );
}
