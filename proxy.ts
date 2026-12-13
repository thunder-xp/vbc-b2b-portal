import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { presentationCookie, presentationTarget } from "./src/modules/customer-presentation/modes";

const CANONICAL_HOST = "www.nsd.md";
const NON_SEARCH_CATALOG_CRAWLER = /\b(?:ClaudeBot|GPTBot|Amazonbot|Bytespider|CCBot|meta-externalagent)\b/i;

export function proxy(request: NextRequest) {
  if (request.nextUrl.hostname.toLowerCase() === "nsd.md") {
    const target = request.nextUrl.clone();
    target.protocol = "https:";
    target.hostname = CANONICAL_HOST;
    target.port = "";
    return NextResponse.redirect(target, 308);
  }

  if (request.nextUrl.pathname === "/catalog" && NON_SEARCH_CATALOG_CRAWLER.test(request.headers.get("user-agent") ?? "")) {
    return new NextResponse(null, {
      status: 403,
      headers: {
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  const path = request.nextUrl.pathname;
  if (request.cookies?.has(presentationCookie)) {
    const headers = { "Cache-Control": "private, no-store" };
    // Older tabs can still issue RSC requests and invoke server actions.
    // Only the dedicated projection and explicitly safe search read are valid here.
    if ((request.method === "POST" && !path.startsWith("/api/") && !path.startsWith("/auth/") && !["/showroom/quote","/showroom/settings"].includes(path)) ||
        (request.headers.has("next-action") && !path.startsWith("/auth/")) ||
        (path.startsWith("/api/") && path !== "/api/catalog/search" && !path.startsWith("/api/nomenclature/covers/") &&
         !/^\/api\/(?:cron|payments|auth|public-retail)\//.test(path) && path !== "/api/internal/access-risk/telemetry")) {
      return new NextResponse(null, { status: 403, headers });
    }
    if (/^\/(cabinet|admin|agent|internal)(\/|$)/.test(path)) {
      if (!["GET","HEAD"].includes(request.method)) return new NextResponse(null, { status: 403, headers });
      const to = presentationTarget(path.replace(/\/$/, ""), request.nextUrl.searchParams);
      return NextResponse.redirect(new URL(to, request.url), { status: 307, headers });
    }
  }

  if (path.startsWith("/api/")) return NextResponse.next();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(
    "x-novotech-document-locale",
    request.nextUrl.searchParams.get("lang") === "ro" ? "ro" : "ru",
  );
  requestHeaders.delete("x-novotech-popular-session");
  return NextResponse.next({ request: { headers: requestHeaders } });
}

export const config = {
  matcher: "/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|robots.txt|sitemap.xml).*)",
};
