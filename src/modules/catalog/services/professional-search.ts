/** Presentation only. The unmodified query goes to catalog_search_plan for matching. */
type Chip = { kind: "category" | "brand" | "attribute"; label: string; without: string };

const categories: [string, string[]][] = [
  ["ip (?:camera|камера)|(?:camera|камера) ip", ["ip-камер", "ip камер", "camere ip"]],
  ["camera|камера", ["камер", "camere"]],
  ["hdd|жесткий диск|винчестер|hard disk|disc dur", ["hdd", "жестк", "хранение данных", "stocare"]],
  ["nvr|сетевой видеорегистратор|videoregistrator de retea|network video recorder", ["nvr", "сетевые видеорегистраторы", "videoregistratoare"]],
  ["switch|коммутатор", ["коммутатор", "switch"]],
  ["video intercom|видеодомофон|videointerfon", ["видеодомофон", "videointerfon"]],
  ["power supply|блок питания|sursa de alimentare", ["блоки питания", "surse de alimentare"]],
  ["solar panel|солнечная панель|panou solar", ["солнечн", "panou", "panouri solare"]],
];

const typos: Record<string, string> = {
  камеар: "камера", камреа: "камера", камра: "камера", camra: "camera", camrea: "camera",
  swtich: "switch", swith: "switch", комутатор: "коммутатор", видеорегистатор: "видеорегистратор",
  "hard diks": "hard disk", "disc drur": "disc dur", dahau: "Dahua",
};

function words(pattern: string) {
  return new RegExp("(?<![\\p{L}\\p{N}])(?:" + pattern.replaceAll(" ", "[\\s-]+") + ")(?![\\p{L}\\p{N}])", "giu");
}

function clean(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

export function interpretSearch(raw: string) {
  const query = clean(raw);
  const identifier = /^(?=.*[a-z])(?=.*[0-9])[a-z0-9]+(?:[-/.][a-z0-9]+)+$/i.test(query);
  const corrected = identifier ? query : query.replace(words(Object.keys(typos).join("|")), (word) =>
    typos[word.toLowerCase().replace(/[\s-]+/g, " ")] ?? word);
  const correction = corrected === query ? null : corrected;
  const nearModel = identifier ? query.match(/^([a-z0-9-]*[a-z0-9]{4,})[-/][a-z0-9]+$/i)?.[1] ?? null : null;
  const chips: Chip[] = [];
  let categoryHints: string[] = [];
  // Keep offsets aligned with the original spelling for independently removable chips.
  let rest = query.toLowerCase().replace(/[ăâ]/g, "a").replace(/î/g, "i")
    .replace(/[șş]/g, "s").replace(/[țţ]/g, "t").replace(/ё/g, "е");

  function take(kind: Chip["kind"], pattern: string) {
    const start = chips.length;
    rest = rest.replace(words(pattern), (value: string, index: number) => {
      const end = index + value.length;
      const label = query.slice(index, end).replace(/(\d),(\d)/g, "$1.$2");
      chips.push({ kind, label, without: clean(query.slice(0, index) + " " + query.slice(end)) });
      return " ".repeat(value.length);
    });
    return chips.length > start;
  }

  if (!identifier || /^\d+(?:[.,]\d+)?-(?:mpx?|mm|tb|ch|ports?)$/i.test(query)) {
    for (const [pattern, hints] of categories) {
      if (take("category", pattern)) {
        categoryHints = hints;
        break;
      }
    }
    take("brand", "dahua|hikvision|seagate|western digital|mikrotik|ajax");
    take("attribute", "poe|wi[\\s-]*fi|с солнечной панелью|(?:cu )?panou solar|(?:with )?solar panel|солнечная панель");
    take("attribute", "\\d{1,6}(?:[.,]\\d{1,4})?[\\s-]*(?:mpx?|мп|mm|мм|tb|тб|канал(?:а|ов|ы)?|ch|channels?|canale?|ports?|porturi|порт(?:а|ов|ы)?)");
  }
  const text = clean(Array.from(query, (char, index) => rest[index] === " " ? " " : char).join(""));
  return { chips, text, correction, categoryHints, nearModel };
}
