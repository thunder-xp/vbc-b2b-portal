import { NextResponse } from "next/server";

import { searchCatalogSuggestionsAction } from "@/src/modules/catalog/actions/search-suggestions.action";
import { interpretSearch } from "@/src/modules/catalog/services/professional-search";

export async function GET(request: Request) {
  const started = performance.now();
  const params = new URL(request.url).searchParams;
  const query = params.get("q")?.trim() ?? "";
  const headers = { "Cache-Control": "private, no-store" };
  if (query.length < 2 || query.length > 100) {
    return NextResponse.json({ success: true, data: [] }, { headers });
  }
  const data = await searchCatalogSuggestionsAction({ query, filters: Object.fromEntries(params) });
  if (!data) return NextResponse.json({ success: false }, { status: 403, headers });
  return NextResponse.json({ success: true, data, categoryHints: interpretSearch(query).categoryHints }, {
    headers: { ...headers, "Server-Timing": `catalog-search;dur=${(performance.now() - started).toFixed(1)}` },
  });
}
