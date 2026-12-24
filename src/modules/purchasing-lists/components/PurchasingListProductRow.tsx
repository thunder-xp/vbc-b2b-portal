import { ArrowDown, ArrowUp, Check, LoaderCircle, ShoppingCart } from "lucide-react";
import Link from "next/link";

import { CatalogProductCardFrame } from "../../catalog/components/CatalogProductCardFrame";
import { PartnerCardMedia } from "../../catalog/components/PartnerCardMedia";
import { PartnerCardPrices } from "../../catalog/components/ProductPricingBlock";
import { ProductAvailabilityBlock } from "../../catalog/components/ProductAvailabilityBlock";
import cardStyles from "../../catalog/components/ProductCard.module.css";
import { CatalogCardImage } from "../../catalog/components/CatalogCardImage";
import { formatPartnerDate, getCatalogCopy, procurementCopy, procurementProductStateLabel, type PartnerLocale } from "../../partner-locale";
import { purchasingListEditorCopy } from "../../partner-locale/purchasing-list-editor-copy";
import { IconActionTooltip } from "../../platform-ui";
import type { PurchasingListLineDto } from "../types";
import { listIconButton, listInput } from "./purchasing-list-presentation";

type RowCartState = "idle" | "pending" | "success" | "error";

export function PurchasingListProductRow({ card, favorite, line, locale, editable, selected, first, last, cartAvailable, cartDisabled, cartDisabledReason, cartState, onAddToCart, onSelect, onQuantity, onMove }: {
  card?: boolean;
  favorite?: boolean;
  line: PurchasingListLineDto;
  locale: PartnerLocale;
  editable: boolean;
  selected: boolean;
  first: boolean;
  last: boolean;
  cartAvailable: boolean;
  cartDisabled: boolean;
  cartDisabledReason: string | null;
  cartState: RowCartState;
  onAddToCart: () => void;
  onSelect: (checked: boolean) => void;
  onQuantity: (quantity: number) => void;
  onMove: (direction: -1 | 1) => void;
}) {
  const copy = procurementCopy(locale);
  const editorCopy = purchasingListEditorCopy(locale);
  const href = line.slug ? `/cabinet/catalog/${line.slug}` : "/cabinet/catalog";
  const showStateWarning = line.state !== "available"
    && (line.availableStock === null || line.quantity > line.availableStock);
  const selection = <label className="inline-flex size-11 cursor-pointer items-center justify-center self-start xl:self-center">
      <input aria-label={`${copy.select}: ${line.productName}`} checked={selected} className="size-4 accent-emerald-700" onChange={(event) => onSelect(event.target.checked)} type="checkbox" />
    </label>;
  const quantity = <label className="col-span-2 row-start-3 text-xs text-zinc-500 xl:col-span-1 xl:row-start-auto xl:self-start" data-row-quantity>
      {copy.quantity}
      <input className={`${listInput} mt-1`} disabled={!editable} max={9999} min={1} onChange={(event) => onQuantity(Number(event.target.value))} type="number" value={line.quantity} />
    </label>;
  const moving = editable ? <>
        <button aria-label={copy.moveUp} className={listIconButton} disabled={first} onClick={() => onMove(-1)} title={copy.moveUp} type="button"><ArrowUp aria-hidden="true" className="size-4" /></button>
        <button aria-label={copy.moveDown} className={listIconButton} disabled={last} onClick={() => onMove(1)} title={copy.moveDown} type="button"><ArrowDown aria-hidden="true" className="size-4" /></button>
      </> : null;

  if (card) {
    const catalog = getCatalogCopy(locale);
    const confirmed = cartState === "success";
    return <li data-product-row>
      <CatalogProductCardFrame
        className={cardStyles.card}
        media={<PartnerCardMedia sku={line.sku}>
          <Link className="absolute inset-0" href={href} prefetch={false}>
            <CatalogCardImage contain alt={line.productName} sizes="(max-width: 639px) 50vw, 33vw" src={line.imageUrl} />
          </Link>
          <div className="absolute right-0 top-0">{selection}</div>
        </PartnerCardMedia>}
        title={<Link className="block" href={href} prefetch={false}>{line.productName}</Link>}
        context={<>
          {showStateWarning && <p className="text-xs text-zinc-600">{procurementProductStateLabel(locale, line.state)}</p>}
          <details className="text-xs">
            <summary className="cursor-pointer py-2 font-semibold">{copy.quantity} · {line.quantity}</summary>
            {quantity}
            <div className="mt-1 flex gap-1">{moving}</div>
          </details>
        </>}
        commercial={<PartnerCardPrices locale={locale}
          showPartnerPrice={Boolean(line.currentPartnerCurrencyCode)} showRetailPrice={Boolean(line.currentRetailPrice || !line.currentPartnerCurrencyCode)}
          partner={line.currentPartnerPrice} retail={line.currentRetailPrice} msrp={line.currentMsrpPriceUsd}
          equivalent={line.currentPartnerCurrencyCode === "USD" ? line.currentPartnerPriceMdl ?? catalog.mdlUnavailable : null}
        />}
        availability={<ProductAvailabilityBlock strip locale={locale} stock={line.stockStatus ? {
          status: line.stockStatus, exactAvailableQuantity: line.availableStock,
          expectedArrival: { expectedDate: line.expectedArrivalDate },
        } : null} />}
        actionsClassName={cardStyles.buy}
        actions={cartAvailable && <div>
          <button type="button" className="disabled:opacity-60" data-product-card-primary-action data-row-cart-action
            data-cart-confirmed={confirmed || undefined} aria-busy={cartState === "pending"}
            disabled={cartDisabled} title={cartDisabledReason ?? editorCopy.addItemToCart} onClick={onAddToCart}>
            {confirmed ? catalog.addedToCart : cartState === "pending" ? catalog.adding : catalog.addToCart}
          </button>
          {cartState === "error" && <p role="alert" className="text-xs text-rose-700">{editorCopy.itemAddFailed}</p>}
        </div>}
      />
    </li>;
  }
  return <li className="grid grid-cols-[44px_52px_minmax(0,1fr)] items-center gap-x-2 gap-y-2 p-3 xl:grid-cols-[44px_52px_minmax(0,1fr)_112px_136px_120px_132px] xl:gap-x-3" data-product-row>
    {selection}
    <Link href={href} prefetch={false} className="relative size-[52px] overflow-hidden rounded border border-zinc-200 bg-zinc-50" data-row-image>
      <CatalogCardImage contain alt={line.productName} sizes="52px" src={line.imageUrl} />
    </Link>
    <div className="min-w-0" data-row-identity>
      <Link className="block break-words text-sm font-semibold leading-5 text-zinc-950 hover:text-emerald-700" href={href} prefetch={false}>{line.productName}</Link>
      <p className={favorite ? cardStyles.sku : `mt-0.5 ${cardStyles.sku}`}>{line.sku}</p>
      {showStateWarning ? <p className="mt-0.5 text-xs font-medium text-amber-700">{procurementProductStateLabel(locale, line.state)}</p> : null}
    </div>
    {quantity}
    <div className="col-span-2 col-start-1 row-start-2 min-w-0 text-xs xl:col-span-1 xl:col-start-auto xl:row-start-auto xl:self-start" data-row-price>
      <span className="block text-zinc-500">{line.currentPartnerPrice ? copy.partnerPrice : copy.retailPrice}</span>
      <p className={line.currentPartnerPrice || line.currentRetailPrice
        ? `mt-1 tabular-nums [overflow-wrap:anywhere] ${line.currentPartnerPrice ? cardStyles.primary : cardStyles.amount}`
        : "mt-1 text-sm font-semibold text-zinc-950 xl:flex xl:min-h-11 xl:items-center"}>{line.currentPartnerPrice ?? line.currentRetailPrice ?? copy.priceUnavailable}</p>
    </div>
    <div className="col-start-3 row-start-2 min-w-0 text-xs xl:col-start-auto xl:row-start-auto xl:self-start" data-row-stock>
      <span className="block text-zinc-500">{copy.availability}</span>
      <p className={cardStyles.stock} data-stock={line.state === "available" ? "in_stock" : line.state === "temporarily_unavailable" && line.availableStock !== null ? "out_of_stock" : "pending"}>{line.availableStock ?? copy.pending}</p>
      {line.expectedArrivalDate ? <p className="text-xs text-zinc-500">{copy.arrival}: {formatPartnerDate(line.expectedArrivalDate, locale)}</p> : null}
    </div>
    <div className="col-start-3 row-start-3 flex justify-end self-end xl:col-start-auto xl:row-start-auto xl:self-center" data-row-actions>
      {cartAvailable ? <>
        <IconActionTooltip align="end" label={cartDisabledReason ?? editorCopy.addItemToCart}>
          <button
            aria-busy={cartState === "pending"}
            aria-label={cartDisabledReason ? `${editorCopy.addItemToCart}. ${cartDisabledReason}` : editorCopy.addItemToCart}
            className={`${listIconButton} ${cartState === "success" ? "bg-emerald-50 text-emerald-700" : cartState === "error" ? "bg-rose-50 text-rose-700" : ""}`}
            data-cart-state={cartState}
            data-row-cart-action
            disabled={cartDisabled}
            onClick={onAddToCart}
            type="button"
          >
            {cartState === "pending"
              ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
              : cartState === "success"
                ? <Check aria-hidden="true" className="size-4" />
                : <ShoppingCart aria-hidden="true" className="size-4" />}
          </button>
        </IconActionTooltip>
        <span aria-live="polite" className="sr-only" data-row-cart-feedback>
          {cartState === "success" ? editorCopy.itemAddedToCart : cartState === "error" ? editorCopy.itemAddFailed : ""}
        </span>
      </> : null}
      {moving}
    </div>
  </li>;
}
