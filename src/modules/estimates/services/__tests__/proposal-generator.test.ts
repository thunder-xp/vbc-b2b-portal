import { describe, expect, it } from "vitest";

import { GENERATOR_SECTIONS, countGeneratorResolutions, generateRequirements } from "../proposal-generator";
import { getProposalGeneratorCopy } from "../../../partner-locale/proposal-generator-copy";

describe("proposal generator deterministic extraction", () => {
  it.each(["ru", "ro"] as const)("extracts editable intercom and PoE needs without unverified matches in %s", (locale) => {
    const copy = getProposalGeneratorCopy(locale);
    for (const [description, secondSection] of [[copy.intercomExample, "equipment"], [copy.networkExample, "installation_materials"]]) {
      const needs = generateRequirements(description);
      expect(needs.map((item) => item.sectionKey)).toEqual(["equipment", secondSection, "installation_works", "commissioning_works"]);
      expect(needs.slice(-2).every((item) => item.unit === "service")).toBe(true);
      expect(needs.every((item) => item.resolution === "unresolved" && !item.resolvedId && item.sellingUnitPrice == null)).toBe(true);
    }
  });

  it("does not mistake model numbers, megapixels or PoE ports for quantities", () => {
    const needs = generateRequirements("1 монитор; 2 buc. camere IP; 12,5 m cablu UTP; Switch PoE 16 porturi; 4 Мп камера; 8 портов PoE; кабель 25 м");
    expect(needs.map((line) => line.quantity)).toEqual([1, 2, 12.5, 1, 1, 1, 25]);
    expect(needs[0].description).toBe("монитор");
    expect(needs[1].description).toBe("camere IP");
    expect(needs[2]).toMatchObject({ description: "cablu UTP", unit: "meter" });
  });
  it("uses the four canonical sections without inventing commercial identity", () => {
    expect(GENERATOR_SECTIONS.map((section) => section.key)).toEqual(["equipment", "installation_materials", "installation_works", "commissioning_works"]);
    const result = generateRequirements("12 камер внутри, 4 камеры снаружи, кабель 200 м, монтаж камер, настройка системы");
    expect(result).toHaveLength(5);
    expect(result[0]).toMatchObject({ quantity: 12, sectionKey: "equipment", resolution: "unresolved", resolvedId: null });
    expect(result.find((line) => line.description.includes("кабель"))).toMatchObject({ sectionKey: "installation_materials", unit: "meter" });
    expect(result.find((line) => line.description.includes("монтаж"))).toMatchObject({ sectionKey: "installation_works" });
    expect(result.find((line) => line.description.includes("настройка"))).toMatchObject({ sectionKey: "commissioning_works" });
    expect(result.every((line) => line.resolvedLabel === null)).toBe(true);
  });

  it("bounds requirement count and reports resolution facts", () => {
    const result = generateRequirements(Array.from({ length: 40 }, (_, index) => `позиция ${index + 1}`).join(","));
    expect(result).toHaveLength(30);
    result[0].resolution = "catalog";
    result[1].resolution = "own_nomenclature";
    result[2].resolution = "shared_nomenclature";
    expect(countGeneratorResolutions(result)).toEqual({
      catalog: 1,
      service: 0,
      own: 1,
      shared: 1,
      unresolved: 27,
    });
  });
});
