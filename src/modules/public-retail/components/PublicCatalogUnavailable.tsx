"use client";

import { useRouter } from "next/navigation";

export function PublicCatalogUnavailable({ locale, retry }: { locale: "ru" | "ro"; retry?: () => void }) {
  const router = useRouter();
  const ro = locale === "ro";
  return <main className="grid min-h-[60vh] place-items-center px-4">
    <meta name="robots" content="noindex, nofollow" />
    <div data-public-state="unavailable" className="max-w-md text-center" role="status">
      <h1 className="text-2xl font-semibold">{ro ? "Catalogul este temporar indisponibil" : "Каталог временно недоступен"}</h1>
      <p className="mt-3 text-sm leading-6 text-zinc-600">{ro ? "Nu am putut încărca datele. Încercați din nou peste câteva momente." : "Не удалось загрузить данные. Повторите попытку чуть позже."}</p>
      <button className="mt-5 min-h-11 bg-zinc-950 px-5 text-sm font-semibold text-white" onClick={() => retry ? retry() : router.refresh()}>{ro ? "Reîncercați" : "Повторить"}</button>
    </div>
  </main>;
}
