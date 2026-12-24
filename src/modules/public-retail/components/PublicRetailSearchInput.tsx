"use client";

import { InstantSearchInput } from "../../catalog/components/InstantSearchInput";
import type { PublicRetailLocale } from "../types";

export function PublicRetailSearchInput({ id, initialSearch, label, locale }: {
  id: string; initialSearch?: string; label: string; locale: PublicRetailLocale;
}) {
  return <InstantSearchInput id={id} initialSearch={initialSearch} key={initialSearch} label={label} locale={locale} mode="retail" placeholder={locale === "ro" ? "Model, cod sau denumire" : "Модель, код или название"} />;
}
