"use client";

import { Archive, Copy, Download, ExternalLink, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { recordBehaviorInteraction } from "../../behavior-analytics/components";

import { ConfirmationDialog, IconActionTooltip } from "../../platform-ui";
import { getEstimatesCopy, usePartnerLocale } from "../../partner-locale";
import { archiveEstimateAction, deleteArchivedEstimateAction } from "../actions/estimate.actions";
import { duplicateEstimateAction } from "../actions/lifecycle.actions";

const buttonClass = "inline-flex size-9 items-center justify-center border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-45";

export function EstimateListActions({ estimateId, revision, archived, canDeleteArchived = false, latestPdfDocumentId }: {
  estimateId: string;
  revision: number;
  archived: boolean;
  canDeleteArchived?: boolean;
  latestPdfDocumentId: string | null;
}) {
  const copy = getEstimatesCopy(usePartnerLocale());
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const copying = useRef(false);
  const duplicate = () => startTransition(async () => {
    if (copying.current) return;
    copying.current = true;
    const result = await duplicateEstimateAction(estimateId).catch(() => null);
    if (!result?.success) {
      copying.current = false;
      return setMessage(copy.operationFailed);
    }
    recordBehaviorInteraction({ eventName: "estimate_created", sourceSurface: "estimate_copy", route: "/cabinet/estimates" });
    router.push(`/cabinet/estimates/${result.data.estimateId}`);
  });
  const archive = () => startTransition(async () => {
    setArchiveError(null);
    const result = await archiveEstimateAction(estimateId, revision);
    if (!result.success) {
      setArchiveError(copy.operationFailed);
      return;
    }
    setMessage(copy.operationSucceeded);
    setArchiveOpen(false);
    router.refresh();
  });
  const removeArchived = () => startTransition(async () => {
    setDeleteError(null);
    const result = await deleteArchivedEstimateAction(estimateId, revision, crypto.randomUUID());
    if (!result.success) {
      setDeleteError(deleteFailureMessage(result.errorCode, copy));
      return;
    }
    setMessage(copy.operationSucceeded);
    setDeleteOpen(false);
    hideEstimateRows(estimateId);
    router.refresh();
  });

  return <div>
    <div className="flex items-center gap-1">
      <IconActionTooltip label={copy.openEstimate}><Link aria-label={copy.openEstimate} className={buttonClass} href={`/cabinet/estimates/${estimateId}`} prefetch={false}><ExternalLink className="size-4" /></Link></IconActionTooltip>
      {latestPdfDocumentId ? <IconActionTooltip label={copy.openLatestPdf}><Link aria-label={copy.openLatestPdf} className={buttonClass} href={`/api/estimates/documents/${latestPdfDocumentId}`}><Download className="size-4" /></Link></IconActionTooltip> : null}
      <IconActionTooltip label={copy.duplicateEstimate}><button aria-label={copy.duplicateEstimate} className={buttonClass} disabled={pending} onClick={duplicate} type="button"><Copy className="size-4" /></button></IconActionTooltip>
      {!archived && <IconActionTooltip label={copy.archiveEstimate}><button aria-label={copy.archiveEstimate} className={buttonClass} disabled={pending} onClick={() => { setArchiveError(null); setArchiveOpen(true); }} type="button"><Archive className="size-4" /></button></IconActionTooltip>}
      {archived && canDeleteArchived ? <IconActionTooltip label={copy.deleteEstimate}><button aria-label={copy.deleteEstimate} className={`${buttonClass} text-red-700`} disabled={pending} onClick={() => { setDeleteError(null); setDeleteOpen(true); }} type="button"><Trash2 className="size-4" /></button></IconActionTooltip> : null}
      {archived && !canDeleteArchived ? <IconActionTooltip label={copy.deleteArchivedNotAllowed}><button aria-label={copy.deleteEstimate} className={`${buttonClass} cursor-not-allowed text-red-700`} disabled title={copy.deleteArchivedNotAllowed} type="button"><Trash2 className="size-4" /></button></IconActionTooltip> : null}
    </div>
    {message && <span aria-live="polite" className="sr-only">{message}</span>}
    <ConfirmationDialog confirmLabel={copy.archiveEstimate} consequence={copy.archiveEstimateConsequence} onCancel={() => setArchiveOpen(false)} onConfirm={archive} open={archiveOpen} pending={pending} title={copy.archiveEstimateTitle}>
      {archiveError ? <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{archiveError}</p> : null}
    </ConfirmationDialog>
    <ConfirmationDialog confirmLabel={copy.deleteEstimate} consequence={copy.deleteArchivedConsequence} destructive onCancel={() => setDeleteOpen(false)} onConfirm={removeArchived} open={deleteOpen} pending={pending} title={copy.deleteArchivedEstimate}>
      {deleteError ? <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">{deleteError}</p> : null}
    </ConfirmationDialog>
  </div>;
}

function deleteFailureMessage(errorCode: string, copy: ReturnType<typeof getEstimatesCopy>): string {
  if (errorCode === "ESTIMATE_DELETE_NOT_ALLOWED") return copy.deleteArchivedNotAllowed;
  if (errorCode === "ESTIMATE_DELETE_PROTECTED_PROPOSAL") return copy.deleteArchivedProtectedProposal;
  if (errorCode === "ESTIMATE_DELETE_PROTECTED_ORDER") return copy.deleteArchivedProtectedOrder;
  if (errorCode === "ESTIMATE_DELETE_STALE_REVISION") return copy.deleteArchivedStale;
  if (errorCode === "ESTIMATE_DELETE_NOT_FOUND" || errorCode === "NOT_FOUND") return copy.deleteArchivedNotFound;
  if (errorCode === "ESTIMATE_DELETE_INVALID_STATE" || errorCode === "INVALID_STATE") return copy.deleteArchivedInvalidState;
  if (errorCode === "ESTIMATE_DELETE_REQUEST_CONFLICT" || errorCode === "DUPLICATE_REQUEST") return copy.deleteArchivedRequestConflict;
  return copy.operationFailed;
}

function hideEstimateRows(estimateId: string): void {
  document.querySelectorAll<HTMLElement>(`[data-estimate-row-id="${estimateId}"]`).forEach((row) => {
    row.hidden = true;
  });
}
