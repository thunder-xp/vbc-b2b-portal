import type { Metadata } from "next";
import { after } from "next/server";
import { cache } from "react";

import { ProposalDocument } from "@/src/modules/estimates/components/ProposalDocument";
import { PublicProposalResponse } from "@/src/modules/estimates/components/PublicProposalResponse";
import { createProposalDeliveryService } from "@/src/modules/estimates/actions/service-factory";
import { effectiveProposalSenderDisplayName } from "@/src/modules/estimates/services/proposal-presentation";
import { getEstimatesCopy } from "@/src/modules/partner-locale/estimates-copy";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const delivery = await loadProposal((await params).token);
  const title = getEstimatesCopy(delivery?.locale ?? "ru").commercialProposal;
  return {
    title: { absolute: title },
    description: title,
    openGraph: { title, description: title },
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function PublicProposalPage({ params }: Props) {
  const { token } = await params;
  const delivery = await loadProposal(token);
  if (!delivery) {
    return <main className="grid min-h-screen place-items-center bg-zinc-100 p-6"><section className="max-w-lg bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-semibold">Предложение недоступно</h1><p className="mt-3 text-sm leading-6 text-zinc-600">Ссылка неверна, отозвана или срок её действия истёк. Запросите новую ссылку у отправителя.</p></section></main>;
  }
  const { deliveryId, companyId, estimateId, versionId } = delivery;
  after(() => createProposalDeliveryService().trackOpen(token, { deliveryId, companyId, estimateId, versionId }));
  const copy = getEstimatesCopy(delivery.locale);
  return <main className="min-h-screen bg-zinc-100 pb-10" lang={delivery.locale}>
    <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/95 px-4 py-3 backdrop-blur print:hidden">
      <div className="mx-auto flex max-w-[210mm] items-center justify-between gap-3">
        <strong className="truncate text-emerald-800">{effectiveProposalSenderDisplayName(delivery.proposal)}</strong>
        <a className="shrink-0 text-sm font-semibold text-emerald-700 hover:text-emerald-900" download href={`/api/proposals/${token}/pdf`}>{copy.downloadPdf}</a>
      </div>
    </header>
    <ProposalDocument proposal={delivery.proposal} />
    <PublicProposalResponse initialResponse={delivery.response} locale={delivery.locale} token={token} />
  </main>;
}

const loadProposal = cache(async (token: string) => {
  try { return await createProposalDeliveryService().getPublic(token); }
  catch { return null; }
});
