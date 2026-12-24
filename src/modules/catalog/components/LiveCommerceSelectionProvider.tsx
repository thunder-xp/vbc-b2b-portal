"use client";

import { Minus, Plus, ShoppingCart, Trash2, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { addSelectionToCartAction } from "../../orders/actions/cart.actions";
import { useCartWorkspace } from "../../orders/components/CartWorkspaceProvider";
import { CartSelector } from "../../orders/components/CartWorkspaceControls";
import { getQuickProductCopy, usePartnerLocale } from "../../partner-locale";
import {
  LIVE_COMMERCE_SELECTION_ADD_EVENT,
  LIVE_COMMERCE_SELECTION_ADD_BATCH_EVENT,
  LIVE_COMMERCE_SELECTION_STORAGE_KEY,
  mergeLiveCommerceSelection,
  mergeLiveCommerceSelectionBatch,
  normalizeSelectionQuantity,
  setSelectionQuantity, validSelectionLines, type LiveCommerceSelectionProduct,
  type LiveCommerceSelectionAddDetail,
  type LiveCommerceSelectionAddBatchDetail,
  type LiveCommerceSelectionItem,
} from "../services/live-commerce-selection";
import { ProductThumbnail } from "./ProductThumbnail";
import { refreshLiveCommerceSelectionAction } from "../actions/live-commerce-selection.action";
import { SaveLiveSelectionAsKitButton } from "../../purchasing-lists/components/SaveLiveSelectionAsKitButton";

import type { RepeatOperation } from "../../orders/services/repeat-batch";

function remainingItems(current: LiveCommerceSelectionItem[], sent: RepeatOperation["lines"]) {
  const quantities = new Map(sent.map(item => [item.id, item.quantity]));
  return current.flatMap(item => {
    const quantity = item.quantity - (quantities.get(item.id) ?? 0);
    return quantity > 0 ? [{ ...item, quantity }] : [];
  });
}

type SelectionContextValue = {
  operation?: RepeatOperation;
  beginBatch: (op: RepeatOperation) => boolean;
  finishBatch: (op: RepeatOperation, applied: boolean) => void;
  items: LiveCommerceSelectionItem[];
  hydrated: boolean;
  scope?: string;
  choosing: boolean;
  choose: (value: boolean) => void;
  setQuantity: (product: LiveCommerceSelectionProduct, quantity: number) => void;
  clear: () => void;
  openSelection: () => void;
};

const SelectionContext = createContext<SelectionContextValue>({ beginBatch: () => false, finishBatch: () => undefined, items: [], hydrated: false, choosing: false, choose: () => undefined, setQuantity: () => undefined, clear: () => undefined, openSelection: () => undefined });

export function useLiveCommerceSelection(): SelectionContextValue {
  return useContext(SelectionContext);
}

export function LiveCommerceSelectionProvider({
  scope,
  canAddToCart,
  canCreateEstimate,
  canSaveAsKit,
  children,
}: {
  scope?: string;
  canAddToCart: boolean;
  canCreateEstimate: boolean;
  canSaveAsKit: boolean;
  children: ReactNode;
}) {
  const locale = usePartnerLocale();
  const copy = getQuickProductCopy(locale);
  const cart = useCartWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const key = scope && LIVE_COMMERCE_SELECTION_STORAGE_KEY + ":" + scope;
  const [operation, setOperation] = useState<RepeatOperation>();
  const [mode, choose] = useState(false);
  const choosing = mode && pathname === "/cabinet/repeat-purchase" && canAddToCart;
  const [previewIds, setPreviewIds] = useState<string[]>([]);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [items, setItems] = useState<LiveCommerceSelectionItem[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [open, setOpen] = useState(false);
  const [barVisible, setBarVisible] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const refreshVersion = useRef(0);
  const [refreshed, setRefreshed] = useState<ReadonlySet<string> | "pending" | null>(null);
  const pending = refreshed === "pending";
  const needsRefresh = !pending && (!refreshed || items.some((item) => !refreshed.has(item.id)));
  const sending = useRef(false);
  const [adding, setAdding] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    let disposed = false;
    async function restore() {
      try {
        if (!key || !scope) return;
        const saved = JSON.parse(sessionStorage.getItem(key) ?? "[]");
        if (!validSelectionLines(saved)) return;
        const result = await refreshLiveCommerceSelectionAction(saved.map(row => row.id), scope);
        if (disposed) return;
        if (!result.success) throw new Error();
        const products = new Map(result.data.map(product => [product.id, product]));
        const restored = saved.map(row => {
          const product = products.get(row.id);
          if (!product) throw new Error();
          return { ...product, quantity: row.quantity };
        });
        const op = "operation" in saved[0] ? saved[0].operation as RepeatOperation : null;
        if (op && validSelectionLines(op.lines) && op.cart && op.key && op.proof) {
          sending.current = true;
          setOperation(op);
          choose(true);
        }
        setPreviewIds(saved.filter(row => "preview" in row && row.preview).map(row => row.id));
        setItems(current => mergeLiveCommerceSelectionBatch(restored,
          current.map(product => ({ product, quantity: product.quantity }))));
        setBarVisible(true);
      } catch {
        if (!disposed) setRestoreFailed(true);
      } finally {
        if (!disposed) setHydrated(true);
      }
    }
    void restore();
    function resume(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("pageshow", resume);
    return () => { disposed = true; window.removeEventListener("pageshow", resume); };
  }, [key, scope]);

  useEffect(() => {
    const add = (event: Event) => {
      const detail = (event as CustomEvent<LiveCommerceSelectionAddDetail>).detail;
      if (!detail?.product?.id) return;
      refreshVersion.current++;
      setRefreshed(null);
      setItems((current) => mergeLiveCommerceSelection(current, detail));
      setBarVisible(true);
      setMessage(null);
    };
    window.addEventListener(LIVE_COMMERCE_SELECTION_ADD_EVENT, add);
    const addBatch = (event: Event) => {
      const detail = (event as CustomEvent<LiveCommerceSelectionAddBatchDetail>).detail;
      if (!Array.isArray(detail?.items) || !detail.items.length) return;
      refreshVersion.current++;
      setRefreshed(null);
      setItems((current) => mergeLiveCommerceSelectionBatch(current, detail.items));
      setBarVisible(true);
      setMessage(null);
    };
    window.addEventListener(LIVE_COMMERCE_SELECTION_ADD_BATCH_EVENT, addBatch);
    return () => {
      window.removeEventListener(LIVE_COMMERCE_SELECTION_ADD_EVENT, add);
      window.removeEventListener(LIVE_COMMERCE_SELECTION_ADD_BATCH_EVENT, addBatch);
    };
  }, []);

  useEffect(() => {
    if (!key || !hydrated || restoreFailed) return;
    try {
      if (items.length) sessionStorage.setItem(key, JSON.stringify(items.map(({ id, quantity }, index) => ({
        id, quantity, ...(index === 0 && operation ? { operation } : {}), preview: previewIds.includes(id),
      }))));
      else sessionStorage.removeItem(key);
    } catch { /* Storage disabled. Keep in memory. */ }
  }, [hydrated, items, key, previewIds, restoreFailed, operation]);

  const clear = useCallback(() => {
    if (sending.current) return;
    refreshVersion.current++;
    setRefreshed(null);
    setItems([]);
    setOpen(false);
    setBarVisible(false);
    setMessage(null);
    setPreviewIds([]);
  }, []);
  const refreshSelection = useCallback(async () => {
    if (!items.length || sending.current) return;
    const version = ++refreshVersion.current;
    setRefreshed("pending");
    setMessage(null);
    const result = await refreshLiveCommerceSelectionAction(items.map((item) => item.id), scope).catch(() => null);
    if (refreshVersion.current !== version) return;
    if (!result?.success) {
      setRefreshed(null);
      return;
    }
    // The response owns product data only. Keep the latest edits and never reinsert a removed row.
    const products = new Map(result.data.map((product) => [product.id, product]));
    setItems((current) => current.map((item) => {
      const product = products.get(item.id);
      return product ? { ...product, quantity: item.quantity } : { ...item, partnerPrice: null, stock: null };
    }));
    setRefreshed(new Set(products.keys()));
  }, [items, scope]);
  const openSelection = useCallback(() => {
    choose(false);
    setOpen(true);
    setBarVisible(true);
    void refreshSelection();
  }, [refreshSelection]);
  const summary = useMemo(() => selectionSummary(items, locale, copy.totalUnavailable), [copy.totalUnavailable, items, locale]);
  const setQuantity = useCallback((product: LiveCommerceSelectionProduct, quantity: number) => {
    if (sending.current || !hydrated) return;
    refreshVersion.current++;
    setRefreshed(null);
    setItems(rows => setSelectionQuantity(rows, product, quantity));
    setPreviewIds(ids => quantity ? [...new Set([...ids, product.id])] : ids.filter(id => id !== product.id));
    setBarVisible(true);
  }, [hydrated]);
  // Persist the signed intent before dispatch so reload can reconcile a lost reply.
  // Never persist quotes, prices, permissions, or authentication credentials.
  const beginBatch = useCallback((op: RepeatOperation) => {
    if (!key || sending.current || !hydrated || restoreFailed) return false;
    try {
      sessionStorage.setItem(key, JSON.stringify(items.map(({ id, quantity }, index) => ({
        id, quantity, preview: true, ...(index === 0 ? { operation: op } : {}),
      }))));
    } catch { return false; }
    sending.current = true;
    setPreviewIds(items.map(item => item.id));
    setOperation(op);
    return true;
  }, [hydrated, items, key, restoreFailed]);
  const finishBatch = useCallback((op: RepeatOperation, applied: boolean) => {
    sending.current = false;
    setOperation(undefined);
    if (applied) {
      setItems(current => remainingItems(current, op.lines));
      setRefreshed(null);
      setOpen(false);
    }
  }, []);
  const context = useMemo(() => ({ operation, beginBatch, finishBatch, items, hydrated, clear, openSelection, scope, choosing, choose, setQuantity }),
    [clear, hydrated, items, openSelection, scope, choosing, setQuantity, operation, beginBatch, finishBatch]);

  function updateQuantity(productId: string, quantity: number) {
    if (sending.current) return;
    setItems((current) => current.map((item) => item.id === productId ? { ...item, quantity: normalizeSelectionQuantity(quantity) } : item));
    setMessage(null);
  }

  function remove(productId: string) {
    if (sending.current) return;
    if (items.length === 1) return clear();
    setPreviewIds(ids => ids.filter(id => id !== productId));
    setItems((current) => current.filter((item) => item.id !== productId));
    setMessage(null);
  }

  const previewOnly = !!operation || items.some(item => previewIds.includes(item.id));
  const addDisabled = previewOnly || !canAddToCart || pending || needsRefresh || adding || cart.busy || cart.active?.submitting;
  async function addToCart() {
    if (!items.length || addDisabled || sending.current) return;
    sending.current = true;
    setAdding(true);
    setMessage(null);
    try {
      let failure: string = copy.checkCart;
      const added = await cart.add(async (cartId) => {
        const result = await addSelectionToCartAction(items.map((item) => ({
          productId: item.id,
          quantity: item.quantity,
          snapshotPartnerPrice: item.partnerPrice?.amount ?? null,
        })), cartId);
        if (!result.success) {
          if (result.errorCode !== "SYSTEM_ERROR") failure = result.message;
          return false;
        }
        return result.data.totalUnitCount;
      });
      if (!added) {
        setMessage(failure);
        return;
      }
      // Other selection producers can still append items while the cart request is in flight.
      setItems(current => remainingItems(current, items));
      setOpen(false);
      router.push("/cabinet/cart");
    } catch {
      setMessage(copy.checkCart);
    } finally {
      sending.current = false;
      setAdding(false);
    }
  }

  return <SelectionContext value={context}>
    {children}
    {restoreFailed ? <p role="alert">{locale === "ro" ? "Selecția nu a fost restabilită. Reîncărcați pagina." : "Подбор не восстановлен. Обновите страницу."}</p> : null}
    {!choosing && hydrated && items.length ? <>
      {barVisible ? <aside className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto flex max-w-xl items-center gap-2 rounded-xl border border-emerald-700 bg-zinc-950 px-3 py-2 text-white shadow-2xl lg:left-auto lg:right-6 lg:mx-0 lg:w-[26rem]" data-testid="live-selection-bar">
        <button className="flex min-h-11 min-w-0 flex-1 items-center text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400" onClick={openSelection} type="button">
          <span className="min-w-0"><span className="block text-sm font-semibold">{copy.selection} · {summary.productCount} {copy.productsShort}</span><span className="block truncate text-xs text-zinc-300">{summary.quantity} {copy.units} · {summary.total}</span></span>
        </button>
        <button className="inline-flex min-h-11 shrink-0 items-center rounded-md bg-emerald-600 px-4 text-sm font-semibold" onClick={openSelection} type="button">{copy.openSelection}</button>
        <button aria-label={copy.closeSelection} className="inline-flex size-11 shrink-0 items-center justify-center text-zinc-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400" onClick={() => setBarVisible(false)} title={copy.closeSelection} type="button"><X aria-hidden="true" className="size-5" /></button>
      </aside> : null}
      {open ? <div className="fixed inset-0 z-50 bg-black/45" role="presentation">
        <section aria-label={copy.selection} aria-modal="true" className="absolute inset-x-0 bottom-0 flex max-h-[92dvh] flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:inset-y-0 sm:left-auto sm:right-0 sm:max-h-none sm:w-[28rem] sm:rounded-none" data-testid="live-selection-panel" role="dialog"
          onKeyDown={(event) => {
            if (event.key === "Escape" && !adding) { event.stopPropagation(); setOpen(false); }
            if (event.key !== "Tab") return;
            const controls = event.currentTarget.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled)");
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }}>
          <header className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-4 py-2">
            <div><h2 className="font-semibold text-zinc-950">{copy.selection}</h2><p className="text-xs text-zinc-500">{summary.productCount} {copy.productsShort} · {summary.quantity} {copy.units} · {summary.total}</p></div>
            <button aria-label={copy.closeSelection} ref={closeButton} disabled={adding} className="inline-flex size-11 items-center justify-center rounded-md text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2" onClick={() => setOpen(false)} type="button"><X aria-hidden="true" className="size-5" /></button>
          </header>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain bg-zinc-50 p-3 [&>article]:bg-white">
            {items.map((item) => <article className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-3 rounded-lg border border-zinc-200 p-3" key={item.id}>
              <Link className="relative aspect-square overflow-hidden rounded bg-zinc-100" href={`/cabinet/catalog/${item.slug}?returnTo=%2Fcabinet%2Fquick-order`} onClick={() => setOpen(false)} prefetch={false}><ProductThumbnail alt={item.name} className="object-contain p-1" sizes="56px" src={item.imageUrl} variant="sm" /></Link>
              <div className="min-w-0">
                <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><p className="text-[11px] font-semibold uppercase text-zinc-500">SKU {item.sku}</p><p className="line-clamp-2 text-sm font-semibold text-zinc-950">{item.name}</p></div><button aria-label={`${copy.remove}: ${item.name}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded text-zinc-500 hover:text-red-700" disabled={adding} onClick={() => remove(item.id)} type="button"><Trash2 aria-hidden="true" className="size-4" /></button></div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><div><p className={`text-sm font-semibold ${item.partnerPrice ? "text-zinc-950" : "text-amber-800"}`}>{item.partnerPrice?.formattedAmount ?? copy.priceUnavailable}</p><p className="text-xs text-zinc-500">{stockText(item, locale)}</p></div><div aria-label={copy.quantity} className="grid grid-cols-[2.75rem_3rem_2.75rem]" role="group"><button aria-label={copy.decrease} className="inline-flex h-11 items-center justify-center rounded-l-md border border-zinc-300" disabled={adding || item.quantity <= 1} onClick={() => updateQuantity(item.id, item.quantity - 1)} type="button"><Minus className="size-4" /></button><input disabled={adding} data-cart-quantity-control aria-label={`${copy.quantity}: ${item.name}`} className="h-11 min-w-0 border-y border-zinc-300 bg-white text-center font-semibold text-zinc-950 caret-emerald-700 outline-none hover:text-zinc-950 focus:border-emerald-600 focus:text-zinc-950 focus:ring-2 focus:ring-inset focus:ring-emerald-200" inputMode="numeric" max={9999} min={1} onChange={(event) => updateQuantity(item.id, Number(event.target.value))} type="number" value={item.quantity} /><button aria-label={copy.increase} className="inline-flex h-11 items-center justify-center rounded-r-md border border-zinc-300" disabled={adding || item.quantity >= 9999} onClick={() => updateQuantity(item.id, item.quantity + 1)} type="button"><Plus className="size-4" /></button></div></div>
                <p className="mt-1 text-right text-xs font-semibold text-zinc-700">{lineTotal(item, locale, copy.totalUnavailable)}</p>
              </div>
            </article>)}
          </div>
          <footer className="max-h-[50dvh] shrink-0 space-y-2 overflow-y-auto overscroll-contain border-t border-zinc-200 bg-white p-3">
            {pending ? <p role="status" className="text-sm text-zinc-600">{copy.refreshing}</p> : null}
            {previewOnly && <p role="status">{locale === "ro" ? "Confirmați selecția în „Produsele mele”." : "Проверьте и подтвердите подбор в «Моих товарах»."}</p>}
            {needsRefresh && !adding ? <div className="flex items-center justify-between gap-2 text-sm text-amber-900">
              <p role="alert">{copy.refreshFailed}</p>
              <button type="button" className="min-h-11 shrink-0 px-2 font-semibold underline" onClick={refreshSelection}>{copy.retry}</button>
            </div> : null}
            {message ? <p aria-live="polite" className="text-sm text-red-700">{message}</p> : null}
            {canAddToCart && cart.workspace && <div className="min-w-0 space-y-1 text-sm [overflow-wrap:anywhere]">
              <p className="text-xs font-medium text-zinc-600">{copy.projectCart}</p>
              <CartSelector manage />
            </div>}
            <button className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:bg-zinc-300 disabled:text-zinc-600" disabled={addDisabled} onClick={addToCart} type="button"><ShoppingCart aria-hidden="true" className="size-4" />{adding ? copy.addingSelectionToCart : copy.selectionToCart}</button>
            {canCreateEstimate
              ? <Link className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-zinc-300 bg-white px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2" href="/cabinet/estimates/new?source=selection" onClick={() => setOpen(false)} prefetch={false}>{copy.createEstimate}</Link>
              : <span aria-disabled="true" className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-zinc-200 bg-zinc-100 px-4 text-sm font-semibold text-zinc-500">{copy.createEstimate}</span>}
            {canSaveAsKit ? <SaveLiveSelectionAsKitButton items={items} /> : null}
            <button className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold text-red-700 hover:bg-red-50 hover:text-red-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-2" disabled={adding} onClick={clear} type="button"><Trash2 aria-hidden="true" className="size-4" />{copy.clearSelection}</button>
          </footer>
        </section>
      </div> : null}
    </> : null}
  </SelectionContext>;
}

function selectionSummary(items: LiveCommerceSelectionItem[], locale: "ru" | "ro", unavailable: string) {
  const quantity = items.reduce((sum, item) => sum + item.quantity, 0);
  const priced = items.map((item) => item.partnerPrice);
  const currencies = [...new Set(priced.flatMap((price) => price?.currencyCode ? [price.currencyCode] : []))];
  const total = priced.some((price) => !price) || currencies.length !== 1
    ? unavailable
    : formatMoney(items.reduce((sum, item) => sum + (item.partnerPrice?.amount ?? 0) * item.quantity, 0), currencies[0]!, locale);
  return { productCount: items.length, quantity, total };
}

function lineTotal(item: LiveCommerceSelectionItem, locale: "ru" | "ro", unavailable: string) {
  return item.partnerPrice ? formatMoney(item.partnerPrice.amount * item.quantity, item.partnerPrice.currencyCode, locale) : unavailable;
}

function formatMoney(amount: number, currencyCode: string, locale: "ru" | "ro") {
  return new Intl.NumberFormat(locale === "ro" ? "ro-MD" : "ru-RU", { style: "currency", currency: currencyCode }).format(amount);
}

function stockText(item: LiveCommerceSelectionItem, locale: "ru" | "ro") {
  const quantity = item.stock?.exactAvailableQuantity;
  if (typeof quantity === "number" && quantity > 0) return locale === "ro" ? `În stoc: ${quantity} buc.` : `В наличии: ${quantity} шт.`;
  if (item.stock?.status === "expected") return locale === "ro" ? "Se așteaptă" : "Ожидается";
  if (item.stock?.status === "out_of_stock") return locale === "ro" ? "Indisponibil" : "Нет в наличии";
  return locale === "ro" ? "Disponibilitatea se confirmă" : "Наличие уточняется";
}
