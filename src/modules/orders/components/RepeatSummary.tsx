"use client";

import Link from "next/link";
import { formatBusinessAmount } from "../../platform-ui/formatters";
import { ArrowRight, CheckCircle2, Info, ShoppingCart, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLiveCommerceSelection } from "../../catalog/components/LiveCommerceSelectionProvider";
import { usePartnerLocale } from "../../partner-locale";
import { inspectRepeatSelection } from "../actions/repeat-preview.action";
import { useRepeatBatch } from "./useRepeatBatch";
import { matchCounts, previewTotal, REPEAT_QUOTE_CURRENCY } from "../services/repeat-preview";
import { useCartWorkspace } from "./CartWorkspaceProvider";
import { CartSelector } from "./CartWorkspaceControls";
import styles from "./RepeatSelection.module.css";

type Props = {
  onDenied: () => void;
  prices: Map<string, number | null>;
  show: boolean;
  canReview: boolean;
  renderList?: (amounts: ReadonlyMap<string, number | null>) => ReactNode;
};

export function RepeatSummary(props: Props) {
  const { active } = useCartWorkspace();
  const { scope } = useLiveCommerceSelection();
  // Changing the destination discards the old review. A pending write belongs
  // to the shared selection, so it survives navigation and can be reconciled.
  return <Summary key={JSON.stringify([scope, active?.id, props.show, props.canReview])} {...props} />;
}

