import { FileText, ArrowRight, LayoutGrid, List } from "lucide-react";
import { createPricingInventoryService } from "../pricing-inventory/actions/service-factory";
import { compareSelection } from "./quote";
import {
  getCatalogProductRouteIdentityAction,
  getCatalogProductDetailByIdAction,
  listCatalogCategoriesAction,
  listCatalogProductsAction,
} from "../catalog/actions";
import { getProductCommercialViewsAction } from "../pricing-inventory/actions";
import { getProductRelationSectionsAction } from "../product-relations/actions/product-relation.action";
import { DashboardProductCarousel } from "../partner-cabinet/components/DashboardProductCarousel";
import { ProductThumbnail } from "../catalog/components/ProductThumbnail";
import { CustomerPrice } from "../catalog/components/ProductPricingBlock";
import { customerProduct, customerProducts, type CustomerProduct, type CustomerAccess } from "./projection";
import { ProductActions } from "./Selection";

type Params = Record<string, string | string[] | undefined>;
const path = (slug: string) => "/showroom?view=product&slug=" + encodeURIComponent(slug);
const listing = "/showroom?view=catalog";

function Terms({ item, access }: { item: CustomerProduct; access: CustomerAccess }) {
  const labels =
    access.locale === "ro"
      ? {
          in_stock: "În stoc",
          low_stock: "În stoc",
          expected: "În așteptare",
          unknown: "",
          out_of_stock: "Indisponibil",
        }
      : {
          in_stock: "В наличии",
          low_stock: "В наличии",
          expected: "Ожидается",
          unknown: "",
          out_of_stock: "Нет в наличии",
        };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-1">
        {access.prices && <CustomerPrice price={item.price} locale={access.locale} />}
        {item.status && <span className="text-xs text-zinc-600">{labels[item.status]}</span>}
      </div>
      <ProductActions id={item.id} priced={!!item.price} />
    </>
  );
}
function Card({ item, access, list }: { item: CustomerProduct; access: CustomerAccess; list?: boolean }) {
  return (
    <article data-product-card className={"cp-card" + (list ? " cp-list" : "")}>
      <div className="cp-media">
        <ProductThumbnail src={item.imageUrl} alt={item.name} sizes="240px" href={path(item.slug)} />
      </div>
      <div className="grid min-w-0 content-start gap-1">
        <span className="text-xs text-zinc-500">SKU {item.sku}</span>
        <a className="line-clamp-2 font-semibold hover:text-emerald-800" href={path(item.slug)}>
          {item.name}
        </a>
        <p className="line-clamp-2 text-xs text-zinc-600">
          {item.specs
            .slice(0, 3)
            .map((x) => x.value)
            .join(" · ") || item.description}
        </p>
      </div>
      <div className="mt-auto">
        <Terms item={item} access={access} />
      </div>
    </article>
  );
}
function Row({ items, title, access }: { items: CustomerProduct[]; title: string; access: CustomerAccess }) {
  if (!items.length) return null;
  return (
    <section className="cp-panel grid gap-3">
      <DashboardProductCarousel
        locale={access.locale}
        heading={<h2>{title}</h2>}
        action={
          <a href={listing} className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
            {access.locale === "ro" ? "Catalog" : "В каталог"}
            <ArrowRight size={16} />
          </a>
        }
        items={items.map((item) => ({ id: item.id, content: <Card item={item} access={access} /> }))}
        next={null}
      />
    </section>
  );
}
async function Detail({ slug, access }: { slug: string; access: CustomerAccess }) {
  const id = await getCatalogProductRouteIdentityAction(slug);
  const ro = access.locale === "ro";
  const empty = <p>{ro ? "Produs indisponibil" : "Товар недоступен"}</p>;
  if (!id.success || !id.data) return empty;
  const productId = id.data.id;
  const [detail, commercial, relations] = await Promise.all([
    getCatalogProductDetailByIdAction(productId, {
      includeImages: true,
      includeDocuments: true,
      includeAttributes: true,
    }),
    getProductCommercialViewsAction([productId]),
    getProductRelationSectionsAction(productId),
  ]);
  if (!detail.success || !detail.data) return empty;
  const product = detail.data;
  const item = customerProduct(product, commercial.success ? commercial.data[0] : null, access);
  const docs = product.documents.length ? product.documents : product.datasheet ? [product.datasheet] : [];
  return (
    <div className="grid gap-4">
      <section className="cp-panel grid gap-6 md:grid-cols-2">
        <div>
          <div className="cp-media aspect-[4/3]">
            <ProductThumbnail
              priority
              sizes="520px"
              src={item.imageUrl || product.images[0]?.url || null}
              alt={item.name}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {product.images
              .filter((img) => img.url !== item.imageUrl)
              .map((img) => (
                <a className="cp-media size-24" href={img.url} key={img.id} target="_blank" rel="noreferrer">
                  <ProductThumbnail src={img.url} alt={item.name} sizes="96px" />
                </a>
              ))}
          </div>
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <p className="text-sm text-zinc-600">
            {item.brand} · SKU {item.sku}
          </p>
          <h1>{item.name}</h1>
          <Terms item={item} access={access} />
          <p className="whitespace-pre-line text-sm">{product.description || item.description}</p>
          {docs.map((doc) => (
            <a
              key={doc.id}
              href={doc.url}
              className="flex items-center gap-2 font-medium text-emerald-800"
              target="_blank"
              rel="noreferrer"
            >
              <FileText size={18} />
              {doc.title}
            </a>
          ))}
          <dl>
            {item.specs.map(({ label, value }, i) => (
              <div key={i} className="grid grid-cols-2 gap-3 border-b border-zinc-200 py-2 text-sm">
                <dt className="text-zinc-600">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      {relations.success && (
        <>
          <Row
            access={access}
            title={ro ? "Produse similare" : "Аналоги"}
            items={relations.data.analogs.map((p) => customerProduct(p, p.commercialView, access))}
          />
          <Row
            access={access}
            title={ro ? "Produse complementare" : "Сопутствующие товары"}
            items={relations.data.related.map((p) => customerProduct(p, p.commercialView, access))}
          />
        </>
      )}
    </div>
  );
}
export async function CustomerCatalog({
  access,
  userId,
  view,
  search,
  params,
}: {
  userId: string;
  access: CustomerAccess;
  view: string;
  search: string;
  params: Params;
}) {
  const ro = access.locale === "ro";
  const empty = <p className="cp-panel">{ro ? "Nu au fost găsite produse." : "Товары не найдены."}</p>;
  if (view === "product") return <Detail access={access} slug={String(params.slug || "").slice(0, 250)} />;
  if (view === "compare") {
    const ids = String(params.ids || "")
      .split(",")
      .filter(Boolean);
    if (!ids.length)
      return (
        <p className="cp-panel">
          {ro ? "Selectați până la 4 produse din catalog." : "Выберите до четырёх товаров в каталоге."}
        </p>
      );
    const result = await compareSelection(userId, ids, access);
    if (!result) return empty;
    const { items } = result;
    return (
      <section className="cp-panel grid gap-4">
        <h1>{ro ? "Comparație" : "Сравнение"}</h1>
        <div className="cp-grid">
          {items.map((item) => (
            <Card key={item.id} item={item} access={access} />
          ))}
        </div>
        {result.matrix.map((row) => (
          <div key={row.key} className="border-t border-zinc-200 pt-2">
            <h3 className="text-sm font-semibold">{row.label}</h3>
            <div className="cp-grid">
              {row.values.map((value, i) => (
                <div key={i}>
                  <span className="text-xs text-zinc-600">{items[i]?.sku}</span>
                  <p>{value}</p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
    );
  }
  if (view === "home") {
    const [all, recent, popular, retail] = await Promise.all([
      listCatalogProductsAction({ page: 1, pageSize: 20 }),
      listCatalogProductsAction({ page: 1, pageSize: 15, merchandisingLabel: "NEW" }),
      listCatalogProductsAction({ page: 1, pageSize: 15, merchandisingLabel: "TOP" }),
      access.prices ? createPricingInventoryService().getRetailUsdMdlRateSnapshot?.(userId).catch(() => null) : null,
    ]);
    const rowAccess = { ...access, retailMdlPerUsd: retail?.mdlPerUsdRate };
    return (
      <div className="grid gap-4">
        <h1>{ro ? "Selecție de echipamente" : "Подбор оборудования"}</h1>
        {all.success && all.data.products.length ? (
          <Row
            access={access}
            title={ro ? "Echipamente" : "Актуальное оборудование"}
            items={customerProducts(all.data, rowAccess)}
          />
        ) : (
          empty
        )}
        {popular.success && (
          <Row
            access={access}
            title={ro ? "Produse populare" : "Популярное оборудование"}
            items={customerProducts(popular.data, rowAccess)}
          />
        )}
        {recent.success && (
          <Row access={access} title={ro ? "Noutăți" : "Новинки"} items={customerProducts(recent.data, rowAccess)} />
        )}
      </div>
    );
  }
  const page = Math.max(1, Math.min(10000, Math.floor(Number(params.page) || 1)));
  const categoryId = String(params.category || "").slice(0, 50);
  const list = view === "quick" || params.layout === "list";
  const [result, categories] = await Promise.all([
    listCatalogProductsAction({ search, categoryId, page, pageSize: 20 }),
    listCatalogCategoriesAction(),
  ]);
  if (!result.success) return empty;
  const items = customerProducts(result.data, access);
  const link = (n: number, rows: boolean) =>
    "/showroom?" +
    new URLSearchParams({ view, search, category: categoryId, page: String(n), layout: rows ? "list" : "grid" });
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto">
          {view === "quick" ? (ro ? "Selecție rapidă" : "Быстрый подбор") : ro ? "Catalog" : "Каталог"} ·{" "}
          {result.data.totalCount}
        </h1>
        <form action="/showroom" className="flex min-w-0 max-w-full gap-2">
          <input type="hidden" name="view" value={view} />
          <input type="hidden" name="search" value={search} />
          <input type="hidden" name="layout" value={list ? "list" : "grid"} />
          <select
            name="category"
            className="cp-field min-w-0 max-w-64"
            defaultValue={categoryId}
            aria-label={ro ? "Categorie" : "Категория"}
          >
            <option value="">{ro ? "Toate categoriile" : "Все категории"}</option>
            {categories.success &&
              categories.data.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
          <button className="cp-secondary" type="submit">
            {ro ? "Aplică" : "Применить"}
          </button>
        </form>
        {view !== "quick" && (
          <a
            className="cp-secondary"
            href={link(page, !list)}
            aria-label={ro ? "Schimbă vizualizarea" : "Изменить вид"}
          >
            {list ? <LayoutGrid size={18} /> : <List size={18} />}
          </a>
        )}
      </div>
      {items.length ? (
        <div className={list ? "grid gap-2" : "cp-grid"}>
          {items.map((item) => (
            <Card key={item.id} item={item} access={access} list={list} />
          ))}
        </div>
      ) : (
        empty
      )}
      <div className="flex items-center justify-center gap-3">
        {page > 1 && (
          <a className="cp-secondary" href={link(page - 1, list)}>
            ← {page - 1}
          </a>
        )}
        <strong>{page}</strong>
        {result.data.hasNextPage && (
          <a href={link(page + 1, list)} className="cp-secondary">
            {page + 1} →
          </a>
        )}
      </div>
    </div>
  );
}
