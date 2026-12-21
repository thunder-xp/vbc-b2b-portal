"use client";

import { useSearchParams } from "next/navigation";
import { PublicCatalogUnavailable } from "@/src/modules/public-retail/components/PublicCatalogUnavailable";

export default function PublicCatalogError({ reset }: { reset: () => void }) {
  const locale = useSearchParams().get("lang") === "ro" ? "ro" : "ru";
  return <PublicCatalogUnavailable locale={locale} retry={reset} />;
}
