import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const card = source("src/modules/catalog/components/ProductCard.tsx");
const cardFrame = source("src/modules/catalog/components/CatalogProductCardFrame.tsx");
const cartAction = source("src/modules/catalog/components/CatalogQuantityCartAction.tsx");
const grid = source("src/modules/catalog/components/ProductGrid.tsx");
const presentation = source("src/modules/catalog/components/CatalogPresentationPrimitives.tsx");
const pricing = source("src/modules/catalog/components/ProductPricingBlock.tsx");
const availability = source("src/modules/catalog/components/ProductAvailabilityBlock.tsx");

describe("product card ergonomics contracts", () => {
  it("keeps deterministic identity, commercial, availability, and action zones", () => {
    expect(source("src/modules/catalog/components/ProductCard.module.css")).toContain("aspect-ratio: 1.25");
    expect(card).toContain("[overflow-wrap:anywhere]");
    expect(cardFrame).toContain("actionsClassName");
    expect(cardFrame).toContain('compact ? "h-12" : "h-[5.75rem]"');
    expect(cardFrame).toContain('compact ? "h-8" : "h-9"');
    expect(cardFrame).toContain('compact ? "pt-2" : "pt-3"');
    expect(cardFrame).toContain("min-h-11 justify-end");
    expect(cardFrame).toContain("grid overflow-hidden rounded-md");
    expect(cardFrame).not.toContain('mt-3 gap-2');
  });

  it("uses restrained hover and visible focus without changing border geometry", () => {
    expect(cardFrame).toContain("transition-shadow hover:shadow-md");
    expect(cardFrame).toContain("focus-within:ring-2");
    expect(cardFrame).not.toContain("hover:border-emerald");
  });

  it("keeps price and stock missing-data states stable and explicit", () => {
    expect(pricing).toContain("missingValue={copy.pricePending}");
    expect(pricing).toContain("h-full");
    expect(pricing).toContain('variant === "list"');
    expect(availability).toContain("if (!stock) return copy.availabilityPending");
    expect(availability).toContain("stock.exactAvailableQuantity");
    expect(availability).toContain("truncate whitespace-nowrap");
    expect(availability).toContain("title={label}");
    expect(availability).not.toContain("line-clamp-2");
    expect(availability).not.toContain("border-l-2");
  });

  it("keeps the cart row narrow-safe without broad catalog invalidation", () => {
    expect(cartAction).toContain("grid-cols-[4.5rem_minmax(0,1fr)]");
    expect(cartAction).toContain("<AddToCartButton");
    expect(source("src/modules/orders/components/AddToCartButton.tsx")).toContain('compact ? "sr-only" : "truncate"');
    expect(cartAction).not.toContain("router.refresh");
    expect(cartAction).not.toContain("fetch(");
    expect(cartAction).not.toContain("min-h-4");
  });

  it("preserves responsive one-to-five-column density", () => {
    expect(grid).toContain("CatalogProductGridFrame");
    expect(presentation).toContain("grid-cols-1");
    expect(presentation).toContain("sm:grid-cols-2");
    expect(presentation).toContain("lg:grid-cols-2");
    expect(presentation).toContain("xl:grid-cols-4");
    expect(presentation).toContain("2xl:grid-cols-5");
  });
});

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf8");
}
