import { describe, expect, it } from "vitest";
import { interpretSearch } from "../professional-search";

describe("catalog query presentation", () => {
  it("removes one interpreted condition without erasing the remaining original text", () => {
    const result = interpretSearch("Dahua Cameră IP 4MP 2,8 mm albastră");
    expect(result.text).toBe("albastră");
    expect(result.chips).toEqual([
      { kind: "category", label: "Cameră IP", without: "Dahua 4MP 2,8 mm albastră" },
      { kind: "brand", label: "Dahua", without: "Cameră IP 4MP 2,8 mm albastră" },
      { kind: "attribute", label: "4MP", without: "Dahua Cameră IP 2,8 mm albastră" },
      { kind: "attribute", label: "2.8 mm", without: "Dahua Cameră IP 4MP albastră" },
    ]);
  });

  it("does not silently turn a model or an unknown unit into a constraint", () => {
    for (const input of ["IPC-4MP-POE", "160016", "160017", "camra-4321", "12345QW", "x4mp"]) {
      expect(interpretSearch(input)).toMatchObject({ chips: [], text: input, correction: null });
    }
    expect(interpretSearch("160017").nearModel).toBeNull();
    expect(interpretSearch("DH-IPC-HFW2441T-XZZ").nearModel).toBe("DH-IPC-HFW2441T");
  });

  it.each([
    ["Switch PoE 8 porturi", "8 porturi"],
    ["Камера Wi-Fi с солнечной панелью", "с солнечной панелью"],
    ["Жёсткий диск 4 ТБ", "4 ТБ"],
    ["NVR 16 каналов", "16 каналов"],
    ["IP-камера PoE 4МП", "4МП"],
  ])("recognizes only the named conditions in %s", (query, label) => {
    const parsed = interpretSearch(query);
    expect(parsed.text).toEqual("");
    expect(parsed.chips.find((chip) => chip.label === label)?.kind).toBe("attribute");
    expect(parsed.categoryHints.length).toBeGreaterThan(0);
  });

  it("limits corrections to known misspellings at word boundaries", () => {
    expect(interpretSearch("camra IP 4 MP").correction).toEqual("camera IP 4 MP");
    expect(interpretSearch("SWTICH PoE").correction).toEqual("switch PoE");
    expect(interpretSearch("excамра").correction).toBeNull();
  });
});
