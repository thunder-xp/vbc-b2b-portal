import { afterEach, describe, expect, it, vi } from "vitest";

import { IntegrationValidationError } from "../../../errors";
import { OneCProvider } from "../one-c-provider";
import { buildOneCCustomerOrderPayload } from "../one-c-order-provider";

function ref(externalId: string) {
  return { providerCode: "one-c", externalId, externalType: "test" };
}

// Synthetic included-tax examples. The rate is a fact of each line, never a fallback.
function fixture(vatRatePercent = 20, vatAmount = 438) {
  return {
    reference: null,
    partnerCompanyReference: ref("11111111-1111-4111-8111-111111111111"),
    contractReference: ref("22222222-2222-4222-8222-222222222222"),
    authorReference: ref("272a1ac4-0194-11eb-8975-000c29cf9dd4"),
    organizationReference: ref("4643d461-aa49-4b70-9486-a59f80ee6af8"),
    priceTypeReference: ref("33333333-3333-4333-8333-333333333333"),
    currencyReference: ref("44444444-4444-4444-8444-444444444444"),
    orderStateReference: ref("acf7b2a1-1a78-11e5-8b0f-00155d010501"),
    salesStructuralUnitReference: ref("6d5affb3-94b3-4377-a8c2-8d07f0450d95"),
    reservationStructuralUnitReference: ref("86197770-0aac-431a-aad6-8e7099029bbb"),
    portalOrderReference: "55555555-5555-4555-8555-555555555555",
    status: "draft",
    currency: "MDL",
    requestedDeliveryDate: "2099-01-10",
    paymentMethod: "cashless" as const,
    plannedPaymentDate: "2099-01-09",
    fulfillmentMethod: "pickup" as const,
    carrierReference: null,
    documentTotal: 2628,
    vatIncluded: true as const,
    vatAmount,
    items: [{
      productReference: ref("66666666-6666-4666-8666-666666666666"),
      sku: "SKU-1",
      name: "Camera",
      quantity: 2,
      unitCode: null,
      price: { amount: 1314, currency: "MDL" },
      characteristicReference: ref("00000000-0000-0000-0000-000000000000"),
      unitReference: ref("a4f770f7-5a4e-435f-a55f-28cb995d36c9"),
      vatRateReference: ref(vatRatePercent === 0
        ? "77777777-7777-4777-8777-777777777777"
        : "88888888-8888-4888-8888-888888888888"),
      vatRatePercent,
      vatAmount,
      lineTotal: 2628,
    }],
    comment: "VAT fixture",
    metadata: null,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("1C customer order VAT integrity", () => {
  it.each([
    [20, 438],
    [8, 194.67],
    [0, 0],
  ])("preserves explicit %i%% VAT without changing the gross order or planned payment", (rate, vat) => {
    const order = fixture(rate, vat);
    const payload = buildOneCCustomerOrderPayload(order);
    expect(payload.Запасы[0]).toMatchObject({
      СтавкаНДС_Key: order.items[0]!.vatRateReference.externalId,
      СуммаНДС: vat,
      Количество: 2,
      Цена: 1314,
      Сумма: 2628,
      Всего: 2628,
    });
    expect(payload.СуммаВключаетНДС).toBe(true);
    expect(payload.СуммаДокумента).toBe(2628);
    expect(payload.ПлатежныйКалендарь).toHaveLength(1);
    expect(payload.ПлатежныйКалендарь[0]?.СуммаОплаты).toBe(2628);
  });

  it.each(["missing line amount", "zero on taxable line", "incorrect document VAT", "missing rate"])(
    "blocks %s before POST",
    async (problem) => {
      const order = fixture();
      const item = order.items[0]!;
      if (problem === "missing line amount") Reflect.deleteProperty(item, "vatAmount");
      if (problem === "zero on taxable line") order.vatAmount = item.vatAmount = 0;
      if (problem === "incorrect document VAT") order.vatAmount += 1;
      if (problem === "missing rate") Reflect.deleteProperty(item, "vatRatePercent");
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 400 }));
      vi.stubGlobal("fetch", fetchMock);
      const provider = new OneCProvider({
        baseUrl: "https://erp.example/odata",
        username: "test",
        password: "test",
        requestTimeoutMs: 1000,
      });
      await expect(provider.orders.exportSalesOrder(order)).rejects.toBeInstanceOf(IntegrationValidationError);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});
