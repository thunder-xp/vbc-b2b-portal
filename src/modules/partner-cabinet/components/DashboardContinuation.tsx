import type { WorkspaceHomeDto } from "../services";
import { partnerText, type PartnerLocale } from "../../partner-locale";
import { ContinuationPanel } from "./ContinuationPanel";
import { CameraDrawing } from "./CameraDrawing";

export function DashboardContinuation({ locale, workspace }: { locale: PartnerLocale; workspace: WorkspaceHomeDto }) {
  const { capabilities, continuationItems, estimateSalesOpportunities } = workspace;
  const available = new Set(capabilities.navigation.filter((item) => item.availability === "available" && item.href).map((item) => item.key));
  const estimates = capabilities.canViewEstimates && available.has("proposals");
  const offer = estimates ? estimateSalesOpportunities?.[0] : undefined;
  const draft = estimates && continuationItems?.find((item) => item.kind === "estimate" && item.id !== offer?.estimateId);
  const review = locale === "ro" ? "Deschide oferta" : "Открыть предложение";
  const canEdit = capabilities.canCreateCommercialProposal;
  return (
    <ContinuationPanel
      locale={locale}
      canUseCart={available.has("cart") && capabilities.productCard.canAddToOrder}
      proposal={offer ? {
        title: offer.estimateNumber?.trim() || offer.proposalName?.trim() || (locale === "ro" ? "Ofertă" : "Предложение"),
        status: partnerText(locale, opportunityStateKey(offer)),
        action: (offer.action === "update" && !canEdit) || offer.action === "review" ? review : partnerText(locale, opportunityActionKey(offer.action)),
        href: offer.href,
        type: offer.type,
        resumeCartId: offer.resumeCartId,
      } : null}
      draft={draft ? {
        title: draft.title.trim() || (locale === "ro" ? "Fără denumire" : "Без названия"),
        status: partnerText(locale, "dashboard.draft"),
        action: canEdit ? (locale === "ro" ? "Continuă devizul" : "Продолжить смету") : (locale === "ro" ? "Vezi devizul" : "Открыть смету"),
        href: draft.href,
      } : null}
    >
      <CameraDrawing />
    </ContinuationPanel>
  );
}

function opportunityStateKey(item: NonNullable<WorkspaceHomeDto["estimateSalesOpportunities"]>[number]) {
  if (item.followUpState === "expired_sent") return "dashboard.proposalExpired" as const;
  if (item.followUpState === "sent_opened_no_response") return "dashboard.proposalOpened" as const;
  if (item.followUpState === "sent_not_opened") return "dashboard.proposalNotOpened" as const;
  if (item.type === "resume_checkout") return "dashboard.proposalInCart" as const;
  if (item.type === "accepted_ready_to_order") return "dashboard.proposalAccepted" as const;
  return item.type === "ready_to_send" ? "dashboard.proposalReadyToSend" as const : "dashboard.awaitingCustomer" as const;
}

function opportunityActionKey(action: NonNullable<WorkspaceHomeDto["estimateSalesOpportunities"]>[number]["action"]) {
  if (action === "resume_checkout") return "dashboard.resumeCheckout" as const;
  if (action === "continue_order") return "dashboard.continueOrder" as const;
  if (action === "resend") return "dashboard.sendAgain" as const;
  if (action === "update") return "dashboard.updateProposal" as const;
  return action === "open_and_send" ? "dashboard.openAndSend" as const : "dashboard.returnToProposal" as const;
}
