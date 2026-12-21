import { publicReads } from "@/src/lib/performance/public-read-pool";
import { waitForPublicRead } from "@/src/lib/performance/coalesce-public-miss";
import { NextResponse } from "next/server";

import { SUGGESTION_LIMIT, type InstantProduct } from "@/src/modules/catalog/services/instant-search";
import { parseRollingPeriodState, resolveRollingPeriod } from "@/src/modules/commerce-period";
import { isValidPublicCatalogRequest } from "@/src/modules/public-retail/public-catalog-request";
import { getPublicRetailService } from "@/src/modules/public-retail/server";

export async function GET(request: Request) {
  const started = performance.now();
  const query = new URL(request.url).searchParams;
  const params = Object.fromEntries(query);
  if (query.size !== Object.keys(params).length) {
    return NextResponse.json({ success: false }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const search = params.q?.trim() ?? "";
  const headers = { "Cache-Control": "no-store" };
  if (search.length < 2 || search.length > 100 || !isValidPublicCatalogRequest(params)) {
    return NextResponse.json({ success: true, data: [] }, { headers });
  }
  if (request.signal.aborted) return new NextResponse(null, { status: 499, headers });
  const page = await waitForPublicRead(getPublicRetailService().searchRetailProducts(search, {
    locale: params.lang,
    mode: params.view === "hot" ? "hot" : undefined,
    period: resolveRollingPeriod(parseRollingPeriodState(params.period)),
    pageSize: SUGGESTION_LIMIT,
  }), request.signal).catch(() => null);
  if (request.signal.aborted) return new NextResponse(null, { status: 499, headers });
  publicReads.response(page ? "full" : "criticalUnavailable");
  if (!page) return NextResponse.json({ success: false }, { status: 503, headers: { ...headers, "Retry-After": "3", "X-Robots-Tag": "noindex" } });
  const data: InstantProduct[] = page.items.slice(0, SUGGESTION_LIMIT).map((product) => ({
    id: product.id,
    slug: product.slug,
    name: product.name,
    sku: product.sku,
    brand: product.brand?.name ?? null,
    category: product.category ? { id: product.category.slug, name: product.category.name } : null,
    imageUrl: product.image?.url ?? null,
  }));
  return NextResponse.json({ success: true, data }, {
    headers: { ...headers, "Server-Timing": `retail-search;dur=${(performance.now() - started).toFixed(1)}` },
  });
}
