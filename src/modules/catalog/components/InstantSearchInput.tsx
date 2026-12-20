import { Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { CATEGORY_LIMIT, type InstantProduct } from "../services/instant-search";
import { ProductThumbnail } from "./ProductThumbnail";

type Category = { id: string; name: string };
type ResponseData<T> = { success: boolean; data: T[]; categoryHints?: string[] };
type SearchResult<T> = ResponseData<T> & { request: string; latencyMs: number };
type Props<T extends InstantProduct> = {
  locale: "ru" | "ro";
  mode: "retail" | "catalog" | "workspace";
  label: string;
  placeholder: string;
  id?: string;
  initialSearch?: string;
  categories?: Category[];
  presentation?:boolean;
  commercial?: (product: T) => ReactNode;
  commercialHeader?: ReactNode;
  details?: (product: T) => ReactNode;
  onSelect?: (productId: string | undefined, latencyMs: number) => void;
};

const labels = {
  ru: { categories: "Категории", products: "Товары", all: "Все результаты в каталоге", empty: "Товары не найдены", error: "Подсказки недоступны", loading: "Поиск…" },
  ro: { categories: "Categorii", products: "Produse", all: "Toate rezultatele din catalog", empty: "Nu s-au găsit produse", error: "Sugestiile nu sunt disponibile", loading: "Se caută…" },
};

function suggestionCategories(products: InstantProduct[], categories: Category[], hints: string[], query: string) {
  const matched = new Map<string, Category>();
  const terms = [query.toLowerCase(), ...hints.map((hint) => hint.toLowerCase())];
  for (const category of categories) {
    if (terms.some((term) => term && category.name.toLowerCase().includes(term))) matched.set(category.id, category);
  }
  for (const product of products) {
    if (product.category) matched.set(product.category.id, product.category);
  }
  return [...matched.values()].slice(0, CATEGORY_LIMIT);
}

// Both wrappers keep their original GET form. Suggestions enhance it without
// intercepting Enter, including exact queries shorter than the typeahead limit.
export function InstantSearchInput<T extends InstantProduct>({
  categories = [], presentation, commercial, commercialHeader, details, id, initialSearch, label, locale, mode, onSelect, placeholder,
}: Props<T>) {
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [request, setRequest] = useState("");
  const [response, setResponse] = useState<SearchResult<T>>();
  const result = response?.request === request ? response : undefined;
  const products = result?.data ?? [];
  const retail = mode === "retail";
  const copy = labels[locale];

  function close() {
    setRequest("");
    setResponse(undefined);
  }

  function requestFor(field: HTMLInputElement) {
    if (composing.current) return;
    const query = field.value.trim();
    if (!field.form || query.length < 2 || query.length > 100) return close();
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(field.form)) {
      if (name !== "search" && typeof value === "string") params.set(name, value);
    }
    params.set("q", query);
    const next = params.toString();
    if (next !== request) {
      setResponse(undefined);
      setRequest(next);
    }
  }

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const form = input.current?.form;
    const timer = window.setTimeout(async () => {
      const started = performance.now();
      const endpoint = retail ? "/api/public-retail/search" : "/api/catalog/search";
      try {
        const res = await fetch(`${endpoint}?${request}`, { cache: "no-store", signal: controller.signal });
        if (!res.ok) throw new Error("Search unavailable");
        const data = await res.json() as ResponseData<T>;
        if (!controller.signal.aborted) setResponse({ ...data, request, latencyMs: performance.now() - started });
      } catch {
        if (!controller.signal.aborted) setResponse({ success: false, data: [], request, latencyMs: performance.now() - started });
      }
    }, 160);
    function outside(event: PointerEvent) {
      if (!form?.contains(event.target as Node)) close();
    }
    document.addEventListener("pointerdown", outside);
    form?.addEventListener("submit", close);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", outside);
      form?.removeEventListener("submit", close);
    };
  }, [request, retail]);

  const open = Boolean(request);
  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    function fit() {
      if (!panel.current || !viewport) return;
      const room = viewport.height + viewport.offsetTop - panel.current.getBoundingClientRect().top - 8;
      panel.current.style.maxHeight = `${Math.min(480, Math.max(148, room))}px`;
      if (room < 148 && input.current === document.activeElement) input.current?.scrollIntoView({ block: "start" });
    }
    fit();
    viewport.addEventListener("resize", fit);
    return () => viewport.removeEventListener("resize", fit);
  }, [open]);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      close();
      input.current?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!open && input.current) return requestFor(input.current);
      const links = Array.from(panel.current?.querySelectorAll("a") ?? []);
      if (!links.length) return;
      event.preventDefault();
      const index = links.findIndex((link) => link === document.activeElement);
      const next = event.key === "ArrowDown" ? index + 1 : index === -1 ? links.length - 1 : index - 1;
      (links[next] ?? input.current)?.focus();
    }
  }

  function selected(productId?: string) {
    onSelect?.(productId, result?.latencyMs ?? 0);
    close();
  }

  const params = new URLSearchParams(request);
  const query = params.get("q") ?? "";
  const action = retail ? "/catalog" : "/cabinet/catalog";
  if (!retail) {
    params.set("search", query);
    params.delete("q");
  }
  function href(categoryId?: string) {
    const next = new URLSearchParams(params);
    if (categoryId) {
      next.delete("categories");
      next.delete("categorySet");
      next.set("category", categoryId);
    }
    if (presentation) { next.set("view","catalog"); return `/showroom?${next}`; }
    return `${action}?${next}`;
  }
  const matches = result?.success ? suggestionCategories(products, categories, result.categoryHints ?? [], query) : [];
  return <div className="min-w-0 flex-1" onBlur={(event) => {
    if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) close();
  }} onKeyDown={navigate} ref={root}>
    <div className="relative min-w-0">
      <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
      <input
        aria-autocomplete="list" aria-controls={open ? panelId : undefined} aria-label={label}
        autoComplete="off" autoCapitalize="none"
        className={retail ? "h-11 w-full bg-transparent pl-10 pr-3 text-base text-zinc-950 outline-none placeholder:text-zinc-500 sm:text-sm" : "h-11 w-full rounded-md border border-zinc-300 bg-white pl-10 pr-3 text-sm outline-none [--partner-control-padding-start:40px] focus:border-emerald-700 max-md:text-base!"}
        data-catalog-search-input={mode === "catalog" || undefined}
        data-catalog-toolbar-control={!retail || undefined}
        defaultValue={initialSearch} enterKeyHint="search" id={id} inputMode="search"
        name={mode === "catalog" ? "search" : "q"}
        onCompositionStart={() => { composing.current = true; close(); }}
        onCompositionEnd={(event) => { composing.current = false; requestFor(event.currentTarget); }}
        onChange={(event) => requestFor(event.currentTarget)} placeholder={placeholder} ref={input}
        spellCheck={false} type="search"
      />
    </div>
    {open && <div aria-label={label} className="@container absolute inset-x-0 top-full z-50 mt-1 max-h-[60dvh] overflow-auto overscroll-contain rounded-md border border-zinc-200 bg-white text-zinc-950 shadow-xl" data-instant-search id={panelId} ref={panel} role="region">
      <p className={products.length ? "sr-only" : "p-3 text-sm text-zinc-600"} role="status">{!result ? copy.loading : !result.success ? copy.error : products.length ? `${copy.products}: ${products.length}` : copy.empty}</p>
      {matches.length > 0 && <section className="border-b border-zinc-200 px-2 py-1.5">
        <h3 className="text-xs font-semibold text-zinc-500">{copy.categories}</h3>
        <div className="flex flex-wrap items-center gap-1">
          {matches.map((category) => <Link className="flex min-h-9 max-w-full items-center rounded bg-zinc-100 px-2 text-xs font-medium hover:bg-zinc-200 focus-visible:ring-2" href={href(category.id)} key={category.id} onClick={() => selected()} prefetch={false}><span className="truncate">{category.name}</span></Link>)}
        </div>
      </section>}
      {products.length > 0 && <section>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 px-2 pt-1">
          <h3 className="text-xs font-semibold text-zinc-500">{copy.products}</h3>
          {commercialHeader}
        </div>
        {products.map((product) => <div className="flex min-w-0 flex-col gap-1 border-b border-zinc-100 p-2 hover:bg-zinc-50 focus-within:bg-zinc-50 @lg:flex-row @lg:items-center @lg:gap-3" key={product.id}>
          <Link className="flex min-w-0 flex-1 items-center gap-2 rounded focus-visible:ring-2" href={presentation ? `/showroom?view=product&slug=${encodeURIComponent(product.slug)}` : retail ? `/products/${product.slug}?lang=${locale}` : `/cabinet/catalog/${product.slug}`} onClick={() => selected(product.id)} prefetch={false}>
            <div className="relative size-12 shrink-0 overflow-hidden rounded bg-zinc-50"><ProductThumbnail alt="" className="object-contain p-1" sizes="48px" src={product.imageUrl} variant="xs" /></div>
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm font-semibold leading-4 [overflow-wrap:anywhere]" title={product.name}>{product.name}</p>
              <p className="truncate text-xs text-zinc-600">SKU {product.sku}{product.brand ? ` · ${product.brand}` : ""}</p>
              {details?.(product)}
            </div>
          </Link>
          {commercial?.(product)}
        </div>)}
      </section>}
      <Link className="sticky bottom-0 flex min-h-11 items-center justify-center border-t border-zinc-200 bg-white px-3 text-sm font-semibold hover:bg-zinc-50 focus-visible:underline" href={href()} onClick={() => selected()} prefetch={false}>{copy.all}</Link>
    </div>}
  </div>;
}
