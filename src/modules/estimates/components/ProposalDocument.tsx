import Image from "next/image";

import { ProductLineThumbnail } from "../../catalog/components/ProductLineThumbnail";
import { effectiveProposalSenderDisplayName, proposalLineNumber, proposalLinePresentation, proposalPresentation, type ProposalPresentation } from "../services/proposal-presentation";
import type { CustomerProposalDto } from "../types";

export function ProposalDocument({ proposal }: { proposal: CustomerProposalDto }) {
  const settings = proposal.settings;
  const presentation = proposalPresentation(proposal);
  const { current, copy, labels, money, number, formatDate, terms } = presentation;
  const senderDisplayName = effectiveProposalSenderDisplayName(proposal);
  return <article lang={presentation.locale} aria-label={`${copy.commercialProposal} ${proposal.estimateNumber}`} className="mx-auto [overflow-wrap:anywhere] print:min-h-[297mm] w-full max-w-[210mm] overflow-hidden bg-white px-4 py-6 text-zinc-800 shadow-sm sm:px-8 sm:py-8" role="document">
    <header className="flex flex-col justify-between gap-3 border-b-2 border-emerald-700 pb-3 sm:flex-row">
      <div className="flex gap-3">{settings.showPartnerLogo && proposal.branding.logoUrl && <Image alt="" className="size-14 object-contain" height={56} referrerPolicy="no-referrer" src={proposal.branding.logoUrl} unoptimized width={56} />}<div><p className="text-xl font-bold text-emerald-800">{senderDisplayName}</p>{proposal.branding.legalName && <p className="mt-1 text-xs text-zinc-500">{proposal.branding.legalName}</p>}<BrandingLines proposal={proposal} responsible={labels.responsible} /></div></div>
      <div className="sm:max-w-[48%] sm:text-right">{settings.showHeadingGreeting !== false && <><h1 className="text-xl font-semibold text-zinc-950">{settings.title}</h1>{settings.introduction && <p className="mt-1 text-[10px] font-normal leading-[1.25] text-zinc-600">{settings.introduction}</p>}</>}<p className={`${settings.showHeadingGreeting === false ? "" : "mt-1.5 "}font-mono text-sm font-semibold`}>{proposal.estimateNumber}</p><dl className="mt-1.5 space-y-0.5 text-xs text-zinc-500"><Meta label={labels.date} value={formatDate(proposal.generatedForDate)} />{proposal.validUntilDate && <Meta label={labels.validUntil} value={formatDate(proposal.validUntilDate)} />}</dl></div>
    </header>
    {presentation.customer.length > 0 && <dl className="flex flex-wrap gap-x-8 gap-y-1 border-b border-zinc-200 py-2 text-sm">
      {presentation.customer.map(({ label, value }) => <div key={label} className="flex min-w-0 items-baseline gap-2">
        <dt className="shrink-0 text-xs text-zinc-500">{label}</dt><dd className="font-semibold">{value}</dd>
      </div>)}
    </dl>}
    <div className="space-y-3 py-3">{presentation.sections.map((section, index) => {
      const showImage = settings.showProductImages && section.lines.some((line) => isProductProposalLine(line) && Boolean(line.imageUrl));
      return <section className="break-inside-auto" key={index}>
        <h2 className="mb-1.5 break-after-avoid text-sm font-semibold text-emerald-800 sm:hidden print:hidden">{section.name}</h2>
        <div className="overflow-hidden"><table className="block w-full border-collapse text-xs sm:table sm:table-fixed print:table">
          <colgroup><col className="w-8" />{showImage && <col className="w-12" />}<col />
            <col className="w-20" />{settings.showUnitPrice && <col className="w-24" />}{settings.showLineDiscount && <col className="w-20" />}<col className="w-24" />
          </colgroup>
          <thead className="hidden bg-emerald-50 text-left text-zinc-700 sm:table-header-group print:table-header-group"><tr><th className="px-2 py-1.5 text-sm font-semibold text-emerald-800" colSpan={showImage ? 3 : 2}>{section.name}</th><th className="w-20 px-2 py-1.5 text-right">{copy.quantity}</th>{settings.showUnitPrice && <th className="w-24 px-2 py-1.5 text-right">{labels.unitPriceShort}</th>}{settings.showLineDiscount && <th className="w-20 px-2 py-1.5 text-right">{labels.discount}</th>}<th className="w-24 px-2 py-1.5 text-right">{labels.amount}</th></tr></thead>
          <tbody className="block sm:table-row-group print:table-row-group">{section.lines.map((line, lineIndex) => <tr className="grid grid-cols-2 gap-x-3 border-b border-zinc-200 py-1.5 align-top sm:table-row sm:py-0 print:table-row" key={`${section.name}-${line.position}`}>
            <td className="hidden px-2 py-2 text-zinc-500 sm:table-cell print:table-cell">{proposalLineNumber(proposal.schemaVersion, lineIndex, line.position)}</td>
            {showImage && <td className="hidden px-1 py-1 sm:table-cell print:table-cell">{isProductProposalLine(line) ? <ProductLineThumbnail imageUrl={line.imageUrl} productName={proposalLineAccessibleLabel(line, settings, labels.image)} size="compact" /> : null}</td>}
            <td className="col-span-2 min-w-0 break-words px-2 py-1 sm:table-cell sm:py-1.5 print:table-cell"><ProposalLineDescription line={line} settings={settings} /></td>
            <td className="px-2 py-1 text-right sm:table-cell sm:py-2 print:table-cell"><MobileLabel>{labels.quantityLong}</MobileLabel>{presentation.quantity(line)}</td>
            {settings.showUnitPrice && <td className="px-2 py-1 text-right sm:table-cell sm:py-2 print:table-cell"><MobileLabel>{copy.unitPrice}</MobileLabel>{money(line.unitPrice)}</td>}
            {settings.showLineDiscount && <td className="px-2 py-1 text-right sm:table-cell sm:py-2 print:table-cell"><MobileLabel>{labels.discount}</MobileLabel>{line.lineDiscountPercent ? `${number(line.lineDiscountPercent)}%` : "—"}</td>}
            <td className="px-2 py-1 text-right font-semibold sm:table-cell sm:py-2 print:table-cell"><MobileLabel>{labels.amount}</MobileLabel>{money(line.lineTotal)}</td>
          </tr>)}</tbody>
        </table></div>
        {settings.showSectionSubtotals && section.lines.length > 0 && <p className="mt-2 break-before-avoid text-right text-sm font-semibold">{presentation.subtotalLabel(section.name)}: {money(section.subtotal)}</p>}
      </section>;
    })}</div>
    {proposal.charges.length > 0 && <section className="border-t border-zinc-200 py-5"><h2 className="font-semibold text-emerald-800">{labels.extras}</h2>{proposal.charges.map((charge) => <div className="mt-2 flex justify-between gap-4 text-sm" key={charge.description}><span>{charge.description}</span><strong>{money(charge.amount)}</strong></div>)}</section>}
    <ProposalTotals proposal={proposal} presentation={presentation} />
    {terms.length > 0 && <section className="mt-4 border-t border-zinc-200 pt-3">
      <h2 className="text-sm font-semibold text-emerald-800">{labels.terms}</h2>
      <dl className="mt-2 space-y-1 text-xs">{terms.map(({ label, text }) =>
        <div className="grid gap-x-3 gap-y-0.5 sm:grid-cols-[9rem_1fr]" key={label}>
          <dt className="font-medium text-zinc-600">{label}</dt><dd className="whitespace-pre-line">{text}</dd>
        </div>)}</dl>
    </section>}
    {current && settings.footerNote && <footer className="mt-3 whitespace-pre-line text-xs text-zinc-500">{settings.footerNote}</footer>}
  </article>;
}

