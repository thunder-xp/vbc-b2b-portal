import { PartnerCardMedia } from "./PartnerCardMedia";
import Link from "next/link";
import type { ProductPresentationSlot } from "./CatalogPresentation";

import type { ProductCardCapabilityModel } from "../../partner-cabinet/services";
import type { ProductCommercialViewDto } from "../../pricing-inventory";
import { FavoriteProductButton } from "../../purchasing-lists/components/FavoriteProductButton";
import type { CatalogProductCardDto } from "../services";
import { CatalogSearchDetails } from "./CatalogSearchDetails";
import { CatalogCardImage } from "./CatalogCardImage";
import { AddToCartButton } from "../../orders/components/AddToCartButton";
import styles from "./ProductCard.module.css";
import { ProductPricingBlock } from "./ProductPricingBlock";
import { ProductAvailabilityBlock } from "./ProductAvailabilityBlock";
import { ProductComparisonAction } from "./ProductComparisonAction";
import { MerchandisingBadge, MerchandisingBadgeOverlay, MerchandisingBadges, type MerchandisingBadgeVariant } from "./MerchandisingBadges";
import { CatalogProductCardFrame } from "./CatalogProductCardFrame";
import { BehaviorTrackedLink } from "../../behavior-analytics/components/BehaviorViewEvent";
import type { BehaviorEventName } from "../../behavior-analytics/types";
import { getCatalogCopy, type PartnerLocale } from "../../partner-locale";

type ProductCardProps = { slot?: ProductPresentationSlot; searchResult?: boolean; product: CatalogProductCardDto; analyticsEventName?: BehaviorEventName; analyticsSurface?: string; cartSuccessEventName?: BehaviorEventName; commercialView?: ProductCommercialViewDto; capabilities: ProductCardCapabilityModel; companyId?: string | null; contextBadge?: string; contextBadgeVariant?: MerchandisingBadgeVariant; contextLine?: string; detailHref?: string; favorite?: boolean; imagePriority?: boolean; locale?: PartnerLocale; userId?: string | null; variant?: "default" | "cobuy" };

export function ProductCard({ slot, analyticsEventName, analyticsSurface, cartSuccessEventName, capabilities, commercialView, companyId = null, contextBadge, contextBadgeVariant = "REPLENISHMENT", contextLine, detailHref, favorite = false, imagePriority = false, locale = "ru", product, searchResult = false, userId = null, variant = "default" }: ProductCardProps) {
  const copy = getCatalogCopy(locale);
  const productHref = detailHref ?? `/cabinet/catalog/${product.slug}`;
  const image = <CatalogCardImage contain alt={product.name} priority={imagePriority} sizes="(max-width: 639px) calc(100vw - 2rem), (max-width: 1023px) 50vw, (max-width: 1279px) 33vw, (max-width: 1535px) 25vw, 20vw" src={product.imageUrl} />;
  const imageLink = analyticsSurface
    ? <BehaviorTrackedLink className="absolute inset-0 block bg-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600" eventName={analyticsEventName} href={productHref} productId={product.id} sourceSurface={analyticsSurface}>{image}</BehaviorTrackedLink>
    : <Link data-search-product={searchResult ? product.id : undefined} className="absolute inset-0 block bg-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-600" href={productHref} prefetch={false}>{image}</Link>;
  const showFavorite = capabilities.canManagePurchasingLists && !slot?.hasFavoriteAction;
  const imageActions = showFavorite || (companyId && userId) ? (
    <div
      aria-label={locale === "ro" ? "Acțiuni produs" : "Действия с товаром"}
      className="absolute right-2 top-2 z-20 flex flex-col"
      data-product-card-image-actions
    >
      {showFavorite ? <FavoriteProductButton compact initialSaved={favorite} productId={product.id} /> : null}
      {companyId && userId ? <ProductComparisonAction categoryId={product.category?.id ?? null} companyId={companyId} compact productId={product.id} userId={userId} /> : null}
    </div>
  ) : null;
  const media = (
    <PartnerCardMedia sku={product.sku}>
      {imageLink}
      {contextBadge || product.merchandisingLabels?.length ? <MerchandisingBadgeOverlay reserveImageActions={Boolean(imageActions)}>
        {contextBadge ? <MerchandisingBadge label={contextBadge} variant={contextBadgeVariant} /> : <MerchandisingBadges labelOverrides={{ HOT: copy.hot, NEW: copy.new, SPECIAL_OFFER: copy.special, TOP: copy.top }} labels={product.merchandisingLabels ?? []} productCollectionsLabel={copy.productCollections} />}
      </MerchandisingBadgeOverlay> : null}
      {imageActions}
    </PartnerCardMedia>
  );

  const quickCart = !slot && capabilities.canAddToOrder && Boolean(commercialView?.partnerPrice);
  return <CatalogProductCardFrame
    className={variant === "cobuy" ? `${styles.card} ${styles.compact}` : styles.card}
    actionsClassName={quickCart ? styles.buy : undefined}
    actions={slot ? slot.actions : quickCart ? (
      <AddToCartButton
        productId={product.id}
        selectedQuantity={1}
        origin={{
          route: analyticsSurface?.startsWith("dashboard") ? "/cabinet" : "/cabinet/catalog",
          sourceSurface: analyticsSurface ?? (searchResult ? "catalog_search" : "product_card"),
          successEventName: cartSuccessEventName,
        }}
      />
    ) : null}
    availability={capabilities.showStock ? <ProductAvailabilityBlock strip locale={locale} stock={commercialView?.stock} /> : null}
    commercial={capabilities.showPrice ? slot?.commercial ?? <ProductPricingBlock commercialView={commercialView} locale={locale} showPartnerPrice={capabilities.showPartnerPrice} showRetailPrice={variant === "cobuy" ? false : capabilities.showRetailPrice} /> : null}
    context={slot ? slot.context : searchResult ? <CatalogSearchDetails locale={locale} product={product} /> : contextLine ? <p className="line-clamp-2 min-h-8 text-xs text-zinc-500">{contextLine}</p> : null}
    media={media}
    searchResult={searchResult}
    title={<Link data-search-product={searchResult ? product.id : undefined} className="block rounded-sm font-bold [overflow-wrap:anywhere] text-zinc-950 outline-none hover:text-emerald-700 focus-visible:ring-2 focus-visible:ring-emerald-500" href={productHref} prefetch={false} title={product.name}>{product.name}</Link>}
    density={variant === "cobuy" ? "compact" : "comfortable"}
  />;
}
