import type { OrderProvider } from "../../contracts";
import { IntegrationValidationError } from "../../errors";
import { parseRequiredOneCGuid } from "./one-c-guid";
import { OneCODataClient } from "./one-c-odata-client";
import type { OneCProviderConfig } from "./one-c-provider.config";

type ResolveVat = NonNullable<OrderProvider["resolveSalesOrderVat"]>;
type Row = Record<string, unknown>;
const RATE_LIMIT = 40;
const BATCH_SIZE = 20;

function requireEvidence(condition: unknown, message: string): asserts condition {
  if (!condition) throw new IntegrationValidationError(message);
}

function reference(value: unknown): string {
  const ref = parseRequiredOneCGuid(value);
  requireEvidence(ref, "1C VAT reference is invalid.");
  return ref;
}

function isRow(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function collection(payload: unknown): Row[] {
  requireEvidence(isRow(payload) && Array.isArray(payload.value) && payload.value.every(isRow)
    && !payload["@odata.nextLink"] && !payload["odata.nextLink"],
  "1C VAT response is invalid or incomplete.");
  return payload.value;
}

/** Resolve one order against current 1C data. No cross-order caching or assumed default rate. */
export async function resolveOneCOrderVat(
  config: OneCProviderConfig,
  input: Parameters<ResolveVat>[0],
): ReturnType<ResolveVat> {
  const client = new OneCODataClient(config);
  const reads: Array<() => Promise<void>> = [];
  const products = new Map<string, string>();
  const rateRows: Row[] = [];

  function enqueue(
    resource: string, refs: string[], fields: string, accept: (ref: string, row: Row) => void,
  ) {
    const ids = [...new Set(refs.map(reference))];
    requireEvidence(ids.length, "1C VAT source references are missing.");
    for (let start = 0; start < ids.length; start += BATCH_SIZE) {
      const batch = ids.slice(start, start + BATCH_SIZE);
      reads.push(async () => {
        const result = await client.getLiteralGuidBatch(resource, {
          refs: batch, select: "Ref_Key,DeletionMark," + fields,
        });
        const pending = new Set(batch);
        for (const row of collection(result)) {
          const ref = reference(row.Ref_Key);
          requireEvidence(pending.delete(ref) && row.DeletionMark === false,
            "1C VAT source is unexpected, duplicated or deleted.");
          accept(ref, row);
        }
        requireEvidence(!pending.size, "1C VAT source is incomplete.");
      });
    }
  }

  reads.push(async () => {
    const rows = collection(await client.get("Catalog_СтавкиНДС", {
      $select: "Ref_Key,DeletionMark,Ставка,НеОблагается,Расчетная,ВидСтавкиНДС",
      $top: String(RATE_LIMIT),
    }));
    requireEvidence(rows.length < RATE_LIMIT, "1C VAT rate list may be truncated.");
    rateRows.push(...rows);
  });
  enqueue("Catalog_Организации", [input.organizationRef], "НДСВключатьВСтоимость", (_, row) => {
    requireEvidence(row.НДСВключатьВСтоимость === true, "1C organization VAT policy is unsupported.");
  });
  enqueue("Catalog_ВидыЦен", input.priceTypeRefs, "ЦеныАктуальны,ЦенаВключаетНДС", (_, row) => {
    requireEvidence(row.ЦеныАктуальны === true && row.ЦенаВключаетНДС === true,
      "1C price VAT basis is missing, stale or unsupported.");
  });
  enqueue("Catalog_Номенклатура", input.productRefs, "ВидСтавкиНДС", (ref, row) => {
    const kind = row.ВидСтавкиНДС;
    requireEvidence(typeof kind === "string" && kind.trim(), "1C product VAT kind is missing.");
    products.set(ref, kind);
  });

  // Bound concurrency across all four catalogs, including unusually large carts.
  const queue = reads.values();
  async function worker() {
    for (const read of queue) await read();
  }
  await Promise.all([worker(), worker(), worker()]);

  const rates = new Map<string, { rateRef: string; ratePercent: number }>();
  for (const [product, kind] of products) {
    const matches = rateRows.filter((row) => row.ВидСтавкиНДС === kind
      && row.DeletionMark !== true && row.Расчетная !== true);
    const row = matches[0];
    requireEvidence(matches.length === 1 && row && row.DeletionMark === false && row.Расчетная === false,
      "1C VAT rate is missing or ambiguous.");
    const percent = row.Ставка;
    requireEvidence(row.НеОблагается === false && kind !== "БезНДС"
      && typeof percent === "number" && Number.isFinite(percent) && percent >= 0
      && (kind === "Нулевая") === (percent === 0), "1C VAT rate is invalid or exempt.");
    rates.set(product, { rateRef: reference(row.Ref_Key), ratePercent: percent });
  }
  return { vatIncluded: true, rates };
}
