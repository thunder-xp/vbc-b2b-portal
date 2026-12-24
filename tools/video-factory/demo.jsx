import { createRoot } from 'react-dom/client';
import { PartnerLayout } from '@/src/modules/partner-cabinet/components/PartnerLayout';
import { ProductGrid } from '@/src/modules/catalog/components/ProductGrid';
import { ProductDetail, ProductTabContent } from '@/src/modules/catalog/components/ProductDetail';
import { EstimateCommercialEditor } from '@/src/modules/estimates/components/EstimateCommercialEditor';
import Preview from '@/app/(partner)/cabinet/estimates/[estimateId]/preview/page';
import Dashboard from '@/app/(partner)/cabinet/page';
import Cart from '@/app/(partner)/cabinet/cart/page';
import New from '@/app/(partner)/cabinet/estimates/new/page';
import Repeat from '@/app/(partner)/cabinet/repeat-purchase/page';
import Finance from '@/app/(partner)/cabinet/finance/page';
import Orders from '@/app/(partner)/cabinet/orders/page';
import Documents from '@/app/(partner)/cabinet/documents/page';
import * as demo from './model';
const { context, products, views, locale } = demo;
const go = (url) => location.assign(url);
window.demo = { ...demo, router: { push: go, replace: go, refresh: () => location.reload(), prefetch() {} } };
async function render() {
  const route = location.pathname.slice('/cabinet'.length);
  const pages = {
    '': Dashboard,
    '/cart': Cart,
    '/repeat-purchase': Repeat,
    '/estimates/new': New,
    '/finance': Finance,
    '/orders': Orders,
    '/documents': Documents,
  };
  const Page = pages[route],
    product = products.find((entry) => route === '/catalog/' + entry.slug);
  let view;
  if (Page)
    view = await Page({
      searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(location.search))),
    });
  else if (route === '/catalog')
    view = (
      <ProductGrid
        products={products}
        locale={locale}
        capabilities={context.productCard}
        commercialViews={views}
        catalogState={{}}
        companyId={context.companyId}
        userId={context.userId}
      />
    );
  else if (product)
    view = (
      <>
        <ProductDetail locale={locale} product={product} productId={product.id} />
        <ProductTabContent
          locale={locale}
          product={product}
          productId={product.id}
          commercialView={views[product.id]}
        />
      </>
    );
  else if (route.endsWith('/preview')) view = await Preview({ params: { estimateId: demo.id(80) } });
  else if (route.startsWith('/estimates/'))
    view = (
      <EstimateCommercialEditor
        initialEstimate={demo.estimate()}
        services={demo.services}
        workflow={demo.workflow}
        commercialOptions={{ currencies: ['MDL'], rateEffectiveDate: demo.today }}
      />
    );
  else throw Error('Route ' + route);
  createRoot(document.querySelector('main#demo')).render(
    <PartnerLayout context={context}>{view}</PartnerLayout>,
  );
}
render();
