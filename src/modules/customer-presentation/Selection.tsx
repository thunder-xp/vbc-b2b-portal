"use client";
import { Check, FilePlus2, GitCompareArrows, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { prepareQuote, Selection } from "./quote";
import { usePartnerLocale } from "../partner-locale";

type Picks = { quote: Selection[]; compare: string[] };
type Basket = Picks & { change: (p: Picks) => void; scope: string; allowed: boolean };
const empty: Picks = { quote: [], compare: [] };
const BasketContext = createContext<Basket | null>(null);
function useBasket() {
  const state = useContext(BasketContext);
  if (!state) throw new Error("Selection context missing");
  return state;
}
export function SelectionProvider({
  children,
  scope,
  allowed,
}: {
  children: ReactNode;
  scope: string;
  allowed: boolean;
}) {
  const key = "nt-customer-" + scope;
  const [state, setState] = useState(empty);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || "null");
      if (Array.isArray(saved?.quote) && Array.isArray(saved?.compare)) queueMicrotask(() => setState(saved));
    } catch {
      /* The selection can still be used in this document. */
    }
  }, [key]);
  function change(p: Picks) {
    setState(p);
    try {
      sessionStorage.setItem(key, JSON.stringify(p));
    } catch {
      /* Storage unavailable */
    }
  }
  return <BasketContext.Provider value={{ ...state, change, scope, allowed }}>{children}</BasketContext.Provider>;
}
export function SelectionLinks() {
  const { quote, compare, allowed } = useBasket();
  const ro = usePartnerLocale() === "ro";
  return (
    <>
      <a href={"/showroom?view=compare&ids=" + compare.join(",")}>
        <GitCompareArrows size={17} />
        {ro ? "Compară" : "Сравнить"} · {compare.length}
      </a>
      {allowed && (
        <a href="/showroom?view=quote">
          <FilePlus2 size={17} />
          {ro ? "Ofertă" : "Предложение"} · {quote.length}
        </a>
      )}
    </>
  );
}
export function ProductActions({ id, priced }: { id: string; priced: boolean }) {
  const { quote, compare, allowed, change } = useBasket();
  const ro = usePartnerLocale() === "ro";
  const selected = compare.includes(id);
  const added = quote.some((s) => s.productId === id);
  const label = ro ? "Compară" : "Сравнить";
  return (
    <div className="mt-auto flex gap-2 pt-2">
      {allowed && priced && (
        <button
          type="button"
          className="cp-action flex-1"
          disabled={!added && quote.length >= 50}
          aria-pressed={added}
          onClick={() =>
            change({
              compare,
              quote: added ? quote.filter((x) => x.productId !== id) : [...quote, { productId: id, quantity: 1 }],
            })
          }
        >
          {added ? <Check size={16} /> : <FilePlus2 size={16} />}
          {added ? (ro ? "În ofertă" : "В предложении") : ro ? "Adaugă în ofertă" : "В предложение"}
        </button>
      )}
      <button
        type="button"
        title={label}
        aria-label={label}
        className="cp-secondary"
        aria-pressed={selected}
        disabled={!selected && compare.length >= 4}
        onClick={() => change({ quote, compare: selected ? compare.filter((x) => x !== id) : [...compare, id] })}
      >
        <GitCompareArrows size={18} />
        {(!allowed || !priced) && label}
      </button>
    </div>
  );
}

type Preview = NonNullable<Awaited<ReturnType<typeof prepareQuote>>>;
export function QuotePreview() {
  const { scope, quote, compare, change } = useBasket();
  const ro = usePartnerLocale() === "ro";
  const [name, setName] = useState(ro ? "Ofertă comercială" : "Коммерческое предложение");
  const [snapshot, setSnapshot] = useState<{ lines: Selection[]; result: Preview; key: string } | null>(null);
  const [status, setStatus] = useState<"idle" | "pending" | "saved" | "error">("idle");
  const [retry, setRetry] = useState(0);
  const preview = snapshot?.lines === quote ? snapshot.result : null;
  const headers = { "content-type": "application/json", "x-selection-scope": scope };
  useEffect(() => {
    if (!quote.length) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await fetch("/showroom/quote", {
          method: "POST",
          headers: { "content-type": "application/json", "x-selection-scope": scope },
          body: JSON.stringify({ action: "preview", selections: quote }),
          signal: controller.signal,
        });
        if (!result.ok) throw new Error();
        const data = await result.json();
        if (!controller.signal.aborted) setSnapshot({ lines: quote, result: data, key: crypto.randomUUID() });
      } catch {
        if (!controller.signal.aborted) setStatus("error");
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [quote, scope, retry]);
  async function save() {
    if (!snapshot || !preview?.total || status !== "idle") return;
    setStatus("pending");
    try {
      const response = await fetch("/showroom/quote", {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "confirm", name, requestKey: snapshot.key, selections: preview.lines }),
      });
      if (!response.ok || !(await response.json()).saved) throw new Error();
      setStatus("saved");
      change({ quote: [], compare });
    } catch {
      setStatus("error");
    }
  }
  if (!quote.length)
    return (
      <p className="cp-panel" role="status">
        {status === "saved"
          ? ro
            ? "Ciornă salvată în devize."
            : "Черновик сохранён в сметах."
          : ro
            ? "Adăugați produse din catalog."
            : "Добавьте товары из каталога."}
      </p>
    );
  return (
    <section className="cp-panel mx-auto grid max-w-4xl gap-4">
      <label className="grid gap-1 text-sm">
        {ro ? "Denumire" : "Название"}
        <input
          className="cp-field"
          maxLength={200}
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={status === "pending"}
        />
      </label>
      {quote.map(({ productId, quantity }, i) => {
        const item = preview?.lines[i];
        return (
          <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200 pb-3" key={productId}>
            <div className="min-w-44 flex-1">
              <strong>{item?.name ?? (preview ? (ro ? "Preț la cerere" : "Цена уточняется") : "…")}</strong>
              <p className="text-sm text-zinc-600">
                {item?.sku} · {item?.price}
              </p>
            </div>
            <input
              type="number"
              className="cp-field w-20"
              min={1}
              max={9999}
              disabled={status === "pending"}
              aria-label={ro ? "Cantitate" : "Количество"}
              value={quantity}
              onChange={(e) =>
                change({
                  compare,
                  quote: quote.map((s) =>
                    s.productId === productId
                      ? { productId, quantity: Math.max(1, Math.min(9999, Math.trunc(Number(e.target.value)))) }
                      : s,
                  ),
                })
              }
            />
            <strong className="tabular-nums">{item?.sum}</strong>
            <button
              className="cp-secondary"
              disabled={status === "pending"}
              aria-label={ro ? "Elimină" : "Удалить"}
              onClick={() => change({ compare, quote: quote.filter((s) => s.productId !== productId) })}
            >
              <Trash2 size={16} />
            </button>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <strong className="text-xl">
          {ro ? "Total" : "Итого"} · {preview?.total ?? "—"}
        </strong>
        {status === "error" ? (
          <button
            className="cp-secondary"
            onClick={() => {
              setSnapshot(null);
              setRetry(retry + 1);
              setStatus("idle");
            }}
          >
            {ro ? "Verificați prețurile din nou" : "Обновить цены и проверить снова"}
          </button>
        ) : (
          <button
            className="cp-action"
            disabled={!preview?.total || !name.trim() || status === "pending"}
            onClick={save}
          >
            {ro ? "Aplică prețurile și salvează un deviz nou" : "Применить цены и сохранить новую смету"}
          </button>
        )}
      </div>
    </section>
  );
}