function Summary({ onDenied, prices, show, canReview, renderList }: Props) {
  const ro = usePartnerLocale() === "ro";
  const { items, setQuantity, scope } = useLiveCommerceSelection();
  const { active, name, workspace, busy } = useCartWorkspace();
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const query = matchMedia("(max-width:1199px)");
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [submittedHeight, setSubmittedHeight] = useState<number>();
  const cartId = active && !active.submitting ? active.id : null;
  const { run, loading, ready, message, retry, operation, previous, recheck, quotes, baseline } = useRepeatBatch(cartId, onDenied, prices);
  const checked = ready?.rows;
  const [counts, setCounts] = useState<Map<string, number>>();
  // One bounded lookup per visible product set or cart. Never key by quantity.
  const ids = [...new Set([...items.map(item => item.id), ...prices.keys()])].slice(0, 50).sort().join(",");
  useEffect(() => {
    if (!scope || !cartId || !ids) return;
    let disposed = false;
    const keys = ids.split(",");
    void inspectRepeatSelection(scope, cartId, keys.map(id => ({ id, quantity: 1 })), false)
      .then(data => { if (!disposed && data) setCounts(matchCounts(keys, data.existing)); })
      .catch(() => undefined);
    return () => { disposed = true; };
  }, [scope, cartId, ids, recheck]);

  // A null review quote is authoritative too. Never fall back to a page
  // amount for a row that no longer has a confirmed commercial price.
  const amounts = new Map(prices);
  for (const row of quotes ?? []) amounts.set(row.id, row.price);
  // Use the same reviewed map for both totals and the product list.
  const total = previewTotal(items, amounts);
  const money = (amount: number) => formatBusinessAmount(amount, REPEAT_QUOTE_CURRENCY);
  const unavailable = ro ? "Sumă neconfirmată" : "Сумма не подтверждена";
  const title = ro ? "De adăugat" : "К добавлению";
  const cartName = active ? name : ro ? "Coș indisponibil" : "Корзина недоступна";
  const changed = message === "changed" && !!ready;
  const applied = message === "applied";
  const verify = operation ? retry ? (ro ? "Reîncearcă aceeași cerere" : "Повторить тот же запрос")
    : (ro ? "Verifică rezultatul" : "Проверить результат")
    : ready?.intent ? changed ? (ro ? "Confirmă și adaugă" : "Подтвердить и добавить")
      : (ro ? "Adaugă în coș" : "Добавить в корзину")
    : ro ? "Verifică selecția" : "Проверить подбор";
  const positions = ro ? "poz." : "поз.";
  const unit = ro ? "buc." : "шт.";
  // Only an authorized review with a proof establishes a common STANDARD order unit.
  const units = ready?.intent ? ready.rows.reduce((n, row) => n + row.added, 0) : null;
  const lineLabel = ro ? (items.length === 1 ? "poziție" : "poziții")
    : ({ one: "позиция", few: "позиции", many: "позиций" } as Record<string, string>)[new Intl.PluralRules("ru").select(items.length)];
  const success = ro ? "Adăugat. Deschidem coșul…" : "Добавлено. Открываем корзину…";
  function confirm() {
    // Keep the desktop panel steady as the acknowledged selection is cleared.
    if (!mobile && (ready?.intent || operation)) setSubmittedHeight(panel.current?.offsetHeight);
    void run();
  }
  const body = <div ref={panel} className={styles.inner} data-review={!!checked}
    style={!mobile && (applied || (loading && !!operation)) ? { height: submittedHeight } : undefined}>
    {applied ? <div className={styles.success} role="status" data-smart-success>
      <CheckCircle2 size={42} aria-hidden />
      <h2>{success}</h2><b>{cartName}</b>
      <Link prefetch={false} href="/cabinet/cart">{ro ? "Deschide coșul" : "Открыть корзину"} <ArrowRight size={17} /></Link>
    </div> : <>
      <div className={styles.heading}>
        <h2><ShoppingCart size={23} aria-hidden />{checked ? (ro ? "Verificați cantitățile" : "Проверьте количество") : title}</h2>
        <div className={styles.selector}><span>{ro ? "Coș" : "Корзина"}</span>
          {(workspace?.carts.length ?? 0) > 1 ? <CartSelector manage /> : <b>{cartName}</b>}
        </div>
        {(workspace?.carts.length ?? 0) > 1 && <small>{ro ? "Se schimbă coșul activ în tot cabinetul." : "Выбор меняет активную корзину всего кабинета."}</small>}
      </div>
      <div className={styles.details} tabIndex={0} role="region" aria-label={title}>
        {!items.length && <p>{ro ? "Selectați produse din listă." : "Отметьте товары в списке."}</p>}
        {!!items.length && <div className={styles.legend} aria-hidden>
          <b>{ro ? "Produs" : "Товар"}</b><span>{ro ? "Era" : "Было"}</span>
          <span>{ro ? "Adăugăm" : "Добавим"}</span><span>{ro ? "Va fi" : "Станет"}</span>
        </div>}
        <ul className={styles.lines}>
          {items.map((item, index) => {
            const row = checked?.[index];
            const prior = previous?.rows.find(value => value.id === item.id);
            const before = row?.before ?? counts?.get(item.id);
            const price = amounts.get(item.id);
            const oldPrice = prior ? prior.price : baseline?.get(item.id);
            const lineTotal = previewTotal([item], amounts);
            const after = row?.after ?? (before === undefined ? undefined : before + item.quantity);
            const priceChange = show && row && price != null && oldPrice != null && price !== oldPrice;
            const quantityChange = !!prior && !!row && prior.before !== row.before;
            const stockChange = prior && row && prior.available !== row.available;
            const warning = !!(row?.problem || quantityChange || priceChange || stockChange);
            return <li key={item.id} data-checked-line data-match={!!before} data-warning={warning}>
              <div className={styles.model}><b>{item.name}</b>
                <small>SKU {item.sku}{!prices.has(item.id) && (ro ? " · în afara listei" : " · вне выдачи")}</small>
              </div>
              <span><span className="sr-only">{ro ? "Era " : "Было "}</span>{before ?? "—"}</span>
              <strong><span className="sr-only">{ro ? "Adăugăm " : "Добавим "}</span>+{item.quantity}</strong>
              <b><span className="sr-only">{ro ? "Va fi " : "Станет "}</span>{after ?? "—"}</b>
              <div className={styles.meta}>
                {show && <b>{lineTotal == null ? unavailable : money(lineTotal)}</b>}
                {row?.available != null && <small>{ro ? "În stoc" : "В наличии"} {row.available}{row.problem !== "unit" && " " + unit}</small>}
              </div>
              <button type="button" disabled={busy || loading || !!operation} aria-label={(ro ? "Elimină " : "Убрать ") + item.name}
                onClick={() => setQuantity(item, 0)}><Trash2 size={16} aria-hidden /></button>
              {warning && <div className={styles.reason} role="alert">
                {quantityChange && <p>{ro ? `În coș erau ${prior.before}, acum sunt ${row.before}. Adăugăm ${row.added}, vor fi ${row.after}.`
                  : `В корзине было ${prior.before}, сейчас ${row.before}. Добавим ещё ${row.added}, станет ${row.after}.`}</p>}
                {priceChange && <p>{ro ? "Preț modificat" : "Цена изменилась"} · {money(oldPrice)} → {money(price)}</p>}
                {stockChange && <p>{ro ? "Stoc modificat" : "Остаток изменился"}</p>}
                {row?.problem && <p>{row.problem === "unit" ? (ro ? "Unitate neconfirmată" : "Единица не подтверждена")
                  : row.problem === "limit" ? (ro ? "Maximum 9 999 în coș" : "Максимум 9 999 в корзине")
                  : row.problem === "stock" ? (ro ? "Stoc insuficient sau neconfirmat" : "Недостаточно товара или остаток не подтверждён")
                  : (ro ? "Preț neconfirmat" : "Цена не подтверждена")}</p>}
              </div>}
            </li>;
          })}
        </ul>
      </div>
      <div className={styles.footer} data-smart-footer>
        <div className={styles.totals} aria-live="polite">
          <div><b>{title}</b><p>{items.length} {lineLabel}{units !== null && ` · ${units} ${unit}`}</p></div>
          {show && !!items.length && <strong className={styles.total}>{total === null ? unavailable : money(total)}</strong>}
        </div>
        {!cartId && <p role="status">{busy && workspace ? "…" : ro ? "Coș indisponibil sau blocat" : "Корзина недоступна или заблокирована"}</p>}
        {!canReview && <p role="status">{ro ? "Acces limitat. Folosiți repetarea individuală." : "Доступ ограничен. Используйте повтор по одной позиции."}</p>}
        {message === "failed" && <p role="alert">{ro ? "Verificați produsele și coșul activ." : "Проверьте товары и активную корзину."}</p>}
        {operation && !loading && <p role="alert">{operation.cart !== cartId
          ? (ro ? "Reveniți la coșul inițial." : "Вернитесь в исходную корзину.")
          : (ro ? "Rezultatul nu este confirmat. Verificați coșul." : "Результат не подтверждён. Проверьте корзину.")}</p>}
        {checked && !loading && <p role={changed || !ready?.intent ? "alert" : "status"} data-smart-preview className={styles.note}>
          {changed || !ready?.intent ? <TriangleAlert size={18} aria-hidden /> : <Info size={18} aria-hidden />}
          <span>{changed && <b>{ro ? "Condițiile s-au schimbat. " : "Условия изменились. "}</b>}
            {ready?.intent ? (ro ? "Verificați cantitățile și prețurile. Selecția dvs. nu a fost încă adăugată." : "Сверьте количество и цены. Ваш подбор ещё не добавлен.")
              : (ro ? "Modificați selecția sau eliminați poziția marcată." : "Измените подбор или уберите отмеченную позицию.")}</span>
        </p>}
        <button type="button" className={styles.primary} data-smart-check data-smart-submit={ready?.intent && !operation ? "true" : undefined}
          disabled={busy || !canReview || !cartId || loading || !items.length || (!!operation && operation.cart !== cartId)} onClick={confirm}>
          {loading ? (operation ? (ro ? "Verificăm rezultatul…" : "Проверяем результат…") : (ro ? "Verificăm…" : "Проверяем…")) : verify} <ArrowRight size={18} />
        </button>
      </div>
    </>}
  </div>;

  const list = renderList?.(amounts);
  if (!mobile) return <>{list}<aside className={styles.side}>{body}</aside></>;
  return <>
    {list}
    <button type="button" data-smart-dock className={styles.dock} onClick={() => dialog.current?.showModal()}>
      <span>{cartName}<small>{applied ? success : <>{items.length} {positions}{show && total !== null ? " · " + money(total) : ""}</>}</small></span>
      {!applied && <b>{ro ? "Verifică" : "Проверить"} <ArrowRight size={16} /></b>}
    </button>
    <dialog ref={dialog} className={styles.sheet} aria-label={title}>
      {!applied && <button type="button" className={styles.close} aria-label={ro ? "Închide" : "Закрыть"} onClick={() => dialog.current?.close()}><X /></button>}
      {body}
    </dialog>
  </>;
}
