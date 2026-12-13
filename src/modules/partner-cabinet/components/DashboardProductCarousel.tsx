"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Children, isValidElement, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { PartnerLocale } from "../../partner-locale";
import styles from "./OperationalDashboard.module.css";

export function DashboardProductCarousel({ children, heading, locale }: {
  children: ReactNode;
  heading: ReactNode;
  locale: PartnerLocale;
}) {
  const row = useRef<HTMLDivElement>(null);
  const id = useId();
  const cards = Children.toArray(children);
  const [capacity, setCapacity] = useState(1);
  const [anchor, setAnchor] = useState(0);
  const page = Math.floor(Math.min(anchor, cards.length - 1) / capacity);
  const start = page * capacity;
  const pages = Math.ceil(cards.length / capacity);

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

  const control = "inline-flex size-10 items-center justify-center rounded-md border border-zinc-200 text-emerald-800 enabled:hover:bg-emerald-50 focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:text-zinc-300";
  return <>
    <div className={`${styles.carouselHeading} flex flex-wrap items-center gap-x-3 gap-y-1`}>
      <div className="min-w-0 flex-1 basis-72">{heading}</div>
      {pages > 1 && <div className="ml-auto flex items-center gap-2" data-carousel-controls>
        <button aria-controls={id} aria-label={locale === "ro" ? "Pagina anterioară de produse" : "Предыдущая страница товаров"}
          className={control} disabled={page === 0} onClick={() => setAnchor(start - capacity)} type="button">
          <ChevronLeft aria-hidden className="size-5" />
        </button>
        <span aria-atomic="true" aria-live="polite" className="text-xs tabular-nums text-zinc-600">{page + 1} / {pages}</span>
        <button aria-controls={id} aria-label={locale === "ro" ? "Pagina următoare de produse" : "Следующая страница товаров"}
          className={control} disabled={page + 1 === pages} onClick={() => setAnchor(start + capacity)} type="button">
          <ChevronRight aria-hidden className="size-5" />
        </button>
      </div>}
    </div>
    <div className={styles.productRow} data-product-carousel id={id} ref={row}
      style={{ gridTemplateColumns: `repeat(${capacity}, minmax(0, 1fr))` }}>
      {cards.map((card, index) => (
        <div className="min-w-0" hidden={index < start || index >= start + capacity}
          key={isValidElement(card) ? card.key : index}>{card}</div>
      ))}
    </div>
  </>;
}
