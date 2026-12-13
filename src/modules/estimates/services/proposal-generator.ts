import type { EstimateSectionSystemKey, EstimateUnit } from "../types";

export const GENERATOR_SECTIONS = [
  { key: "equipment", label: "Оборудование" },
  { key: "installation_materials", label: "Материалы" },
  { key: "installation_works", label: "Монтажные работы" },
  { key: "commissioning_works", label: "Пусконаладочные работы" },
] as const satisfies ReadonlyArray<{ key: EstimateSectionSystemKey; label: string }>;

export type GeneratorResolutionKind = "unresolved" | "catalog" | "service" | "own_nomenclature" | "shared_nomenclature";

export type GeneratorRequirement = {
  id: string;
  sectionKey: EstimateSectionSystemKey;
  description: string;
  requirementDescription?: string | null;
  quantity: number;
  unit: EstimateUnit;
  resolution: GeneratorResolutionKind;
  resolvedId: string | null;
  governedResolvedId?: string | null;
  resolvedLabel: string | null;
  resolvedSku?: string | null;
  resolvedImageUrl?: string | null;
  resolvedHasCover?: boolean;
  resolvedCoverScope?: "canonical" | "partner" | null;
  resolvedItemType?: "equipment" | "material" | "service" | null;
  resolvedStockLabel?: string | null;
  profileKey?: string | null;
  assumption?: string | null;
  sellingUnitPrice?: number | null;
  sellingCurrencyCode?: string | null;
  sellingVatMode?: "included" | "excluded" | null;
};

export function summarizeGeneratorPricing(requirements: readonly GeneratorRequirement[], currencyCode: string) {
  const priced = requirements.filter((line) => line.sellingUnitPrice != null && line.sellingCurrencyCode === currencyCode);
  const unpricedWorks = requirements.filter((line) =>
    (line.sectionKey === "installation_works" || line.sectionKey === "commissioning_works")
      && (line.sellingUnitPrice == null || line.sellingCurrencyCode !== currencyCode),
  ).length;
  return {
    knownTotal: priced.reduce((total, line) => total + line.sellingUnitPrice! * line.quantity, 0),
    pricedCount: priced.length,
    unpricedWorks,
  };
}

const SECTION_RULES: ReadonlyArray<{ key: EstimateSectionSystemKey; pattern: RegExp }> = [
  { key: "commissioning_works", pattern: /настрой|конфиг|пусконалад|программир|тестирован|configurare|programare|testare|punere [îi]n func/i },
  { key: "installation_works", pattern: /монтаж|установ|проклад|демонтаж|подключен|montaj|montare|instalare|pozare|conectare/i },
  { key: "installation_materials", pattern: /кабел|короб|креп|разъ[её]м|коннектор|гофр|труб|лоток|материал|cablu|conector|materiale|tubulatur/i },
];

export function generateRequirements(requirement: string): GeneratorRequirement[] {
  const fragments = requirement.replace(/(шт|ед|компл|buc)\.(?=\s+\p{L})/giu, "$1")
    .split(/[\r\n;:]+|[.,](?!\d)/)
    .map((value) => value.trim()).filter((value) => value.length >= 2).slice(0, 30);

  return fragments.map((fragment, index) => {
    // Product model numbers, megapixels and PoE port counts are specifications, not quantities.
    const text = fragment.replace(/^[-–—\s]+/, "");
    const leading = text.match(/^(\d+(?:[.,]\d+)?)(?!\s*(?:порт|porturi|mp\b|мп))\s*(?:шт|ед|м|компл|час(?:а|ов)?|buc|m|ore)?(?=\s|$)/i);
    const quantityMatch = leading ?? text.match(/\s(\d+(?:[.,]\d+)?)\s*(?:шт|ед|м|компл|час(?:а|ов)?|buc|m|ore)$/i);
    const quantity = quantityMatch ? Math.max(0.01, Math.min(999999, Number(quantityMatch[1].replace(",", ".")))) : 1;
    const description = text.slice(leading?.[0].length ?? 0).trim() || fragment;
    const sectionKey = SECTION_RULES.find((rule) => rule.pattern.test(description))?.key ?? "equipment";
    const unit: EstimateUnit = sectionKey === "installation_works" || sectionKey === "commissioning_works" || /работ/i.test(description)
      ? "service" : /кабел|провод|гофр|труб|лоток|cablu|tubulatur/i.test(description) ? "meter" : "pcs";
    return { id: `requirement-${index + 1}`, sectionKey, description: description.slice(0, 500), quantity, unit, resolution: "unresolved", resolvedId: null, resolvedLabel: null };
  });
}

export function countGeneratorResolutions(requirements: readonly GeneratorRequirement[]) {
  return requirements.reduce((counts, requirement) => {
    if (requirement.resolution === "catalog") counts.catalog += 1;
    else if (requirement.resolution === "service") counts.service += 1;
    else if (requirement.resolution === "own_nomenclature") counts.own += 1;
    else if (requirement.resolution === "shared_nomenclature") counts.shared += 1;
    else counts.unresolved += 1;
    return counts;
  }, { catalog: 0, service: 0, own: 0, shared: 0, unresolved: 0 });
}
