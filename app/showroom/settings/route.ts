import { NextResponse } from "next/server";
import { createClient } from "@/src/lib/supabase/server";
import { isMode, presentationCookie, presentationTarget } from "@/src/modules/customer-presentation/modes";
import { presentationSession, sameOrigin } from "@/src/modules/customer-presentation/session";
import { setPartnerLocaleCookie } from "@/src/modules/partner-locale/server";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const data = await request.formData();
  const mode = data.get("mode");
  const lang = data.get("lang");
  const leave = data.get("logout") === "1";
  const session = await presentationSession();
  if (!leave && !session) return new Response(null, { status: 401 });
  const res = (path: string) =>
    new NextResponse(null, { status: 303, headers: { Location: path, "Cache-Control": "private, no-store" } });
  if (leave) {
    await (await createClient()).auth.signOut();
    const response = res("/");
    response.cookies.delete(presentationCookie);
    return response;
  }
  const from = new URL(request.headers.get("referer") ?? request.url);
  const current = from.pathname + from.search;
  if (lang === "ru" || lang === "ro") {
    await setPartnerLocaleCookie(lang);
    return res(from.pathname === "/showroom" ? current : "/showroom");
  }
  if (!isMode(mode) || !session) return new Response(null, { status: 400 });
  if (mode === "PARTNER") {
    const response = res("/cabinet");
    response.cookies.delete(presentationCookie);
    return response;
  }
  if (!session.catalog) return new Response(null, { status: 403 });
  const response = res(
    from.pathname === "/showroom" ? current : presentationTarget(from.pathname, from.searchParams),
  );
  response.cookies.set(presentationCookie, session.key + "." + mode, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(request.url).protocol === "https:",
  });
  return response;
}
