"use client";

import { createContext, useContext, useRef, useState, useTransition, type ReactNode } from "react";
import { RotateCcw, X } from "lucide-react";
import { getOrdersCopy, type PartnerLocale } from "../../partner-locale";
import { purchaseHistoryCopy } from "../../partner-locale/purchase-history-copy";
import { getQuickReorderPreviewAction } from "../actions/reorder.actions";
import type { QuickReorderPreviewDto } from "../services/quick-reorder.service";
import { QuickReorderPanel } from "./QuickReorderPanel";

const Selection = createContext<{
  ids: string[];
  toggle: (id: string) => void;
} | null>(null);

export function OrderLineSelection({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<string[]>([]);
  function toggle(id: string) {
    setIds((previous) => previous.includes(id) ? previous.filter((key) => key !== id) : [...previous, id]);
  }
  return <Selection.Provider value={{ ids, toggle }}>{children}</Selection.Provider>;
}

export function HistoricalOrderCartButton({ orderId, lineId, single, locale, productName }: {
  orderId: string;
  lineId?: string;
  single?: boolean;
  locale: PartnerLocale;
  productName?: string;
}) {
  const selection = useContext(Selection);
  const dialog = useRef<HTMLDialogElement>(null);
  const [review, setReview] = useState<{ preview: QuickReorderPreviewDto; key: string } | null>(null);
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  const copy = purchaseHistoryCopy(locale);
  const orders = getOrdersCopy(locale);
  function open(ids?: string[]) {
    start(async () => {
      setFailed(false);
      try {
        const response = await getQuickReorderPreviewAction(orderId, ids);
        if (!response.success) { setFailed(true); return; }
        setReview({ preview: response.data, key: crypto.randomUUID() });
        dialog.current?.showModal();
      } catch {
        setFailed(true);
      }
    });
  }
  return <div className="flex min-w-0 flex-wrap items-center gap-2" data-order-cart-action={lineId ?? "all"}>
    {lineId && selection && !single && <label className="grid size-11 cursor-pointer place-items-center rounded-md border border-zinc-200">
      <input aria-label={`${copy.select} ${productName}`} type="checkbox" className="size-5 accent-emerald-700"
        checked={selection.ids.includes(lineId)} onChange={() => selection.toggle(lineId)} />
    </label>}
    <button type="button" disabled={pending} aria-haspopup="dialog" data-repeat={lineId ? "one" : "all"}
      className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-semibold disabled:opacity-50 ${lineId && !single ? "border border-emerald-700 text-emerald-800 hover:bg-emerald-50" : "bg-emerald-700 text-white hover:bg-emerald-800"}`}
      onClick={() => open(lineId ? [lineId] : undefined)}>
      <RotateCcw aria-hidden className="size-4 shrink-0" />{lineId ? copy.one : copy.all}
    </button>
    {!lineId && !!selection?.ids.length && <button className="min-h-11 rounded-md border border-emerald-700 px-3 text-sm font-semibold text-emerald-800" type="button" disabled={pending} data-repeat="selected"
      onClick={() => open(selection.ids)}>{copy.selected} ({selection.ids.length})</button>}
    {failed && <p className="text-sm text-rose-800" role="alert">{orders.reorderUnavailable}</p>}
    <dialog ref={dialog} className="fixed inset-0 m-auto max-h-[92dvh] w-[min(62rem,96vw)] max-w-[96vw] overflow-y-auto rounded-lg bg-white p-0 text-zinc-950 shadow-xl backdrop:bg-zinc-950/40"
      aria-labelledby="quick-reorder-title" onClose={() => setReview(null)}>
      {review && <>
        <div className="sticky top-0 z-30 flex justify-end border-b border-zinc-100 bg-white px-3">
          <button className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold" type="button" onClick={() => dialog.current?.close()}>
            <X aria-hidden className="size-4" />{copy.close}
          </button>
        </div>
        <div className="min-w-0 p-3 sm:p-5"><QuickReorderPanel key={review.key} preview={review.preview} requestKey={review.key} embedded fromProducts={single} /></div>
      </>}
    </dialog>
  </div>;
}
