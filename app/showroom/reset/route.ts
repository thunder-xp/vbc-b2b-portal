import { NextResponse } from "next/server";
import { presentationSession } from "@/src/modules/customer-presentation/session";
import { presentationCookie } from "@/src/modules/customer-presentation/modes";

export async function GET() {
  const session = await presentationSession();
  if (!session)
    return new NextResponse(null, {
      status: 303,
      headers: { Location: "/auth/sign-in", "Cache-Control": "private, no-store" },
    });
  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: session?.mode ? "/showroom" : "/cabinet", "Cache-Control": "private, no-store" },
  });
  if (!session?.mode) response.cookies.delete(presentationCookie);
  return response;
}
