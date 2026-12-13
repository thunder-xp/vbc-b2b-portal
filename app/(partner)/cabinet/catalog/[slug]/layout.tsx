import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { measurePerformanceStage } from "@/src/lib/performance/request-diagnostics";
import { BehaviorViewEvent } from "@/src/modules/behavior-analytics/components";
import { getProductMerchandisingLabelsAction } from "@/src/modules/catalog/actions";
import { EmptyCatalog } from "@/src/modules/catalog/components/EmptyCatalog";
import { ProductDetail } from "@/src/modules/catalog/components/ProductDetail";
import { getCatalogCopy } from "@/src/modules/partner-locale";
import { getPartnerLocale } from "@/src/modules/partner-locale/server";
import { DeferredProductCoBuySection, getProductCoBuyRecommendationsAction } from "@/src/modules/product-cobuy";
import { listFavoriteProductIdsAction } from "@/src/modules/purchasing-lists/actions";
import { readCommercial, readIdentity, readProduct, readWorkspace } from "./product-reads";

export default async function ProductLayout({ params, children }: {
  params: Promise<{ slug: string }>;
  children: ReactNode;
}) {
  const [{ slug }, locale] = await Promise.all([params, getPartnerLocale()]);
  const identity = await readIdentity(slug);
  const title = getCatalogCopy(locale).productUnavailable;
  if (!identity.success) return <EmptyCatalog title={title} message={identity.message} />;
  if (!identity.data) notFound();
  const productId = identity.data.id;
  const coBuyResultPromise = getProductCoBuyRecommendationsAction(productId);
  const workspace = readWorkspace();
  const [productResult, commercial, workspaceResult, labels, favorites] = await Promise.all([
    readProduct(productId),
    readCommercial(productId),
    workspace,
    measurePerformanceStage("product_detail", "merchandising", () => getProductMerchandisingLabelsAction(productId)),
    workspace.then((result) => result.success && result.data.capabilities.productCard.canManagePurchasingLists
      ? measurePerformanceStage("product_detail", "favorites", () => listFavoriteProductIdsAction([productId]))
      : null),
  ]);
  if (!productResult.success) return <EmptyCatalog title={title} message={productResult.message} />;
  if (!productResult.data) notFound();

  const context = workspaceResult.success ? workspaceResult.data : null;
  const companyId = context?.companyId ?? null;
  const userId = context?.userId ?? null;
  return (
    <>
      <BehaviorViewEvent
        brandId={productResult.data.brand?.id}
        categoryId={productResult.data.category?.id}
        dedupeKey={`product:${productResult.data.id}`}
        eventName="product_viewed"
        productId={productResult.data.id}
        route={`/cabinet/catalog/${productResult.data.slug}`}
        sourceSurface="product_detail"
      />
      <ProductDetail
        key={productId}
        product={{ ...productResult.data, merchandisingLabels: labels.success ? labels.data : [] }}
        commercialView={commercial.success ? commercial.data[0] : undefined}
        companyId={companyId}
        userId={userId}
        locale={locale}
        canAddToOrder={Boolean(context?.capabilities.productCard.canAddToOrder)}
        canManagePurchasingLists={Boolean(context?.capabilities.productCard.canManagePurchasingLists)}
        initialFavorite={Boolean(favorites?.success && favorites.data.includes(productId))}
        showAnalyticsTab={Boolean(context?.capabilities.canViewCompetitiveIntelligence)}
      >
        {children}
      </ProductDetail>
      {workspaceResult.success ? (
        <Suspense fallback={null}>
          <DeferredProductCoBuySection
            capabilities={workspaceResult.data.capabilities.productCard}
            companyId={companyId}
            locale={locale}
            resultPromise={coBuyResultPromise}
            userId={userId}
          />
        </Suspense>
      ) : null}
    </>
  );
}
