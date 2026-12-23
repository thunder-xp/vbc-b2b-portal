"use client";

import { useRouter } from "next/navigation";
import { Check, Ellipsis, Minus, Plus, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { CatalogPresentation } from "../../catalog/components/CatalogPresentation";
import { CatalogViewSwitcher } from "../../catalog/components/CatalogViewSwitcher";
import { ProductThumbnail } from "../../catalog/components/ProductThumbnail";
import { useLiveCommerceSelection } from "../../catalog/components/LiveCommerceSelectionProvider";
import { toLiveCommerceSelectionProduct, LIVE_COMMERCE_SELECTION_MAX_PRODUCTS } from "../../catalog/services/live-commerce-selection";
import { usePartnerLocale } from "../../partner-locale";
import { formatBusinessAmount } from "../../platform-ui/formatters";
import { exactRepeatQuantity, REPEAT_QUOTE_CURRENCY } from "../services/repeat-preview";
import { RepeatSummary } from "./RepeatSummary";
import styles from "./RepeatSelection.module.css";

export function RepeatPeriod({ active, periods }: { active: number | null; periods: { days: number; href: string }[] }) {
  const ro = usePartnerLocale() === "ro";
  const router = useRouter();
  return <select className={styles.period} aria-label={ro ? "Perioada" : "Период"} value={active ?? ""}
    onChange={event => {
      const match = periods.find(p => p.days === Number(event.currentTarget.value));
      if (match) router.push(match.href, { scroll: false });
    }}>
    {!active && <option value="" disabled>{ro ? "Ultimul an" : "За год"}</option>}
    {periods.map(({ days }) => <option key={days} value={days}>{days} {ro ? "zile" : "дней"}</option>)}
  </select>;
}

export function RepeatToggle() {
  const { hydrated, scope, choosing, choose } = useLiveCommerceSelection();
  const ro = usePartnerLocale() === "ro";
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!choosing) return;
    function close(e: KeyboardEvent) {
      if (e.key !== "Escape" || document.querySelector("dialog[open], :popover-open") || e.defaultPrevented) return;
      choose(false);
      toggle.current?.focus();
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [choose, choosing]);
  return <button type="button" ref={toggle} aria-pressed={choosing} className={styles.toggle}
    disabled={!hydrated || !scope} data-smart-toggle aria-label={choosing ? (ro ? "Ieși din selecție" : "Выйти из подбора") : undefined} onClick={() => choose(!choosing)}>
    {choosing ? <><X size={18} aria-hidden /><span>{ro ? "Ieși din selecție" : "Выйти из подбора"}</span></>
      : <><Check size={18} aria-hidden />{ro ? "Selectează mai multe" : "Выбрать несколько"}</>}
  </button>;
}

function Counter({ name, quantity, change, disabled }: {
  name: string; quantity: number; change: (n: number) => void; disabled: boolean;
}) {
  const ro = usePartnerLocale() === "ro";
  const [draft, setDraft] = useState<string>();
  const invalid = draft !== undefined && !/^\d{1,4}$/.test(draft);
  return <div className={styles.step}>
    <button type="button" aria-label={(ro ? "Scade " : "Уменьшить ") + name} disabled={!quantity}
      onClick={() => change(quantity - 1)}><Minus size={17} /></button>
    <input inputMode="numeric" aria-label={(ro ? "Cantitate " : "Количество ") + name}
      disabled={disabled} aria-invalid={invalid} value={draft ?? quantity}
      onFocus={e => e.currentTarget.select()} onBlur={() => setDraft(undefined)}
      onChange={e => {
        const value = e.currentTarget.value;
        setDraft(value);
        if (/^\d{1,4}$/.test(value)) change(Number(value));
      }} />
    <button type="button" aria-label={(ro ? "Crește " : "Увеличить ") + name} disabled={disabled || quantity >= 9999}
      onClick={() => change(quantity + 1)}><Plus size={17} /></button>
    {invalid && <small role="alert">0–9999</small>}
  </div>;
}

type History = { last: number; date: string; enabled: boolean; alternatives: boolean };

