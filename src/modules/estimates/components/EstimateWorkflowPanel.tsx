"use client";

import { AlertTriangle, CheckCircle2, Download, Eye, FilePlus2, Info, Plus, Save, Send, ShoppingCart, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";

import { recordBehaviorInteraction } from "../../behavior-analytics/components";
import { useCartWorkspace } from "../../orders/components/CartWorkspaceProvider";
import { formatPartnerDateTime, formatPartnerMoney, getEstimatesCopy, usePartnerLocale, type EstimatesCopy } from "../../partner-locale";
import { ConfirmationDialog } from "../../platform-ui";
import { revokeProposalDeliveryAction } from "../actions/delivery.actions";
import {
  addEstimateEquipmentToCartAction,
  createEstimateVersionAction,
  createDraftFromEstimateVersionAction,
  getEstimateOrderConversionPreviewAction,
  transitionEstimateVersionAction,
} from "../actions/lifecycle.actions";
import { generateEstimateVersionPdfAction } from "../actions/proposal.actions";
import type {
  EstimateDraftReadinessDto,
  EstimateDraftReadinessState,
  EstimateRejectionReason,
  EstimateCartConversionSummary,
  EstimateOrderConversionLineDto,
  EstimateOrderConversionPreviewDto,
  EstimateWorkflowDto,
  ProposalDeliverySummaryDto,
} from "../types";
import { ESTIMATE_DIRTY_STATE_EVENT, type EstimateDirtyStateDetail } from "./estimate-client-events";
import { ESTIMATE_PDF_READY_EVENT, notifyEstimatePdfReady, type EstimatePdfReadyDetail } from "./EstimatePdfShareAction";
import { SendProposalDialog } from "./SendProposalDialog";

export function EstimateWorkflowPanel({ initialWorkflow, revision, initialProposalAction, draftReadiness = initialWorkflow.draftReadiness ?? inactiveDraftReadiness, onDraftPrimaryAction = () => undefined, editorOwnsSave = false, proposalPreviewHref }: {
  initialWorkflow: EstimateWorkflowDto;
  revision: number;
  initialProposalAction?: { kind: "resend"; versionId: string } | null;
  draftReadiness?: EstimateDraftReadinessDto;
  onDraftPrimaryAction?: (readiness: EstimateDraftReadinessDto) => void;
  editorOwnsSave?: boolean;
  proposalPreviewHref?: string;
}) {
  const locale = usePartnerLocale();
  const copy = getEstimatesCopy(locale);
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [conversionResult, setConversionResult] = useState<EstimateCartConversionSummary | null>(null);
  const [conversionPreview, setConversionPreview] = useState<EstimateOrderConversionPreviewDto | null>(null);
  const [rejectionReason, setRejectionReason] = useState<EstimateRejectionReason | "">("");
  const [conversionOpen, setConversionOpen] = useState(false);
  const { workspace, copy: cartCopy } = useCartWorkspace();
  const [destination, setDestination] = useState("");
  const [projectName, setProjectName] = useState("");
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [conversionFailed, setConversionFailed] = useState(false);
  const cartRequest = useRef<{ key: string; intent: string } | null>(null);
  const converting = useRef(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [unsavedChanges, setUnsavedChanges] = useState(false);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [pending, startTransition] = useTransition();
  const [pdfPending, startPdfTransition] = useTransition();
  const proposal = initialWorkflow.versions.find((item) => item.id === initialWorkflow.acceptedVersionId) ?? initialWorkflow.versions[0] ?? null;
  const cartVersionId = proposal?.status === "accepted" && proposal.id === initialWorkflow.acceptedVersionId ? proposal.id : null;
  const [generatedDocument, setGeneratedDocument] = useState<EstimatePdfReadyDetail | null>(null);
  const pdfStatus = generatedDocument ? "ready" : proposal?.pdfStatus ?? null;
  const pdfDocumentId = generatedDocument?.id ?? proposal?.pdfDocumentId ?? null;
  const locallyReadyPdf = draftReadiness.state === "prepare_pdf" && pdfStatus === "ready";
  const draftGuide = draftReadiness.state !== "not_applicable"
    && draftReadiness.state !== "handoff"
    && !locallyReadyPdf
    ? draftReadiness
    : null;
  const guided = locallyReadyPdf ? {
    ...initialWorkflow.guidedState,
    state: "ready_to_send" as const,
    primaryAction: initialWorkflow.permissions.canSend ? "send" as const : null,
  } : initialWorkflow.guidedState;

  useEffect(() => {
    const receiveDirtyState = (event: Event) => {
      const detail = (event as CustomEvent<EstimateDirtyStateDetail>).detail;
      if (detail.estimateId === initialWorkflow.estimateId) setUnsavedChanges(detail.dirty);
    };
    window.addEventListener(ESTIMATE_DIRTY_STATE_EVENT, receiveDirtyState);
    return () => window.removeEventListener(ESTIMATE_DIRTY_STATE_EVENT, receiveDirtyState);
  }, [initialWorkflow.estimateId]);

  useEffect(() => {
    const receiveReadyPdf = (event: Event) => {
      const detail = (event as CustomEvent<EstimatePdfReadyDetail>).detail;
      if (detail.estimateId === initialWorkflow.estimateId && detail.versionId === proposal?.id && detail.estimateRevision === revision) {
        setGeneratedDocument(detail);
      }
    };
    window.addEventListener(ESTIMATE_PDF_READY_EVENT, receiveReadyPdf);
    return () => window.removeEventListener(ESTIMATE_PDF_READY_EVENT, receiveReadyPdf);
  }, [initialWorkflow.estimateId, proposal?.id, revision]);

  const run = (operation: () => Promise<{ success: boolean; message: string }>, after?: () => void) => startTransition(async () => {
    const result = await operation();
    setMessage(result.success ? copy.operationSucceeded : copy.operationFailed);
    if (result.success) { after?.(); router.refresh(); }
  });
  const openConversion = () => {
    setConversionOpen(true);
    setConversionPreview(null);
    setConversionFailed(false);
    setDestination(workspace?.activeCartId ?? "");
    startTransition(async () => {
      const result = await getEstimateOrderConversionPreviewAction(initialWorkflow.estimateId, cartVersionId, revision).catch(() => null);
      if (!result?.success) {
        setConversionOpen(false);
        return setMessage(copy.operationFailed);
      }
      setMessage(null);
      setProjectName(result.data.suggestedCartName ?? result.data.projectName ?? result.data.estimateNumber);
      setSelection(availableSelection(result.data));
      setConversionPreview(result.data);
    });
  };
  const addToCart = () => startTransition(async () => {
    if (!conversionPreview || converting.current || !selection.size) return;
    converting.current = true;
    const target = {
      ...(destination === "new" ? { cartId: null, newCartName: projectName.trim() } : { cartId: destination || null }),
      lineIds: Array.from(selection).sort(),
    };
    const intent = JSON.stringify([initialWorkflow.estimateId, conversionPreview.versionId, conversionPreview.estimateRevision, target]);
    if (cartRequest.current?.intent !== intent) cartRequest.current = { key: crypto.randomUUID(), intent };
    const result = await addEstimateEquipmentToCartAction(initialWorkflow.estimateId, conversionPreview.versionId, conversionPreview.estimateRevision, cartRequest.current.key, target).catch(() => null);
    converting.current = false;
    if (!result?.success) return setConversionFailed(true);
    cartRequest.current = null;
    if (!result.data.repeated && (result.data.addedProducts ?? 0) > 0) {
      recordBehaviorInteraction({ eventName: "product_added_to_cart", route: "/cabinet/estimates/detail", sourceSurface: "estimate_to_cart" });
    }
    setMessage(null);
    setConversionResult(result.data);
    setConversionOpen(false);
    router.refresh();
  });
  const generatePdf = () => {
    if (!proposal || pdfPending) return;
    startPdfTransition(async () => {
      const result = await generateEstimateVersionPdfAction(proposal.id);
      if (!result.success || result.data.status === "failed") return setMessage(copy.operationFailed);
      if (result.data.status !== "ready") return setMessage(copy.preparing);
      setGeneratedDocument(result.data);
      notifyEstimatePdfReady(result.data);
      setMessage(copy.pdfReady);
      recordBehaviorInteraction({ eventName: "proposal_pdf_generated", route: "/cabinet/estimates/detail", sourceSurface: "proposal_workflow" });
    });
  };
  const prepareProposal = () => startTransition(async () => {
    const result = await createEstimateVersionAction(initialWorkflow.estimateId, revision, requestKey, "");
    if (result.success) {
      recordBehaviorInteraction({ eventName: "proposal_generated", route: "/cabinet/estimates/detail", sourceSurface: "proposal_version" });
    }
    setMessage(result.success ? copy.operationSucceeded : copy.operationFailed);
    if (result.success || result.errorCode === "ESTIMATE_VERSION_CONFLICT") {
      setRequestKey(crypto.randomUUID());
      router.refresh();
    }
  });
  const revoke = (deliveryId: string) => run(() => revokeProposalDeliveryAction(deliveryId));

  const sendDialog = proposal ? <SendProposalDialog
    canSend
    currentVersion
    customer={initialWorkflow.customer ?? null}
    defaults={proposal.deliveryDefaults}
    emailAvailable={initialWorkflow.emailDeliveryAvailable}
    estimateId={initialWorkflow.estimateId}
    initialOpen={initialProposalAction?.kind === "resend" && initialProposalAction.versionId === proposal.id}
    pdfFilename={`${proposal.estimateNumber ?? proposal.label.split(" / ")[0]}.pdf`}
    pdfReady={pdfStatus === "ready"}
    proposalNumber={proposal.estimateNumber ?? proposal.label.split(" / ")[0]}
    proposalTotal={proposal.total}
    triggerLabel={guided.secondaryActions.includes("resend") ? copy.sendAgain : copy.sendToCustomer}
    triggerTone="secondary"
    unsavedChanges={unsavedChanges}
    versionId={proposal.id}
  /> : null;

  const stage = {
    draft: copy.guidedDraft,
    ready_to_send: copy.guidedReadyToSend,
    awaiting_customer: copy.guidedAwaitingCustomer,
    awaiting_customer_opened: copy.guidedOpened,
    expired: copy.guidedExpired,
    accepted_ready_to_order: copy.guidedAccepted,
    resume_checkout: copy.guidedResumeCheckout,
    accepted_already_converted: copy.guidedAlreadyConverted,
    converted_to_order: copy.guidedConverted,
    rejected: copy.guidedRejected,
  }[guided.state];

  return <section className="mt-4 border-t border-zinc-200 pt-4" data-draft-readiness-state={draftGuide?.state} data-testid="estimate-guided-workflow" id="estimate-order-conversion">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">{copy.actions}</p>
      <p aria-label={copy.guidedCurrentState} className="text-xs font-medium text-zinc-700">{stage}</p>
    </div>
    <div className="mt-3 grid gap-2" data-testid="estimate-sidebar-action-stack">
      {initialWorkflow.permissions.canConvert ? <button className={`${primary} w-full`} disabled={pending || unsavedChanges} onClick={openConversion} type="button"><ShoppingCart className="size-4" />{locale === "ru" ? "В корзину" : "În coș"}</button> : <button className={`${primary} w-full`} disabled type="button"><ShoppingCart className="size-4" />{locale === "ru" ? "В корзину" : "În coș"}</button>}
      <Link className={`${secondary} w-full`} href={proposalPreviewHref ?? `/cabinet/estimates/${initialWorkflow.estimateId}`} prefetch={false}><Eye className="size-4" />{copy.proposalPreview}</Link>
      {proposal && pdfDocumentId && pdfStatus === "ready" ? <Link className={`${secondary} w-full`} href={`/api/estimates/documents/${pdfDocumentId}`}><Download className="size-4" />{copy.downloadPdf}</Link> : <button className={`${secondary} w-full`} disabled={!proposal || pdfPending} onClick={generatePdf} type="button"><Download className="size-4" />{copy.downloadPdf}</button>}
      {proposal && (guided.primaryAction === "send" || guided.secondaryActions.includes("send") || guided.secondaryActions.includes("resend")) ? sendDialog : guided.secondaryActions.includes("mark_sent") && proposal ? <button className={`${secondary} w-full`} disabled={pending} onClick={() => run(() => transitionEstimateVersionAction(proposal.id, "sent", "other"))} type="button"><Send className="size-4" />{copy.sentToCustomer}</button> : draftGuide?.primaryAction === "prepare_proposal" ? <div className="w-full" data-testid="estimate-primary-next-action"><button className={`${secondary} w-full`} disabled={pending} onClick={prepareProposal} type="button"><FilePlus2 className="size-4" />{pending ? copy.preparing : copy.prepareProposal}</button></div> : guided.primaryAction === "update" && proposal ? <button className={`${secondary} w-full`} disabled={pending} onClick={() => run(() => createDraftFromEstimateVersionAction(proposal.id))} type="button">{copy.updateProposal}</button> : guided.primaryAction === "continue_order" ? <Link className={`${secondary} w-full`} href="/cabinet/cart"><ShoppingCart className="size-4" />{copy.goToCart}</Link> : guided.primaryAction === "resume_checkout" ? <Link className={`${secondary} w-full`} href="/cabinet/cart"><ShoppingCart className="size-4" />{copy.resumeOrder}</Link> : guided.primaryAction === "open_order" && initialWorkflow.lifecycleOrderId ? <Link className={`${secondary} w-full`} href={`/cabinet/orders/${initialWorkflow.lifecycleOrderId}`}>{copy.openOrder}</Link> : null}
    </div>
    <div className="grid gap-2">
      {draftGuide?.primaryAction && draftGuide.primaryAction !== "prepare_proposal" ? <div className="w-full" data-testid="estimate-primary-next-action">
        {draftGuide.primaryAction === "generate_pdf" ? <button className={`${primary} w-full`} disabled={pdfPending} onClick={generatePdf} type="button"><Download className="size-4" />{pdfPending ? copy.preparing : copy.prepareProposal}</button> : null}
        {!["prepare_proposal", "generate_pdf"].includes(draftGuide.primaryAction) && !(editorOwnsSave && draftGuide.primaryAction === "save") ? <button aria-keyshortcuts={draftGuide.primaryAction === "save" ? "Control+S Meta+S" : undefined} className={`${primary} w-full`} disabled={pending} onClick={() => onDraftPrimaryAction(draftGuide)} type="button">{draftPrimaryIcon(draftGuide.primaryAction)}{draftPrimaryLabel(draftGuide.state, copy)}</button> : null}
      </div> : null}
    </div>

    {message ? <p aria-live="polite" className="mt-3 border-l-4 border-emerald-600 bg-emerald-50 px-3 py-2 text-sm">{message}</p> : null}

    {conversionResult ? <div aria-live="polite" className="mt-3 border-l-4 border-emerald-600 bg-emerald-50 px-4 py-3 text-sm text-zinc-800" data-testid="estimate-cart-transfer-summary">
      <p className="font-semibold text-zinc-950">{copy.cartTransferSuccess}</p>
      <p className="mt-1">{copy.cartTransferSummary
        .replace("{total}", String(conversionResult.totalLines))
        .replace("{full}", String(conversionResult.fullyAvailable))
        .replace("{partial}", String(conversionResult.partiallyAvailable))
        .replace("{unavailable}", String(conversionResult.unavailable))}</p>
      {conversionResult.stockUnknown > 0 ? <p className="mt-1 text-amber-800">{copy.cartTransferUnknown.replace("{count}", String(conversionResult.stockUnknown))}</p> : null}
      {conversionResult.externalLines > 0 ? <p className="mt-1 text-zinc-600">{copy.cartTransferExternal.replace("{count}", String(conversionResult.externalLines))}</p> : null}
      <Link className="mt-3 inline-flex min-h-11 items-center gap-2 bg-zinc-950 px-4 font-semibold text-white" href="/cabinet/cart"><ShoppingCart className="size-4" />{copy.goToCart}</Link>
    </div> : null}

    {!draftGuide && proposal && (guided.primaryAction === "send" || guided.secondaryActions.some((action) => ["pdf", "send", "resend", "mark_sent", "record_response"].includes(action))) ? <div className="mt-3 grid gap-2 border-t border-zinc-100 pt-3" data-testid="estimate-stage-actions">
      {pdfPending ? <span aria-live="polite" className="text-sm text-zinc-600" id="estimate-pdf-progress" role="status">{copy.preparing}</span> : null}
      {guided.secondaryActions.includes("record_response") ? <><button className={`${secondary} w-full`} disabled={pending} onClick={() => run(() => transitionEstimateVersionAction(proposal.id, "accepted"))} type="button"><CheckCircle2 className="size-4" />{copy.acceptedByCustomerAction}</button><label className="sr-only" htmlFor="estimate-rejection-reason">{copy.rejectionReason}</label><select className={`${input} w-full`} id="estimate-rejection-reason" onChange={(event) => setRejectionReason(event.target.value as typeof rejectionReason)} value={rejectionReason}><option value="">{copy.rejectionReason}</option><option value="price">{copy.rejectionPrice}</option><option value="no_budget">{copy.rejectionNoBudget}</option><option value="other_supplier">{copy.rejectionOtherSupplier}</option><option value="project_changed">{copy.rejectionProjectChanged}</option><option value="postponed">{copy.rejectionPostponed}</option><option value="other">{copy.rejectionOther}</option></select><button className={`${secondary} w-full`} disabled={pending || !rejectionReason} onClick={() => run(() => transitionEstimateVersionAction(proposal.id, "rejected", null, "", rejectionReason || undefined))} type="button"><XCircle className="size-4" />{copy.rejectedAction}</button></> : null}
    </div> : null}

    {proposal && guided.secondaryActions.includes("delivery_history") ? <details className="mt-3 border-t border-zinc-100 pt-2" onToggle={(event) => setHistoryOpen(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-zinc-700">{copy.deliveryHistory.replace("{count}", String(proposal.deliveries.length))}</summary>
      {historyOpen ? <div className="space-y-2 pb-2">
        <p className="text-xs text-zinc-500">{copy.newestFirst}</p>
        {proposal.deliveries.map((delivery) => <DeliveryRow copy={copy} delivery={delivery} key={delivery.id} locale={locale} onRevoke={revoke} pending={pending} />)}
      </div> : null}
    </details> : null}

    <div className="mt-4 flex gap-2 rounded-md bg-blue-50 px-3 py-2.5 text-xs leading-5 text-blue-900" data-testid="estimate-direct-cart-info"><Info className="mt-0.5 size-4 shrink-0 text-blue-700" /><p>{copy.directCartInfo}</p></div>

    {conversionOpen && createPortal(<ConfirmationDialog
      confirmDisabled={!conversionPreview || !selection.size || (destination === "new" && !projectName.trim()) || workspace?.carts.some((cart) => cart.submitting)}
      confirmLabel={locale === "ru" ? "В корзину" : "În coș"}
      consequence={copy.cartConversionConsequence}
      open
      onCancel={() => setConversionOpen(false)}
      onConfirm={addToCart}
      pending={pending}
      title={copy.orderCreation}
    >
      {conversionPreview ? <fieldset className="min-w-0 space-y-3 text-sm" disabled={pending}>
        <label className="block font-medium">
          {cartCopy.destination}
          <select className={`${input} mt-1 rounded-md`} onChange={(event) => setDestination(event.target.value)} value={destination}>
            {!workspace?.carts.length && <option value="">{cartCopy.main}</option>}
            {workspace?.carts.map((cart) => <option disabled={cart.submitting} key={cart.id} value={cart.id}>{cart.name ?? cartCopy.main} · {cart.positionCount} {cartCopy.positions}</option>)}
            <option value="new">+ {cartCopy.create}</option>
          </select>
        </label>
        {destination === "new" && <label className="block font-medium">
          {cartCopy.name}
          <input className={`${input} mt-1 rounded-md`} maxLength={80} onChange={(event) => setProjectName(event.target.value)} required value={projectName} />
        </label>}
        <OrderConversionReview copy={copy} locale={locale} preview={conversionPreview} selection={selection} setSelection={setSelection} />
      </fieldset> : <p aria-live="polite" className="text-sm text-zinc-600">{copy.checkingOrder}</p>}
      {conversionFailed && <p className="mt-2 text-sm text-red-700" role="alert">{copy.cartReviewAgain}</p>}
    </ConfirmationDialog>, document.body)}
  </section>;
}

function availableSelection(preview: EstimateOrderConversionPreviewDto) {
  return new Set(preview.lines.filter((line) => line.classification === "ORDERABLE" && line.stockStatus === "FULLY_AVAILABLE").map((line) => line.lineId));
}

function OrderConversionReview({ copy, locale, preview, selection, setSelection }: {
  copy: EstimatesCopy; locale: "ru" | "ro"; preview: EstimateOrderConversionPreviewDto;
  selection: Set<string>; setSelection: (next: Set<string>) => void;
}) {
  const excluded = preview.lines.filter((line) => line.classification !== "ORDERABLE");
  const products = preview.lines.filter((line) => line.classification === "ORDERABLE");
  return <div className="space-y-4 text-sm text-zinc-700" data-testid="estimate-order-conversion-preview">
    <div className="flex flex-wrap justify-between gap-1 rounded-md bg-emerald-50 px-3 py-2 text-emerald-950">
      <p>{copy.conversionOrderableSummary.replace("{lines}", String(preview.orderableLineCount)).replace("{units}", String(preview.orderableUnitCount))}</p>
      <p className="font-semibold">{copy.cartSelected} · {selection.size}</p>
    </div>
    {products.length > 0 && <>
      <div className="flex flex-wrap gap-x-4 text-sm font-medium text-emerald-800">
        <button className="min-h-10" onClick={() => setSelection(availableSelection(preview))} type="button">{copy.cartSelectAvailable}</button>
        <button className="min-h-10" onClick={() => setSelection(new Set())} type="button">{copy.cartClearSelection}</button>
      </div>
      {preview.stockIssueCount > 0 && <p className="text-xs text-amber-800">{copy.cartDemandNotice}</p>}
      <div className="max-h-[36dvh] space-y-2 overflow-y-auto">
        {products.map((line) => <label className="flex cursor-pointer items-start gap-2" key={line.lineId}>
          <input className="mt-3 size-5 shrink-0 accent-emerald-700" checked={selection.has(line.lineId)} onChange={(event) => {
            const next = new Set(selection);
            if (event.target.checked) next.add(line.lineId);
            else next.delete(line.lineId);
            setSelection(next);
          }} type="checkbox" />
          <ConversionLine copy={copy} line={line} locale={locale} />
        </label>)}
      </div>
    </>}
    {excluded.length ? <div>
      <p className="font-semibold text-zinc-950">{copy.conversionExcluded}</p>
      <div className="mt-2 space-y-2">{excluded.map((line) => <ConversionLine copy={copy} key={line.lineId} line={line} locale={locale} />)}</div>
    </div> : null}
    <p className="text-xs text-zinc-500">{copy.cartConversionHint}</p>
  </div>;
}

function ConversionLine({ copy, line, locale }: { copy: EstimatesCopy; line: EstimateOrderConversionLineDto; locale: "ru" | "ro" }) {
  return <div className="min-w-0 flex-1 rounded-md border border-zinc-200 px-3 py-2" data-classification={line.classification}>
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <p className="min-w-0 break-words font-medium text-zinc-950">{line.sku ? `${line.sku} · ` : ""}{line.name}</p>
      <p className="shrink-0 text-xs text-zinc-500">{line.quantity} {line.unit}</p>
    </div>
    <p className={`mt-1 text-xs ${line.stockStatus && line.stockStatus !== "FULLY_AVAILABLE" ? "text-amber-800" : "text-zinc-600"}`}>
      {conversionReason(copy, line)} {line.classification === "ORDERABLE" && !line.priceChanged && moneyOrDash(line.currentUnitPrice, line.currentCurrencyCode, locale)}
    </p>
    {line.priceChanged ? <p className="mt-1 text-xs text-amber-800">{copy.conversionPriceChange
      .replace("{before}", moneyOrDash(line.estimateUnitPrice, line.estimateCurrencyCode, locale))
      .replace("{after}", moneyOrDash(line.currentUnitPrice, line.currentCurrencyCode, locale))}</p> : null}
  </div>;
}

function conversionReason(copy: EstimatesCopy, line: EstimateOrderConversionLineDto): string {
  if (line.classification === "NON_ORDERABLE_WORK") return copy.conversionWorkExcluded;
  if (line.classification === "EXTERNAL_NOMENCLATURE") return copy.conversionExternalExcluded;
  if (line.classification === "PRODUCT_UNAVAILABLE") return copy.conversionProductUnavailable;
  if (line.classification === "PRICE_UNAVAILABLE") return copy.cartNoPrice;
  if (line.classification === "PRODUCT_INVALID" || line.classification === "CUSTOM_LINE") return copy.conversionInvalidExcluded;
  if (line.stockStatus === "PARTIAL_STOCK") return copy.conversionPartialStock.replace("{available}", String(line.availableQuantity ?? 0));
  if (line.stockStatus === "OUT_OF_STOCK") return line.expectedArrivalDate ? copy.conversionExpected.replace("{date}", line.expectedArrivalDate) : copy.conversionOutOfStock;
  if (line.stockStatus === "STOCK_UNKNOWN") return copy.conversionStockUnknown;
  return copy.conversionAvailable;
}

function moneyOrDash(amount: number | null, currency: string | null, locale: "ru" | "ro"): string {
  return amount !== null && currency ? formatPartnerMoney(amount, currency, locale) : "—";
}

function draftPrimaryLabel(state: EstimateDraftReadinessState, copy: EstimatesCopy): string {
  if (state === "add_product") return copy.mobileAddProduct;
  if (state === "save_changes") return copy.save;
  if (state === "fix_settings") return copy.draftOpenSettingsAction;
  return copy.draftFixLineAction;
}

function draftPrimaryIcon(action: NonNullable<EstimateDraftReadinessDto["primaryAction"]>) {
  if (action === "add_product") return <Plus className="size-4" />;
  if (action === "save") return <Save className="size-4" />;
  return <AlertTriangle className="size-4" />;
}

function DeliveryRow({ copy, delivery, locale, onRevoke, pending }: {
  copy: EstimatesCopy;
  delivery: ProposalDeliverySummaryDto;
  locale: "ru" | "ro";
  onRevoke: (deliveryId: string) => void;
  pending: boolean;
}) {
  return <div className="flex flex-col gap-1 border-l-2 border-zinc-300 bg-zinc-50 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
    <span><strong>{delivery.recipient}</strong> · {deliveryStatusLabel(delivery.status, copy)}{delivery.sentAt ? ` · ${formatPartnerDateTime(delivery.sentAt, locale)}` : ""}{delivery.openedAt ? ` · ${copy.opened} ${formatPartnerDateTime(delivery.openedAt, locale)}` : ""}{delivery.response ? ` · ${delivery.response === "accepted" ? copy.acceptedShort : copy.rejectedShort}` : ""}{delivery.failureReason ? ` · ${copy.deliveryFailed}` : ""}</span>
    {!delivery.response && delivery.status !== "revoked" ? <button className="min-h-11 self-start font-semibold text-red-700 sm:self-auto" disabled={pending} onClick={() => onRevoke(delivery.id)} type="button">{copy.revokeLink}</button> : null}
  </div>;
}

function deliveryStatusLabel(status: ProposalDeliverySummaryDto["status"], copy: EstimatesCopy): string { return ({ queued: copy.deliveryQueued, sending: copy.deliverySending, sent: copy.deliverySent, delivered: copy.deliveryDelivered, failed: copy.deliveryFailed, revoked: copy.deliveryRevoked, responded: copy.deliveryResponded })[status]; }
const input = "min-h-11 w-full border border-zinc-300 bg-white px-3 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100";
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white outline-none hover:bg-emerald-800 focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-45";
const secondary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-700 outline-none hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-45";
const inactiveDraftReadiness: EstimateDraftReadinessDto = { state: "not_applicable", primaryAction: null, target: null, linePosition: null, ready: true, checks: [] };
