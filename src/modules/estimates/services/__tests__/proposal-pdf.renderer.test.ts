// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import type { CustomerProposalDto } from "../../types";
import { DEFAULT_PROPOSAL_SETTINGS } from "../proposal.service";
import { createDocumentDefinition, loadProposalImages, renderProposalPdf, resolveProposalImageRequestUrl } from "../proposal-pdf.renderer";

vi.mock("server-only", () => ({}));

describe("proposal PDF renderer", () => {
  it.each(["ru", "ro"] as const)("extracts customer details, terms, units and localized metadata from a new %s PDF", async (locale) => {
    const ro = locale === "ro";
    const base = fixture(1);
    const title = ro ? "Ofertă comercială" : "Коммерческое предложение";
    const snapshot = {
      ...base, schemaVersion: "2026-12-13-v7" as const, customerName: "Client SRL", projectName: "Office",
      settings: { ...DEFAULT_PROPOSAL_SETTINGS, locale, title, introduction: "", showTerms: true,
        paymentTerms: ro ? "La livrare" : "При поставке", warrantyTerms: "", internalNote: "private" },
      branding: { ...base.branding, companyName: "Partner SRL", contractId: "private" },
      sections: [{
        name: ro ? "Echipamente" : "Оборудование", subtotal: 100,
        lines: [{ ...base.sections[0].lines[0], description: "IP67", unitLabel: ro ? "buc." : "шт.", sourceUnitPrice: "private", exactStock: "private" }],
      }],
    };
    const definition = createDocumentDefinition(snapshot);
    expect(definition.info).toMatchObject({ title: `${title} ${base.estimateNumber}`, author: "Partner SRL", subject: title });
    expect(JSON.stringify(definition)).not.toContain("private");
    const { bytes } = await renderProposalPdf(snapshot);
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const content = await (await pdf.getPage(1)).getTextContent();
    const text = content.items.map((item) => "str" in item ? item.str : "").join(" ").replace(/\s+/g, " ").replace(/-\s+/g, "-");
    for (const expected of [title, "Client SRL", "Office", "Dahua DHI-ARA11", "IP67", snapshot.settings.paymentTerms,
      ro ? "1 buc." : "1 шт.", ro ? "De achitat" : "К оплате", ro ? "Total fără TVA" : "Итого без НДС"]) expect(text).toContain(expected);
    expect(text).not.toMatch(ro ? /[а-яё]|Garanție|private/iu : /Condiții|Garanție|Гарантия|private/iu);
    const info = (await pdf.getMetadata()).info;
    expect(info).toMatchObject({ Title: `${title} ${base.estimateNumber}`, Author: "Partner SRL", Subject: title });
    expect(JSON.stringify(info)).not.toContain("private");
  }, 20_000);
  it("uses the same sender override as preview and keeps the responsible contact separate", () => {
    const value = fixture(1);
    const definition = JSON.stringify(createDocumentDefinition({ ...value, settings: { ...value.settings, senderDisplayName: "XVISION" } }));
    expect(definition).toContain('"text":"XVISION","fontSize":14');
    expect(definition).toContain("Ответственный: Ivan Partner");
    expect(definition).not.toContain('"text":"Партнёр SRL","fontSize":14');

    const fallback = JSON.stringify(createDocumentDefinition({ ...value, settings: { ...value.settings, senderDisplayName: "" } }));
    expect(fallback).toContain('"text":"Партнёр SRL","fontSize":14');
    expect(fallback.match(/Партнёр SRL/g)).toHaveLength(2);
  });
  it("keeps SKU and product name in the description block without dedicated code or unit columns", () => {
    const current = JSON.stringify(createDocumentDefinition({ ...fixture(1), schemaVersion: "2026-08-12-v4" }));
    const historical = JSON.stringify(createDocumentDefinition({ ...fixture(1), schemaVersion: "2026-08-08-v2" }));
    expect(current).not.toContain("Код / модель");
    expect(current).toContain('"text":"SKU-1"');
    expect(current).toContain('"text":"Dahua DHI-ARA11"');
    expect(current.indexOf('"text":"SKU-1"')).toBeLessThan(current.indexOf('"text":"Dahua DHI-ARA11"'));
    expect(current).not.toContain('"text":"Ед."');
    expect(current).not.toContain('"text":"шт."');
    expect(historical).not.toContain("Код / модель");
  });
  it.each([
    ["showSku", "SKU-1"],
    ["showProductName", "Dahua DHI-ARA11"],
    ["showDescription", "Камера видеонаблюдения 1"],
    ["showHeadingGreeting", DEFAULT_PROPOSAL_SETTINGS.introduction],
  ] as const)("removes %s content from the PDF definition", (setting, text) => {
    const value = fixture(1);
    const definition = JSON.stringify(createDocumentDefinition({ ...value, settings: { ...value.settings, [setting]: false } }));
    expect(definition).not.toContain(text);
  });

  it("keeps PDF option combinations structurally aligned with preview semantics", () => {
    const value = fixture(1);
    const onlyName = JSON.stringify(createDocumentDefinition({ ...value, settings: { ...value.settings, showSku: false, showDescription: false } }));
    expect(onlyName).toContain("Dahua DHI-ARA11");
    expect(onlyName).not.toContain("SKU-1");
    expect(onlyName).not.toContain("Камера видеонаблюдения 1");

    const noIdentity = JSON.stringify(createDocumentDefinition({ ...value, settings: { ...value.settings, showSku: false, showProductName: false, showDescription: false, showProductImages: false } }));
    expect(noIdentity).not.toContain("SKU-1");
    expect(noIdentity).not.toContain("Dahua DHI-ARA11");
    expect(noIdentity).not.toContain("Камера видеонаблюдения 1");
    expect(noIdentity).toContain('"stack":[{"text":""}]');
  });

  it("removes all ten disabled display options from the PDF definition", () => {
    const value = fixture(1);
    const logoUrl = "partner-logo";
    const imageUrl = "product-image";
    const proposal = {
      ...value,
      settings: {
        ...value.settings,
        showProductImages: false,
        showSku: false,
        showProductName: false,
        showDescription: false,
        showUnitPrice: false,
        showLineDiscount: false,
        showSectionSubtotals: false,
        showVatBreakdown: false,
        showPartnerLogo: false,
        showHeadingGreeting: false,
      },
      branding: { ...value.branding, logoUrl },
      sections: [{ ...value.sections[0], lines: [{ ...value.sections[0].lines[0], imageUrl }] }],
    };
    const definition = JSON.stringify(createDocumentDefinition(proposal, new Map([
      [logoUrl, "data:image/png;base64,LOGO"],
      [imageUrl, "data:image/png;base64,PRODUCT"],
    ])));

    for (const hiddenText of [
      "data:image/png;base64,LOGO",
      "data:image/png;base64,PRODUCT",
      "SKU-1",
      "Dahua DHI-ARA11",
      "Камера видеонаблюдения 1",
      DEFAULT_PROPOSAL_SETTINGS.introduction,
      "Цена за ед.",
      "Скидка",
      "Итого за оборудование",
      "НДС (20%)",
    ]) expect(definition).not.toContain(hiddenText);
    expect(definition).not.toContain('"style":"title"');
  });

  it("renders valid compact PDFs for each newly governed option disabled", async () => {
    for (const setting of ["showSku", "showProductName", "showDescription", "showHeadingGreeting"] as const) {
      const value = fixture(3);
      const rendered = await renderProposalPdf({ ...value, settings: { ...value.settings, [setting]: false } });
      if (process.env.WRITE_PROPOSAL_PDF_FIXTURE) {
        mkdirSync("tmp/pdfs", { recursive: true });
        writeFileSync(`tmp/pdfs/proposal-${setting}-off.pdf`, rendered.bytes);
      }
      expect(rendered.bytes.byteLength).toBeGreaterThan(1_000);
      expect(rendered.pageCount).toBeGreaterThanOrEqual(1);
    }
  }, 20_000);

  it("uses compact hierarchical typography and justified descriptions", () => {
    const definition = JSON.stringify(createDocumentDefinition(fixture(1)));
    expect(definition).toContain('"fontSize":6.4,"bold":false,"color":"#71717a"');
    expect(definition).toContain('"fontSize":7.4,"bold":false,"color":"#18181b"');
    expect(definition).toContain('"fontSize":6.2,"bold":false,"color":"#52525b","lineHeight":1.02,"alignment":"justify"');
  });
  it("matches HTML semantics by restarting new-snapshot numbering per section", () => {
    const base = fixture(1);
    const line = base.sections[0].lines[0];
    const proposal = { ...base, schemaVersion: "2026-08-12-v4" as const, sections: [
      { name: "Оборудование", subtotal: 100, lines: [{ ...line, position: 7 }] },
      { name: "Материалы", subtotal: 100, lines: [{ ...line, position: 8, description: "Кабель" }] },
    ] };
    const tables: Array<{ body: Array<Array<{ text?: string }>> }> = [];
    const visit = (value: unknown): void => {
      if (!value || typeof value !== "object") return;
      const record = value as Record<string, unknown>;
      if (record.table && typeof record.table === "object") {
        const table = record.table as { body?: Array<Array<{ text?: string }>> };
        if (table.body?.[0]?.some((cell) => cell.text === "Кол-во")) tables.push(table as { body: Array<Array<{ text?: string }>> });
      }
      Object.values(record).forEach(visit);
    };
    visit(createDocumentDefinition(proposal));
    expect(tables.map((table) => table.body[1][0].text)).toEqual(["1", "1"]);
  });
  it("renders extractable Cyrillic and Romanian text with repeated multipage content", async () => {
    const proposal = fixture(100);
    const rendered = await renderProposalPdf(proposal);
    if (process.env.WRITE_PROPOSAL_PDF_FIXTURE) { mkdirSync("tmp/pdfs", { recursive: true }); writeFileSync("tmp/pdfs/proposal-100.pdf", rendered.bytes); }
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs") as unknown as { getDocument(input: { data: Uint8Array }): { promise: Promise<{ numPages: number; getPage(page: number): Promise<{ getTextContent(): Promise<{ items: Array<{ str?: string }> }> }> }> } };
    const pdf = await pdfjs.getDocument({ data: rendered.bytes }).promise;
    const texts: string[] = [];
    for (let page = 1; page <= pdf.numPages; page++) { const content = await (await pdf.getPage(page)).getTextContent(); texts.push(content.items.map((item: { str?: string }) => item.str ?? "").join(" ")); }
    const text = texts.join(" ").replace(/\s+/g, " ").replace(/-\s+/g, "-");
    expect(pdf.numPages).toBeGreaterThan(1);
    expect(text).toContain("Коммерческое предложение");
    expect(text).not.toContain("Condiții de livrare");
    expect(text).not.toContain("Условия предложения");
    expect(text).toContain("Оборудование");
    expect(text).not.toContain("Клиент SRL");
    expect(text).not.toContain("Объект");
    expect(text).toContain("SKU-1 Dahua DHI-ARA11");
    expect(text).not.toContain("шт.");
    expect(text).toContain("Итого за оборудование");
    expect(text).toContain("Итого без НДС");
    expect(text).toContain("НДС (20%)");
    expect(text).toContain("К оплате");
    expect(text).toContain("Действительно до: 30 июля 2026 г.");
    expect(text).toContain("Ответственный: Ivan Partner");
    expect(text).not.toContain("НДС: начисляется отдельно, 20%");
  }, 30_000);

  it("paginates small, medium, and large proposals within the server budget", async () => {
    for (const count of [3, 20, 40, 100]) {
      const started = performance.now();
      const rendered = await renderProposalPdf(fixture(count));
      if (process.env.BENCHMARK_PROPOSAL_PDF) console.info({ lineCount: count, durationMs: Number((performance.now() - started).toFixed(1)), pageCount: rendered.pageCount, bytes: rendered.bytes.byteLength });
      if (process.env.WRITE_PROPOSAL_PDF_FIXTURE) { mkdirSync("tmp/pdfs", { recursive: true }); writeFileSync(`tmp/pdfs/proposal-${count}.pdf`, rendered.bytes); }
      expect(rendered.bytes.byteLength).toBeGreaterThan(1_000);
      expect(rendered.pageCount).toBeGreaterThanOrEqual(1);
      expect(performance.now() - started).toBeLessThan(15_000);
    }
  }, 45_000);

  it("benchmarks bounded image preparation across proposal sizes", async () => {
    vi.stubEnv("PUBLIC_APP_URL", "https://www.nsd.md");
    const { default: sharp } = await import("sharp");
    const jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#d4d4d8" } }).jpeg({ quality: 70 }).toBuffer();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(jpeg, { status: 200, headers: { "content-type": "image/jpeg", "content-length": String(jpeg.byteLength) } }));

    for (const count of [3, 20, 40, 100]) {
      const base = fixture(count);
      const proposal = { ...base, sections: [{ ...base.sections[0], lines: base.sections[0].lines.map((line, index) => ({ ...line, imageUrl: `https://firebasestorage.googleapis.com/v0/b/novotech-systems-5449b.appspot.com/o/products%2Fbenchmark-${index}.jpg?alt=media` })) }] };
      const rendered = await renderProposalPdf(proposal);
      if (process.env.BENCHMARK_PROPOSAL_PDF) console.info({ lineCount: count, imageCount: rendered.performance.loadedImageCount, imageResolutionMs: rendered.performance.stageMs.imageIdentityResolution, imagePreparationMs: rendered.performance.stageMs.imagePreparation, rendererMs: rendered.performance.stageMs.pdfRendererAndImageEmbedding, pageCount: rendered.pageCount, bytes: rendered.bytes.byteLength });
      expect(rendered.performance.loadedImageCount).toBe(Math.min(count, 60));
      expect(rendered.performance.imageRequestCount).toBe(Math.min(count, 60));
      expect(rendered.performance.failedImageCount).toBe(0);
    }

    expect(fetchMock).toHaveBeenCalledTimes(3 + 20 + 40 + 60);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }, 30_000);

  it("uses the image column only when an approved product image is available", async () => {
    const proposal = fixture(1);
    const definition = JSON.stringify(createDocumentDefinition(proposal, new Map([["image", "data:image/png;base64,AA=="]])));
    const withImage = { ...proposal, sections: [{ ...proposal.sections[0], lines: [{ ...proposal.sections[0].lines[0], imageUrl: "image" }] }] };
    const imageDefinition = JSON.stringify(createDocumentDefinition(withImage, new Map([["image", "data:image/png;base64,AA=="]])));
    expect(imageDefinition.indexOf('"image":"data:image/png')).toBeLessThan(imageDefinition.indexOf("Камера видеонаблюдения 1"));
    expect(definition).not.toContain('"widths":[14,28,"*"');
    expect(imageDefinition).toContain('"widths":[14,28,"*"');
    expect(definition).toContain('"dontBreakRows":true');
    await expect(renderProposalPdf(proposal)).resolves.toEqual(expect.objectContaining({ pageCount: expect.any(Number) }));
  });

  it("keeps service rows image-free in a mixed proposal", () => {
    const base = fixture(1);
    const product = { ...base.sections[0].lines[0], imageUrl: "product-image" };
    const service = { ...product, position: 2, lineType: "service" as const, sku: null, imageUrl: null, description: "Монтаж" };
    const proposal = { ...base, sections: [{ ...base.sections[0], lines: [product, service] }] };
    const definition = JSON.stringify(createDocumentDefinition(proposal, new Map([["product-image", "data:image/png;base64,AA=="]])));

    expect(definition.match(/data:image\/png/g)).toHaveLength(1);
    expect(definition).toContain("Монтаж");
  });

  it("omits commercial terms and keeps customer-facing line rows intact", () => {
    const definition = JSON.stringify(createDocumentDefinition(fixture(1)));
    expect(definition).toContain('"dontBreakRows":true');
    expect(definition).not.toContain("Условия предложения");
    expect(definition).not.toContain("Condiții de livrare");
  });

  it("keeps section totals in the table and final blocks unbreakable", () => {
    const definition = createDocumentDefinition(fixture(40)) as unknown as { content: Array<Record<string, unknown>> };
    const serialized = JSON.stringify(definition);

    expect(serialized).toContain('"headerRows":1');
    expect(serialized).toContain('"text":"Итого за оборудование"');
    expect(serialized).toContain('"text":"К оплате"');
    expect(serialized).toContain('"text":"Ответственный: Ivan Partner"');
    expect(serialized.match(/"unbreakable":true/g)).toHaveLength(1);
    expect(serialized).toContain('"colSpan":2');
  });

  it("does not create section totals for empty sections", () => {
    const value = fixture(1);
    const definition = JSON.stringify(createDocumentDefinition({ ...value, sections: [{ name: "Монтажные работы", subtotal: 0, lines: [] }] }));
    expect(definition).not.toContain("Итого за монтажные работы");
  });

  it("deduplicates repeated approved image downloads and rejects unapproved origins", async () => {
    vi.stubEnv("PUBLIC_APP_URL", "https://www.nsd.md");
    const image = "https://firebasestorage.googleapis.com/v0/b/novotech-systems-5449b.appspot.com/o/products%2Fcamera_thumb.jpg?alt=media";
    const response = new Response(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), { status: 200, headers: { "content-type": "image/jpeg", "content-length": "4" } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    const base = fixture(30);
    const proposal = { ...base, sections: [{ ...base.sections[0], lines: base.sections[0].lines.map((line) => ({ ...line, imageUrl: image })) }] };

    const images = await loadProposalImages(proposal);

    expect(images.has(image)).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0][0])).toContain("https://www.nsd.md/_next/image?");
    expect(resolveProposalImageRequestUrl("https://attacker.example/image.jpg")).toBeNull();
    fetchMock.mockClear();
    const rejected = { ...base, sections: [{ ...base.sections[0], lines: [{ ...base.sections[0].lines[0], imageUrl: "https://attacker.example/image.jpg" }] }] };
    await expect(loadProposalImages(rejected)).resolves.toEqual(new Map());
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
    vi.unstubAllEnvs();
  });

  it("converts a governed WebP company asset for PDF compatibility", async () => {
    vi.stubEnv("PUBLIC_APP_URL", "https://www.nsd.md");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    const { default: sharp } = await import("sharp");
    const webp = await sharp({ create: { width: 2, height: 2, channels: 4, background: "#15803d" } }).webp().toBuffer();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(webp, { status: 200, headers: { "content-type": "image/webp", "content-length": String(webp.byteLength) } }));
    const base = fixture(1);
    const logoUrl = "https://project.supabase.co/storage/v1/render/image/public/company-logos/company/logo.webp";

    const logoOnly = { ...base, settings: { ...base.settings, showProductImages: false }, branding: { ...base.branding, logoUrl } };
    const images = await loadProposalImages(logoOnly);

    expect(images.get(logoUrl)).toMatch(/^data:image\/png;base64,/);
    expect((await renderProposalPdf(logoOnly)).performance.loadedImageCount).toBe(1);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("omits an unavailable image after the bounded timeout", async () => {
    vi.stubEnv("PUBLIC_APP_URL", "https://www.nsd.md");
    const image = "https://firebasestorage.googleapis.com/v0/b/novotech-systems-5449b.appspot.com/o/products%2Fslow.jpg?alt=media";
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    const base = fixture(1);
    const proposal = { ...base, sections: [{ ...base.sections[0], lines: [{ ...base.sections[0].lines[0], imageUrl: image }] }] };

    await expect(loadProposalImages(proposal, { timeoutMs: 10 })).resolves.toEqual(new Map());

    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
});

function fixture(lineCount: number): CustomerProposalDto { return { schemaVersion: "2026-09-15-v6", estimateNumber: "KP-2026-000001", generatedForDate: "2026-07-16", validUntilDate: "2026-07-30", customerName: "Клиент SRL", projectName: "Объект", currencyCode: "USD", vatMode: "separate", vatRatePercent: 20, settings: { ...DEFAULT_PROPOSAL_SETTINGS, deliveryTerms: "Condiții de livrare" }, branding: { companyName: "Партнёр SRL", legalName: null, contactName: "Ivan Partner", phone: null, email: null, website: null, fiscalInformation: null, address: null, logoUrl: null }, sections: [{ name: "Оборудование", subtotal: lineCount * 100, lines: Array.from({ length: lineCount }, (_, index) => ({ position: index + 1, lineType: "product", description: `Камера видеонаблюдения ${index + 1}`, sku: `SKU-${index + 1}`, productName: index === 0 ? "Dahua DHI-ARA11" : `Dahua Model ${index + 1}`, imageUrl: null, quantity: 1, unitLabel: "шт.", unitPrice: 100, lineDiscountPercent: 0, lineTotal: 100 })) }], charges: [], totals: { subtotal: lineCount * 100, discounts: 0, charges: 0, totalExcludingVat: lineCount * 100, vat: 0, total: lineCount * 100 } }; }
