import { notFound } from "next/navigation";

import { getQuickReorderPreviewAction } from "@/src/modules/orders/actions";
import { QuickReorderPanel } from "@/src/modules/orders/components";
import { getOrdersCopy } from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";

export const dynamic = "force-dynamic";

export default async function QuickReorderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  const [{ id }, locale] = await Promise.all([params, getPartnerLocale()]);
  const { back } = await searchParams;
  const query = typeof back === "string" && back.startsWith("/cabinet/orders?") ? "?back=" + encodeURIComponent(back) : "";
  const result = await getQuickReorderPreviewAction(id);
  if (!result.success) {
    if (result.errorCode === "NOT_FOUND") notFound();
    return <div className="rounded-md border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">{getOrdersCopy(locale).reorderUnavailable}</div>;
  }
  return <div className="mx-auto max-w-7xl"><QuickReorderPanel backHref={`/cabinet/orders/${id}${query}`} preview={result.data} requestKey={crypto.randomUUID()} /></div>;
}
