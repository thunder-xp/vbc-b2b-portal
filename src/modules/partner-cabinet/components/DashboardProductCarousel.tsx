"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";

import { OpportunityImpressions } from "../../commercial-opportunities/components/OpportunityImpressions";
import type { CommercialOpportunity } from "../../commercial-opportunities/types";
import type { PartnerLocale } from "../../partner-locale";
import type { DashboardCursor } from "../services/workspace-home.service";
import styles from "./OperationalDashboard.module.css";

type Card = {
  id: string;
  content: ReactNode;
  impression?: Pick<CommercialOpportunity, "id" | "type"> & { product?: { id: string } | null };
};
type Page = { items: Card[]; next: DashboardCursor | null };

export function DashboardProductCarousel({ items, next, heading, action, locale, loadPageAction, sourceCount }: Page & {
  heading: ReactNode;
  sourceCount?: number;
  action: ReactNode;
  locale: PartnerLocale;
  loadPageAction?: (cursor: DashboardCursor) => Promise<Page>;
}) {
  const row = useRef<HTMLDivElement>(null);
  const id = useId();
  const [capacity, setCapacity] = useState(1);
  const [anchor, setAnchor] = useState(0);
  const [extra, setExtra] = useState<Page | null>(null);
  const [pending, transition] = useTransition();
  const [failed, setFailed] = useState(false);
  const cards = extra ? items.concat(extra.items) : items;
  const cursor = extra ? extra.next : next;
  const page = Math.floor(Math.min(anchor, Math.max(0, cards.length - 1)) / capacity);
  const start = page * capacity;
  const pages = Math.max(1, Math.ceil(cards.length / capacity));
  // A mixed source may not have an exact unique total until its last batch.
  const totalPages = cursor && sourceCount ? Math.max(pages, Math.ceil(sourceCount / capacity)) : pages;
  const visible = cards.slice(start, start + capacity);
  const impressions = visible.flatMap(({ impression }) => impression ? [impression] : []);
  const ro = locale === "ro";

  useLayoutEffect(() => {
    const element = row.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
      const cardWidth = 228;
      setCapacity(Math.max(1, Math.min(5, Math.floor((element.clientWidth + gap) / (cardWidth + gap)))));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function advance() {
    const target = cards.length < capacity ? 0 : start + capacity;
    setFailed(false);
    if (!cursor || target + capacity <= cards.length) {
      setAnchor(target);
      return;
    }
    transition(async () => {
      let nextPage: DashboardCursor | null = cursor;
      const seen = new Set(cards.map((item) => item.id));
      const appended = [...(extra?.items ?? [])];
      let requests = 0;
      try {
        // The rotated first batch and different discovery signals can overlap.
        // Advance by raw source positions, but count only unique eligible cards.
        while (loadPageAction && nextPage && seen.size < target + capacity && requests++ < 3) {
          const result: Page = await loadPageAction(nextPage);
          for (const item of result.items) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            appended.push(item);
          }
          nextPage = result.next;
        }
        setExtra({ items: appended, next: nextPage });
        if (seen.size > target && (!nextPage || seen.size >= target + capacity)) setAnchor(target);
      } catch {
        setFailed(true);
      }
    });
  }

  const control = "inline-flex size-10 items-center justify-center rounded-md border border-zinc-200 text-emerald-800 enabled:hover:bg-emerald-50 focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:text-zinc-300";
  return <>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1" data-dashboard-section-heading>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3">{heading}</div>
      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {action}
        <div className="flex items-center gap-2" data-carousel-controls>
          <button aria-controls={id} aria-label={ro ? "Pagina anterioară de produse" : "Предыдущая страница товаров"}
            className={control} disabled={pending || page === 0} onClick={() => setAnchor(start - capacity)} type="button">
            <ChevronLeft aria-hidden className="size-5" />
          </button>
          <span aria-atomic="true" aria-live="polite" className="text-xs tabular-nums text-zinc-600">
            {pending ? "…" : `${page + 1} / ${totalPages}${cursor && !sourceCount ? "+" : ""}`}
          </span>
          <button aria-controls={id} aria-label={ro ? "Pagina următoare de produse" : "Следующая страница товаров"}
            className={control} disabled={pending || (!cursor && page + 1 === pages)} onClick={advance} type="button">
            <ChevronRight aria-hidden className="size-5" />
          </button>
        </div>
      </div>
    </div>
    {failed && <p className="text-sm text-rose-800" role="alert">{ro ? "Încercați din nou." : "Не удалось загрузить товары. Повторите попытку."}</p>}
    {impressions.length > 0 && <OpportunityImpressions opportunities={impressions} route="/cabinet" />}
    <div aria-busy={pending} className={styles.productRow} data-product-carousel id={id} ref={row}
      style={{ gridTemplateColumns: `repeat(${capacity}, minmax(0, 1fr))` }}>
      {visible.map(({ id, content }) => (
        <div className="min-w-0" data-dashboard-product={id} key={id}>{content}</div>
      ))}
    </div>
  </>;
}