import type { ProposalSettings } from "../estimates/types";
import { definePartnerCopy } from "./define-copy";
import type { PartnerLocale } from "./locale";

export const getProposalDocumentCopy = definePartnerCopy({
  language: "Язык предложения",
  responsible: "Ответственный",
  date: "Дата",
  validUntil: "Действительно до",
  image: "Изображение товара",
  quantityLong: "Количество",
  unitPriceShort: "Цена за ед.",
  discount: "Скидка",
  amount: "Сумма",
  extras: "Дополнительные работы и услуги",
  charges: "Дополнительные услуги",
  discounts: "Скидки",
  totals: "Итоги предложения",
  vatIncluded: "В том числе НДС",
  terms: "Условия предложения",
  deliveryTerms: "Условия поставки",
  paymentTerms: "Условия оплаты",
  installationNotes: "Условия монтажа",
  warrantyTerms: "Гарантия",
  exclusions: "Не входит в стоимость",
  customerNote: "Примечание для заказчика",
  termsHint: "Заполненные поля увидит заказчик. Укажите только подтверждённые условия.",
}, {
  language: "Limba ofertei",
  responsible: "Persoană de contact",
  date: "Data",
  validUntil: "Valabilă până la",
  image: "Imaginea produsului",
  quantityLong: "Cantitate",
  unitPriceShort: "Preț unitar",
  discount: "Reducere",
  amount: "Sumă",
  extras: "Lucrări și servicii suplimentare",
  charges: "Servicii suplimentare",
  discounts: "Reduceri",
  totals: "Totaluri ofertă",
  vatIncluded: "Inclusiv TVA",
  terms: "Condițiile ofertei",
  deliveryTerms: "Condiții de livrare",
  paymentTerms: "Condiții de plată",
  installationNotes: "Condiții de instalare",
  warrantyTerms: "Garanție",
  exclusions: "Nu sunt incluse în preț",
  customerNote: "Notă pentru client",
  termsHint: "Clientul va vedea câmpurile completate. Includeți doar condițiile confirmate.",
});

export const PROPOSAL_TERM_FIELDS = [
  "deliveryTerms", "paymentTerms", "installationNotes", "warrantyTerms", "exclusions", "customerNote",
] as const;

// Only exact system template phrases may switch languages. Partner text, SKUs and models are never translated.
const systemPhrases = [
  ["Коммерческое предложение", "Ofertă comercială"],
  ["Предлагаем решение для вашего проекта на следующих условиях.", "Vă propunem următoarea soluție pentru proiectul dumneavoastră."],
  ["Поставка оборудования", "Furnizare de echipamente"],
  ["Предлагаем поставку оборудования для вашего проекта.", "Vă propunem furnizarea echipamentelor pentru proiectul dumneavoastră."],
  ["Оборудование и монтаж", "Echipamente și instalare"],
  ["Предлагаем комплекс поставки оборудования и монтажных работ.", "Vă propunem furnizarea și instalarea echipamentelor."],
  ["Комплексное решение", "Soluție integrată"],
  ["Предлагаем комплексное техническое решение для объекта.", "Vă propunem o soluție tehnică integrată pentru obiectivul dumneavoastră."],
  ["Сервисное предложение", "Ofertă de servicii"],
  ["Предлагаем профессиональные работы и сервисное сопровождение.", "Vă propunem lucrări profesionale și servicii de asistență."],
];

export function proposalTemplatePhrase(value: string, locale: PartnerLocale): string {
  const match = systemPhrases.find((pair) => pair.includes(value));
  return match ? match[locale === "ro" ? 1 : 0] : value;
}

export function localizeProposalSettings(settings: ProposalSettings, locale: PartnerLocale): ProposalSettings {
  return {
    ...settings,
    locale,
    title: proposalTemplatePhrase(settings.title, locale),
    introduction: proposalTemplatePhrase(settings.introduction, locale),
  };
}
