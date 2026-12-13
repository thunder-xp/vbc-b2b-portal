import { getEstimatesCopy } from "../../partner-locale/estimates-copy";
import { partnerLocaleTag, type PartnerLocale } from "../../partner-locale/locale";
import { getProposalDocumentCopy, PROPOSAL_TERM_FIELDS } from "../../partner-locale/proposal-document-copy";
import type { CustomerProposalDto } from "../types";

const MAX_VISIBLE_DESCRIPTION_LENGTH = 220;
export const CURRENT_PROPOSAL_SCHEMA = "2026-12-13-v7";

export function proposalLocale(proposal: CustomerProposalDto): PartnerLocale {
  return proposal.schemaVersion === CURRENT_PROPOSAL_SCHEMA && proposal.settings.locale === "ro" ? "ro" : "ru";
}

export function proposalDeliveryDefaults(proposal: CustomerProposalDto) {
  const locale = proposalLocale(proposal);
  const copy = getEstimatesCopy(locale);
  return {
    locale: proposal.schemaVersion === CURRENT_PROPOSAL_SCHEMA ? locale : undefined,
    recipientName: proposal.customerName ?? "",
    subject: `${copy.commercialProposal} ${proposal.estimateNumber}`,
    message: proposal.projectName ? `${copy.project}: ${proposal.projectName}` : "",
  };
}

/** Web and PDF use the same snapshot. A viewer's language never reinterprets a sent document. */
export function proposalPresentation(proposal: CustomerProposalDto) {
  const current = proposal.schemaVersion === CURRENT_PROPOSAL_SCHEMA;
  const locale = proposalLocale(proposal);
  const tag = partnerLocaleTag(locale);
  const copy = getEstimatesCopy(locale);
  const labels = getProposalDocumentCopy(locale);
  const money = new Intl.NumberFormat(tag, { style: "currency", currency: proposal.currencyCode, minimumFractionDigits: 2 }).format;
  const number = new Intl.NumberFormat(tag, { maximumFractionDigits: 3 }).format;
  const date = new Intl.DateTimeFormat(tag, { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
  const rate = proposal.vatRatePercent ? ` (${number(proposal.vatRatePercent)}%)` : "";
  const vat = proposal.vatMode === "included" ? labels.vatIncluded + rate : proposal.vatMode === "separate" ? copy.vat + rate : null;
  const customer = current ? [
    { label: copy.customer, value: proposal.customerName },
    { label: copy.project, value: proposal.projectName },
  ].filter((row) => row.value) : [];
  const terms = current && proposal.settings.showTerms ? PROPOSAL_TERM_FIELDS.flatMap((field) => {
    const text = proposal.settings[field]?.trim();
    return text ? [{ label: labels[field], text }] : [];
  }) : [];
  return {
    current, locale, copy, labels, money, number, vat, customer, terms,
    formatDate: (value: string) => date.format(new Date(`${value}T00:00:00Z`)),
    subtotalLabel: (name: string) => `${copy.subtotal} ${name.trim().toLocaleLowerCase(tag)}`,
    quantity: (line: CustomerProposalDto["sections"][number]["lines"][number]) =>
      current && line.unitLabel ? `${number(line.quantity)} ${line.unitLabel}` : number(line.quantity),
    sections: current ? proposal.sections.filter((section) => section.lines.length) : proposal.sections,
  };
}

export type ProposalPresentation = ReturnType<typeof proposalPresentation>;

export function effectiveProposalSenderDisplayName(proposal: CustomerProposalDto): string {
  return proposal.settings.senderDisplayName?.trim() || proposal.branding.companyName;
}

export function conciseProposalDescription(value: string): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= MAX_VISIBLE_DESCRIPTION_LENGTH) return normalized;

  const candidate = normalized.slice(0, MAX_VISIBLE_DESCRIPTION_LENGTH + 1);
  const boundary = candidate.lastIndexOf(" ");
  return `${candidate.slice(0, boundary > 160 ? boundary : MAX_VISIBLE_DESCRIPTION_LENGTH).trimEnd()}…`;
}

export function proposalLinePresentation(
  line: CustomerProposalDto["sections"][number]["lines"][number],
  settings?: CustomerProposalDto["settings"],
): { sku: string | null; productName: string | null; description: string | null } {
  const sku = line.sku?.trim();
  const productName = line.productName?.trim();
  const description = conciseProposalDescription(line.description);
  const visibleSku = settings?.showSku === false ? null : sku ? (/^sku(?:\s|-)/i.test(sku) ? sku : `SKU ${sku}`) : null;
  const visibleProductName = settings?.showProductName === false ? null : productName || null;
  const visibleDescription = settings?.showDescription === false ? null : description || null;

  return {
    sku: visibleSku,
    productName: visibleProductName,
    description: visibleDescription && visibleDescription.toLocaleLowerCase("ru-RU") !== visibleProductName?.toLocaleLowerCase("ru-RU")
      ? visibleDescription
      : null,
  };
}

export function proposalLineNumber(
  schemaVersion: CustomerProposalDto["schemaVersion"],
  sectionIndex: number,
  persistedPosition: number,
): number {
  return schemaVersion === "2026-08-12-v4" || schemaVersion === "2026-09-14-v5" || schemaVersion === "2026-09-15-v6" || schemaVersion === CURRENT_PROPOSAL_SCHEMA ? sectionIndex + 1 : persistedPosition;
}
