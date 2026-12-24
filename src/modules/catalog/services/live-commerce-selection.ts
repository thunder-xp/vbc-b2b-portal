import type { ProductCommercialViewDto } from "../../pricing-inventory";

export const LIVE_COMMERCE_SELECTION_STORAGE_KEY = "novotech:live-commerce-selection:v2";
export const LIVE_COMMERCE_SELECTION_ADD_EVENT = "novotech:live-selection-add";
export const LIVE_COMMERCE_SELECTION_ADD_BATCH_EVENT = "novotech:live-selection-add-batch";
export const LIVE_COMMERCE_SELECTION_MAX_PRODUCTS = 50;
export const LIVE_COMMERCE_SELECTION_MAX_QUANTITY = 9999;

export type LiveCommerceSelectionProduct = {
  id: string;
  sku: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  partnerPrice: { amount: number; currencyCode: string; formattedAmount: string; lastUpdatedAt: string | null } | null;
  stock: { status: NonNullable<ProductCommercialViewDto["stock"]>["status"]; label: string; exactAvailableQuantity: number | null; lastUpdatedAt: string | null } | null;
};

export type LiveCommerceSelectionItem = LiveCommerceSelectionProduct & {
  quantity: number;
};

export type LiveCommerceSelectionAddDetail = {
  product: LiveCommerceSelectionProduct;
  quantity: number;
};

export type LiveCommerceSelectionAddBatchDetail = {
  items: LiveCommerceSelectionAddDetail[];
};

export function toLiveCommerceSelectionProduct(input: {
  id: string;
  sku: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  commercialView?: Pick<ProductCommercialViewDto, "partnerPrice" | "stock"> | null;
}): LiveCommerceSelectionProduct {
  return {
    id: input.id,
    sku: input.sku,
    name: input.name,
    slug: input.slug,
    imageUrl: input.imageUrl,
    partnerPrice: input.commercialView?.partnerPrice?.currencyCode
      ? {
          amount: input.commercialView.partnerPrice.amount,
          currencyCode: input.commercialView.partnerPrice.currencyCode,
          formattedAmount: input.commercialView.partnerPrice.formattedAmount ?? `${input.commercialView.partnerPrice.amount} ${input.commercialView.partnerPrice.currencyCode}`,
          lastUpdatedAt: input.commercialView.partnerPrice.lastUpdatedAt ?? null,
        }
      : null,
    stock: input.commercialView?.stock
      ? {
          status: input.commercialView.stock.status,
          label: input.commercialView.stock.label,
          exactAvailableQuantity: input.commercialView.stock.exactAvailableQuantity,
          lastUpdatedAt: input.commercialView.stock.lastUpdatedAt,
        }
      : null,
  };
}

export function emitLiveCommerceSelectionAdd(detail: LiveCommerceSelectionAddDetail): void {
  window.dispatchEvent(new CustomEvent<LiveCommerceSelectionAddDetail>(LIVE_COMMERCE_SELECTION_ADD_EVENT, { detail }));
}

export function emitLiveCommerceSelectionAddBatch(items: LiveCommerceSelectionAddDetail[]): void {
  window.dispatchEvent(new CustomEvent<LiveCommerceSelectionAddBatchDetail>(
    LIVE_COMMERCE_SELECTION_ADD_BATCH_EVENT,
    { detail: { items } },
  ));
}

export function mergeLiveCommerceSelectionBatch(
  current: LiveCommerceSelectionItem[],
  details: LiveCommerceSelectionAddDetail[],
): LiveCommerceSelectionItem[] {
  return details.slice(0, LIVE_COMMERCE_SELECTION_MAX_PRODUCTS).reduce(
    mergeLiveCommerceSelection,
    current,
  );
}

export function selectionAddition(items: readonly LiveCommerceSelectionItem[], productId: string, requested: number) {
  const existing = items.find((item) => item.id === productId);
  const remaining = existing ? LIVE_COMMERCE_SELECTION_MAX_QUANTITY - existing.quantity
    : items.length < LIVE_COMMERCE_SELECTION_MAX_PRODUCTS ? LIVE_COMMERCE_SELECTION_MAX_QUANTITY : 0;
  return { existing, quantity: Math.min(normalizeSelectionQuantity(requested), remaining) };
}

