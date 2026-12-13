import Link from "next/link";

import { listEstimateCurrenciesAction } from "@/src/modules/estimates/actions";
import { EstimateCreateForm } from "@/src/modules/estimates/components/EstimateCreateForm";
import { CreateEstimateFromCartButton } from "@/src/modules/estimates/components/CreateEstimateFromCartButton";
import { getEstimatesCopy } from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";

export default async function NewEstimatePage({
  searchParams,
}: {
  searchParams: Promise<{ productId?: string; source?: string }>;
}) {
  const [{ productId, source }, locale, currencies] = await Promise.all([
    searchParams,
    getPartnerLocale(),
    listEstimateCurrenciesAction(),
  ]);
  const copy = getEstimatesCopy(locale);
  const initialProductId =
    productId && /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(productId)
      ? productId
      : null;
  const ro = locale === "ro";
  return (
    <div className="mx-auto w-full max-w-5xl space-y-5">
      <header className="border-b border-zinc-200 pb-5" data-partner-page-header>
        <Link
          className="text-sm font-semibold text-emerald-700"
          href="/cabinet/estimates"
        >
          ← {copy.title}
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{copy.newEstimate}</h1>
        <p className="mt-1 text-sm text-zinc-500">{copy.newHint}</p>
      </header>
      {!currencies.success ? (
        <p className="border-l-4 border-red-500 bg-red-50 px-4 py-3 text-sm text-red-800">
          {currencies.message}
        </p>
      ) : (
        <section className="border-y border-zinc-200 bg-white px-4 py-5 sm:px-6">
          <h2 className="mb-4 text-lg font-semibold">
            {initialProductId || source === "selection"
              ? (ro ? "Ofertă cu produsele selectate" : "Смета с выбранным оборудованием")
              : (ro ? "Deviz nou" : "Новая смета")}
          </h2>
          <EstimateCreateForm
            currencies={currencies.data}
            fromWorkingSelection={source === "selection"}
            initialProductId={initialProductId}
          />
        </section>
      )}
      {!initialProductId && source !== "selection" && (
        <nav className="space-y-3" aria-label={ro ? "Surse pentru deviz" : "Источники для сметы"}>
          <h2 className="text-sm font-semibold">{ro ? "Porniți de la" : "Создать на основе"}</h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <CreateEstimateFromCartButton />
            {[
              ["/cabinet/repeat-purchase", ro ? "Produsele mele" : "Мои товары"],
              ["/cabinet/estimates/generator", ro ? "Soluție tipică" : "Типовое решение"],
              ["/cabinet/estimates?source=copy", ro ? "Deviz anterior" : "Предыдущая смета"],
            ].map(([href, label]) => <Link className="inline-flex min-h-11 items-center justify-center border border-zinc-300 bg-white px-3 text-sm font-semibold hover:border-emerald-600 hover:text-emerald-800" href={href} key={href} prefetch={false}>{label}</Link>)}
          </div>
        </nav>
      )}
    </div>
  );
}
