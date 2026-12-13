import { withAccessReads } from "@/src/modules/access-control/services/access-read-scope";
import { cookies } from "next/headers";
import { presentationCookie } from "@/src/modules/customer-presentation/modes";
import { presentationSession } from "@/src/modules/customer-presentation/session";
import { customerProduct } from "@/src/modules/customer-presentation/projection";
import { NextResponse } from "next/server";

import { searchCatalogSuggestionsAction } from "@/src/modules/catalog/actions/search-suggestions.action";
import { interpretSearch } from "@/src/modules/catalog/services/professional-search";

export async function GET(request: Request) {
  return withAccessReads(() => search(request));
}

async function search(request: Request) {
  const started = performance.now();
  const params = new URL(request.url).searchParams;
  const query = params.get("q")?.trim() ?? "";
  const headers = { "Cache-Control": "private, no-store" };
  if (query.length < 2 || query.length > 100) {
    return NextResponse.json({ success: true, data: [] }, { headers });
  }
  if (request.headers.has("cookie") && (await cookies()).has(presentationCookie)) {
    const session = await presentationSession();
    if (!session?.mode || !session.catalog) return NextResponse.json({ success:false }, { status:403, headers });
    const result = await searchCatalogSuggestionsAction({query});
    if (!result) return NextResponse.json({ success:false }, { status:403,headers });
    const access = { ...session, mode:session.mode };
    const data = result.map(({commercialView,brand,category,...product}) => ({
      ...customerProduct(product, commercialView, access), brand, category,
    }));
    return NextResponse.json({ success:true, data, categoryHints:interpretSearch(query).categoryHints },{headers});
  }
  const data = await searchCatalogSuggestionsAction({ query, filters: Object.fromEntries(params) });
  if (!data) return NextResponse.json({ success: false }, { status: 403, headers });
  return NextResponse.json({ success: true, data, categoryHints: interpretSearch(query).categoryHints }, {
    headers: { ...headers, "Server-Timing": `catalog-search;dur=${(performance.now() - started).toFixed(1)}` },
  });
}
