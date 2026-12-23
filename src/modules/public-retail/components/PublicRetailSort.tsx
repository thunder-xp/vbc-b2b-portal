"use client";

import { startTransition, useOptimistic } from "react";
import { useRouter } from "next/navigation";
import type { PublicRetailLocale, PublicRetailPriceSort } from "../types";

export function PublicRetailSort({ locale, sort }: { locale: PublicRetailLocale; sort?: PublicRetailPriceSort }) {
  const router = useRouter();
  const [selected, setSelected] = useOptimistic(sort ?? "");
  const ro = locale === "ro";

  function changeSort(value: string) {
    const query = new URLSearchParams(window.location.search);
    query.delete("page");
    if (value) query.set("sort", value);
    else query.delete("sort");
    if (!query.has("view")) query.set("view", "all");
    startTransition(() => {
      setSelected(value);
      router.push("/catalog?" + query.toString());
    });
  }

  return <select
    aria-label={ro ? "Sortare" : "Сортировка"}
    className="h-11 min-w-0 flex-1 border border-zinc-300 bg-white px-3 text-sm text-zinc-700 lg:flex-none"
    id="public-catalog-sort"
    name="sort"
    value={selected}
    onChange={(event) => changeSort(event.currentTarget.value)}
  >
    <option value="">{ro ? "Implicit" : "По умолчанию"}</option>
    <option value="price_asc">{ro ? "Preț crescător" : "Цена по возрастанию"}</option>
    <option value="price_desc">{ro ? "Preț descrescător" : "Цена по убыванию"}</option>
  </select>;
}
