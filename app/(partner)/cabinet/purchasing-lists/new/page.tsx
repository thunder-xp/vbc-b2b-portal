import Link from "next/link";
import { PurchasingListCreateForm } from "@/src/modules/purchasing-lists/components";
import { getSavedKitCopy, procurementCopy } from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";

export default async function NewPurchasingListPage() {
  const locale = await getPartnerLocale();
  const copy = procurementCopy(locale);
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="border-b border-zinc-200 pb-5" data-partner-page-header>
        <Link
          className="text-sm font-semibold text-emerald-700"
          href="/cabinet/purchasing-lists"
        >
          ← {getSavedKitCopy(locale).title}
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{copy.newList}</h1>
        <p className="mt-1 max-w-3xl text-xs text-zinc-600">{copy.newListHint}</p>
      </header>
      <PurchasingListCreateForm />
    </div>
  );
}
