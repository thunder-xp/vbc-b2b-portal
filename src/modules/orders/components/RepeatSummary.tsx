"use client";

import { ArrowRight, ShoppingCart, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLiveCommerceSelection } from "../../catalog/components/LiveCommerceSelectionProvider";
import { usePartnerLocale } from "../../partner-locale";
import { inspectRepeatSelection } from "../actions/repeat-preview.action";
import { matchCounts, previewTotal, type RepeatCheck } from "../services/repeat-preview";
import { useCartWorkspace } from "./CartWorkspaceProvider";
import { CartSelector } from "./CartWorkspaceControls";
import styles from "./RepeatSelection.module.css";

type Props = { prices: Map<string, number | null>; show: boolean };

export function RepeatSummary(props: Props) {
  const { active, busy } = useCartWorkspace();
  // Reset checked quantities and discard pending replies even for A → B → A.
  return <Summary key={busy ? "busy" : active?.id ?? "none"} {...props} />;
}

function Summary({ prices, show }: Props) {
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
  const pending = useRef(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<{ source: typeof items; rows: RepeatCheck[] }>();
  const checked = result?.source === items ? result.rows : null;
  const cartId = active && !active.submitting && !busy ? active.id : null;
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
  }, [scope, cartId, ids]);

  async function check() {
    if (!scope || !cartId || pending.current || !items.length) return;
    pending.current = true;
    setLoading(true);
    setResult(undefined);
    setFailed(false);
    try {
      const data = await inspectRepeatSelection(scope, cartId, items.map(({ id, quantity }) => ({ id, quantity })), true);
      if (!data?.review) throw new Error();
      setResult({ source: items, rows: data.review });
      setCounts(matchCounts(items.map(item => item.id), data.existing));
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  const amounts = checked ? new Map(checked.map(row => [row.id, row.price])) : prices;
  const total = previewTotal(items, amounts);
  const money = (amount: number) => new Intl.NumberFormat(ro ? "ro-MD" : "ru-RU", { style: "currency", currency: "MDL" }).format(amount);
  const unavailable = ro ? "De confirmat" : "Уточняется";
  const title = ro ? "De adăugat" : "К добавлению";
  const verify = ro ? "Verifică selecția" : "Проверить подбор";
  const cartName = active ? name : ro ? "Coș indisponibil" : "Корзина недоступна";
  const body = <div className={styles.inner}>
    <h2><ShoppingCart size={23} aria-hidden />{checked ? (ro ? "Verificați cantitățile" : "Проверьте количество") : title}</h2>
    <div>{ro ? "Coș" : "Корзина"} · <b>{cartName}</b></div>
    {(workspace?.carts.length ?? 0) > 1 && <div>
      <CartSelector manage />
      <small>{ro ? "Se schimbă coșul activ în tot cabinetul." : "Выбор меняет активную корзину всего кабинета."}</small>
    </div>}
    {!cartId && <p role="status">{busy && workspace ? "…" : ro ? "Coș indisponibil sau blocat" : "Корзина недоступна или заблокирована"}</p>}
    {!items.length && <p>{ro ? "Selectați produse din listă." : "Отметьте товары в списке."}</p>}
    <ul className={styles.lines}>
      {items.map((item, index) => {
        const row = checked?.[index];
        const price = amounts.get(item.id);
        const before = row?.before ?? counts?.get(item.id);
        return <li key={item.id}>
          <div><b>{item.name} × {item.quantity}</b>
            <small>SKU {item.sku}{!prices.has(item.id) && (ro ? " · în afara listei" : " · вне выдачи")}</small>
            {show && <strong>{price ? money(price * item.quantity) : unavailable}</strong>}
            <div className={styles.match}>
              {ro ? "Era" : "Было"} {before ?? "—"} → {ro ? "Adăugăm" : "Добавим"} {item.quantity} → <b>{ro ? "Va fi" : "Станет"} {before === undefined ? "—" : before + item.quantity}</b>
            </div>
            {row && show && prices.has(item.id) && prices.get(item.id) !== row.price &&
              <small>{ro ? "Preț modificat" : "Цена изменилась"}</small>}
            {row && <>
              {row.available !== null && <small>{ro ? "În stoc" : "В наличии"} {row.available}</small>}
              {(row.status !== "available" || row.after > 9999 || (row.available !== null && row.available < row.after)) &&
                <small>{ro ? "Verificați disponibilitatea și condițiile." : "Уточните доступность и условия."}</small>}
            </>}
          </div>
          <button type="button" disabled={loading} aria-label={(ro ? "Elimină " : "Убрать ") + item.name}
            onClick={() => setQuantity(item, 0)}><Trash2 size={17} /></button>
        </li>;
      })}
    </ul>
    <div aria-live="polite">
      {title} · {items.length}
      {show && !!items.length && <strong className={styles.total}>{total === null ? unavailable : money(total)}</strong>}
      <small>{ro ? "Estimare pentru selecție, fără restul coșului." : "Предварительно, без остальных товаров корзины."}</small>
    </div>
    {failed && <p role="alert">{ro ? "Verificarea a eșuat. Reîncărcați pagina." : "Не удалось проверить подбор. Обновите страницу."}</p>}
    {checked && <p role="status" data-smart-preview className={styles.note}>
      {ro ? "Coșul nu a fost modificat. Adăugarea în grup nu este disponibilă. Folosiți repetarea individuală."
        : "Корзина не изменена. Групповое добавление пока недоступно. Используйте повтор по одной позиции."}
    </p>}
    <button className={styles.primary} type="button" data-smart-check disabled={!cartId || loading || !items.length} onClick={check}>
      {loading ? "…" : verify} <ArrowRight size={18} />
    </button>
  </div>;

  if (!mobile) return <aside className={styles.side}>{body}</aside>;
  return <>
    <button type="button" data-smart-dock className={styles.dock} onClick={() => dialog.current?.showModal()}>
      <span>{cartName}<small>{items.length}{show && total !== null ? " · " + money(total) : ""}</small></span>
      <b>{ro ? "Verifică" : "Проверить"} →</b>
    </button>
    <dialog ref={dialog} className={styles.sheet} aria-label={title}>
      <button type="button" className={styles.close} aria-label={ro ? "Închide" : "Закрыть"} onClick={() => dialog.current?.close()}><X /></button>
      {body}
    </dialog>
  </>;
}
