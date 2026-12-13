"use client";

import { useId, useState } from "react";

import type { BehaviorEventName } from "../../behavior-analytics/types";
import { AddToCartButton } from "../../orders/components/AddToCartButton";
import { getCatalogCopy, usePartnerLocale } from "../../partner-locale";

export function CatalogQuantityCartAction({
  initialQuantity = 1,
  productId,
  sourceSurface = "product_card",
  successEventName,
  cartRoute,
  onSuccess,
}: {
  initialQuantity?: number;
  productId: string;
  sourceSurface?: string;
  successEventName?: BehaviorEventName;
  cartRoute?: string;
  onSuccess?: () => void;
}) {
  const locale = usePartnerLocale();
  const copy = getCatalogCopy(locale);
  const [quantityInput, setQuantityInput] = useState(String(initialQuantity));
  const inputId = useId();
  const quantity = Number(quantityInput);
  const quantityError = validateQuantity(quantityInput, copy);
  const feedbackId = `${inputId}-feedback`;

  return (
    <div className="min-w-0 space-y-1.5">
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2">
        <label className="sr-only" htmlFor={inputId}>
          {copy.quantity}
        </label>
        <input
          aria-describedby={quantityError ? feedbackId : undefined}
          aria-invalid={Boolean(quantityError)}
          aria-label={copy.productQuantity}
          className="h-11 min-h-11 w-full rounded-md border border-zinc-300 px-2 text-center text-sm outline-none focus:border-emerald-600 focus-visible:ring-2 focus-visible:ring-emerald-200"
          data-product-card-quantity
          id={inputId}
          inputMode="numeric"
          max={9999}
          min={1}
          onChange={(event) => {
            setQuantityInput(event.target.value);
          }}
          step={1}
          style={{ height: 44, minHeight: 44 }}
          type="number"
          value={quantityInput}
        />
        <AddToCartButton
          origin={{ route: cartRoute ?? defaultRoute(sourceSurface), sourceSurface, successEventName }}
          productId={productId}
          selectedQuantity={quantityError ? null : quantity}
          onSuccess={onSuccess}
        />
      </div>
      {quantityError && <p aria-live="polite" className="text-xs font-medium text-red-700" id={feedbackId}>
        {quantityError}
      </p>}
    </div>
  );
}

function defaultRoute(surface: string) {
  return surface === "product_detail" ? "/cabinet/catalog/product" : "/cabinet/catalog";
}

function validateQuantity(
  value: string,
  copy: ReturnType<typeof getCatalogCopy>,
): string | null {
  if (!value.trim()) return copy.quantityRequired;
  const quantity = Number(value);
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= 9999
    ? null
    : copy.quantityRange;
}