function ProposalLineDescription({ line, settings }: { line: CustomerProposalDto["sections"][number]["lines"][number]; settings: CustomerProposalDto["settings"] }) {
  const presentation = proposalLinePresentation(line, settings);
  const visibleLabel = [presentation.sku, presentation.productName, presentation.description].filter(Boolean).join(" ");
  return <div aria-label={visibleLabel || undefined} title={visibleLabel || undefined}>
    {(presentation.sku || presentation.productName) && <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 leading-[1.15]">{presentation.sku && <span className="text-[9px] font-normal text-zinc-500">{presentation.sku}</span>}{presentation.productName && <span className="text-[11px] font-medium text-zinc-950">{presentation.productName}</span>}</p>}
    {presentation.description && <p className={`${presentation.sku || presentation.productName ? "mt-0.5 " : ""}[text-align:justify] text-[9px] font-normal leading-[1.2] text-zinc-600`}>{presentation.description}</p>}
  </div>;
}

function proposalLineAccessibleLabel(line: CustomerProposalDto["sections"][number]["lines"][number], settings: CustomerProposalDto["settings"], fallback: string): string {
  const presentation = proposalLinePresentation(line, settings);
  return [presentation.sku, presentation.productName, presentation.description].filter(Boolean).join(" ") || fallback;
}

function BrandingLines({ proposal, responsible }: { proposal: CustomerProposalDto; responsible: string }) { const values = [proposal.branding.contactName ? `${responsible}: ${proposal.branding.contactName}` : null, proposal.branding.phone, proposal.branding.email, proposal.branding.address, proposal.branding.fiscalInformation, proposal.branding.website].filter(Boolean); return <div className="mt-2 space-y-0.5 text-xs text-zinc-500">{values.map((value) => <p key={value}>{value}</p>)}</div>; }
function ProposalTotals({ proposal, presentation }: { proposal: CustomerProposalDto; presentation: ProposalPresentation }) {
  const { copy, labels, money, vat } = presentation;
  return <section className="ml-auto w-full max-w-sm break-inside-avoid border-y-2 border-emerald-700 bg-emerald-50 px-4 py-3" aria-label={labels.totals}>
    {proposal.totals.discounts > 0 && <Total label={labels.discounts} value={`− ${money(proposal.totals.discounts)}`} />}
    {proposal.totals.charges > 0 && <Total label={labels.charges} value={money(proposal.totals.charges)} />}
    <Total label={copy.totalWithoutVat} value={money(proposal.totals.totalExcludingVat)} />
    {proposal.settings.showVatBreakdown && vat && <Total label={vat} value={money(proposal.totals.vat)} />}
    <div className="mt-2 flex justify-between gap-4 border-t border-emerald-700 pt-2 text-xl font-bold text-emerald-900"><span>{copy.payable}</span><span>{money(proposal.totals.total)}</span></div>
  </section>;
}
function Total({ label, value }: { label: string; value: string }) { return <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-zinc-600">{label}</span><span className="font-semibold">{value}</span></div>; }
function MobileLabel({ children }: { children: React.ReactNode }) { return <span className="mb-0.5 block text-[10px] font-medium uppercase text-zinc-400 sm:hidden print:hidden">{children}</span>; }
function Meta({ label, value }: { label: string; value: string }) { return <div className="flex justify-between gap-3 sm:justify-end"><dt>{label}</dt><dd className="font-medium text-zinc-700">{value}</dd></div>; }
function isProductProposalLine(line: CustomerProposalDto["sections"][number]["lines"][number]) { return line.lineType === "product" || (!line.lineType && Boolean(line.sku || line.imageUrl)); }