export function mergeLiveCommerceSelection(
  current: LiveCommerceSelectionItem[],
  detail: LiveCommerceSelectionAddDetail,
): LiveCommerceSelectionItem[] {
  const { existing, quantity } = selectionAddition(current, detail.product.id, detail.quantity);
  if (existing) {
    return current.map((item) => item.id === detail.product.id
      ? { ...detail.product, quantity: item.quantity + quantity }
      : item);
  }
  if (!quantity) return current;
  return [...current, { ...detail.product, quantity }];
}

export function normalizeStoredLiveCommerceSelection(value: unknown): LiveCommerceSelectionItem[] {
  if (!Array.isArray(value)) return [];
  const items = value.flatMap((candidate): LiveCommerceSelectionItem[] => {
    if (!candidate || typeof candidate !== "object") return [];
    const row = candidate as Partial<LiveCommerceSelectionItem>;
    if (!validText(row.id) || !validText(row.sku) || !validText(row.name) || !validText(row.slug)) return [];
    const quantity = normalizeSelectionQuantity(Number(row.quantity));
    return [{
      id: row.id,
      sku: row.sku,
      name: row.name,
      slug: row.slug,
      imageUrl: typeof row.imageUrl === "string" ? row.imageUrl : null,
      partnerPrice: normalizeStoredPrice(row.partnerPrice),
      stock: normalizeStoredStock(row.stock),
      quantity,
    }];
  });
  return items.slice(0, LIVE_COMMERCE_SELECTION_MAX_PRODUCTS);
}

export function normalizeSelectionQuantity(quantity: number): number {
  return Math.min(LIVE_COMMERCE_SELECTION_MAX_QUANTITY, Math.max(1, Math.trunc(quantity) || 1));
}

function validText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 500;
}

function normalizeStoredPrice(value: unknown): LiveCommerceSelectionProduct["partnerPrice"] {
  if (!value || typeof value !== "object") return null;
  const price = value as Partial<NonNullable<LiveCommerceSelectionProduct["partnerPrice"]>>;
  if (!Number.isFinite(price.amount) || !validText(price.currencyCode) || !validText(price.formattedAmount)) return null;
  return {
    amount: Number(price.amount),
    currencyCode: price.currencyCode,
    formattedAmount: price.formattedAmount,
    lastUpdatedAt: typeof price.lastUpdatedAt === "string" ? price.lastUpdatedAt : null,
  };
}

function normalizeStoredStock(value: unknown): LiveCommerceSelectionProduct["stock"] {
  if (!value || typeof value !== "object") return null;
  const stock = value as Partial<NonNullable<LiveCommerceSelectionProduct["stock"]>>;
  const statuses = new Set(["in_stock", "low_stock", "out_of_stock", "expected", "unknown"]);
  if (!stock.status || !statuses.has(stock.status) || !validText(stock.label)) return null;
  return {
    status: stock.status,
    label: stock.label,
    exactAvailableQuantity: Number.isFinite(stock.exactAvailableQuantity) ? Number(stock.exactAvailableQuantity) : null,
    lastUpdatedAt: typeof stock.lastUpdatedAt === "string" ? stock.lastUpdatedAt : null,
  };
}

export function validSelectionLines(value: unknown): value is { id: string; quantity: number }[] {
  return Array.isArray(value) && value.length > 0 && value.length <= LIVE_COMMERCE_SELECTION_MAX_PRODUCTS
    && value.every(row => typeof row?.id === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(row.id)
      && Number.isSafeInteger(row.quantity) && row.quantity >= 1 && row.quantity <= LIVE_COMMERCE_SELECTION_MAX_QUANTITY)
    && new Set(value.map(row => row.id)).size === value.length;
}

export function setSelectionQuantity(items: LiveCommerceSelectionItem[], product: LiveCommerceSelectionProduct, quantity: number) {
  if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > LIVE_COMMERCE_SELECTION_MAX_QUANTITY) return items;
  if (!quantity) return items.filter(row => row.id !== product.id);
  if (!items.some(row => row.id === product.id)) {
    return items.length < LIVE_COMMERCE_SELECTION_MAX_PRODUCTS ? [...items, { ...product, quantity }] : items;
  }
  return items.map(row => row.id === product.id ? { ...row, quantity } : row);
}