export function RepeatSelection({ controls, catalogLabel, history, preferList, ...catalog }: ComponentProps<typeof CatalogPresentation> & {
  controls: ReactNode; catalogLabel: string; history: History[]; preferList: boolean;
}) {
  const selection = useLiveCommerceSelection();
  const ro = usePartnerLocale() === "ro";
  const [mode, setMode] = useState(preferList ? "list" : catalog.initialMode);
  const [denied, setDenied] = useState(false);
  if (denied) return <p role="alert">{ro ? "Accesul s-a schimbat. Reîncărcați pagina." : "Доступ изменился. Обновите страницу."}</p>;
  if (!selection.choosing || !catalog.capabilities.canAddToOrder) return <>{controls}<CatalogPresentation {...catalog} /></>;
  const show = catalog.capabilities.showPartnerPrice === true;
  const prices = new Map(catalog.products.map(({ id }) =>
    [id, show ? catalog.commercialViews[id]?.partnerCheckoutPriceMdl?.amount ?? null : null]));
  return <div className={styles.workspace} data-smart>
    <RepeatSummary onDenied={() => setDenied(true)} prices={prices} show={show} canReview={show && !!catalog.capabilities.showStock}
      renderList={amounts => <section className={styles.products} inert={!!selection.operation}>
      <div className={styles.toolbar}>
        {controls}
        <div className={styles.options}>
          <div className={styles.categories}>{catalog.quickLinks}</div>
          <div className={styles.switcher}><CatalogViewSwitcher mode={mode} onChange={setMode} /></div>
          <button type="button" className={styles.more} popoverTarget="repeat-options" aria-label={ro ? "Alte opțiuni" : "Другие действия"}><Ellipsis /></button>
          <div id="repeat-options" popover="auto" className={styles.menu}>
            <CatalogViewSwitcher mode={mode} onChange={setMode} />
            <Link href="/cabinet/catalog" prefetch={false}>{catalogLabel}</Link>
            {catalog.quickLinks}
          </div>
        </div>
      </div>
      {mode === "list" && catalog.products.length > 0 && <div className={styles.columns}>
        <span>{ro ? "Produs" : "Товар"}</span><span>{ro ? "Ultima dată" : "В прошлый раз"}</span>
        <span>{show && (ro ? "Prețul dvs." : "Ваша цена")}</span><span>{ro ? "Adăugați" : "Добавить"}</span>
      </div>}
      {selection.items.length >= LIVE_COMMERCE_SELECTION_MAX_PRODUCTS && <p role="status">{ro ? "Limită de 50 de produse" : "Выбрано 50 товаров — это максимум"}</p>}
      {!catalog.products.length && catalog.emptyState}
      <div className={mode === "cards" ? styles.cards : undefined}>
        {catalog.products.map((product, index) => {
          const { id, name, sku, imageUrl, slug } = product;
          const slot = catalog.productSlots?.[id];
          if (slot?.replacement) return <div key={id}>{slot.replacement}</div>;
          const previous = history[index];
          // Order history currently has no matching unit/pack evidence.
          const exact = exactRepeatQuantity(previous.last);
          const quantity = selection.items.find(item => item.id === id)?.quantity ?? 0;
          const full = !quantity && selection.items.length >= LIVE_COMMERCE_SELECTION_MAX_PRODUCTS;
          const view = catalog.commercialViews[id];
          const amount = amounts.get(id);
          const change = (n: number) => selection.setQuantity(toLiveCommerceSelectionProduct({
            id, name, sku, imageUrl, slug, commercialView: show ? view : null,
          }), n);
          const last = (ro ? "Anterior " : "Брали ") + previous.last;
          return <article className={styles.row} key={id} data-smart-row={sku} data-selected={quantity > 0} data-priced={show}>
            <label className={styles.tick}><input type="checkbox" checked={quantity > 0} aria-label={name}
              disabled={full || (!quantity && !previous.enabled)} onChange={e => change(e.target.checked ? 1 : 0)} /></label>
            <div className={styles.photo}><ProductThumbnail src={imageUrl} sizes="70px" alt="" fit="contain" /></div>
            <div className={styles.product}>
              <Link prefetch={false} href={"/cabinet/catalog/" + slug + "?returnTo=" + encodeURIComponent(catalog.detailReturnHref ?? "/cabinet/repeat-purchase")}>{name}</Link>
              <small>SKU {sku}</small>
              {(!previous.enabled || previous.alternatives) && slot?.context}
            </div>
            <div className={styles.last}>
              {exact && previous.enabled ? <button type="button" disabled={full} onClick={() => change(exact)}>{last}</button> : last}
              <small>{previous.date}</small>
              {!exact && previous.enabled && <small>
                {quantity > 0
                  ? (ro ? "Manual · ambalaj neconfirmat" : "Вручную · упаковка не подтверждена")
                  : <>{ro ? "Introduceți cantitatea manual" : "Укажите количество вручную"}
                    <button className={styles.help} type="button" popoverTarget={"pack-" + id}
                      aria-label={ro ? "De ce manual?" : "Почему вручную?"}>?</button>
                    <span id={"pack-" + id} className={styles.hint} popover="auto">
                      {ro ? "Ambalajul comenzii anterioare nu este confirmat." : "Упаковка предыдущего заказа не подтверждена."}
                    </span>
                  </>}
              </small>}
            </div>
            {show && <strong>{amount == null ? (ro ? "Preț de confirmat" : "Цена уточняется") : formatBusinessAmount(amount, REPEAT_QUOTE_CURRENCY)}</strong>}
            {previous.enabled ? <Counter quantity={quantity} disabled={full} change={change} name={name} />
              : <span>{ro ? "Indisponibil" : "Недоступно"}</span>}
          </article>;
        })}
      </div>
    </section>} />
  </div>;
}
