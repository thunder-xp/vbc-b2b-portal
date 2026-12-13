import "server-only";
import { createHash } from "node:crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { createClient } from "@/src/lib/supabase/server";
import { getPartnerWorkspaceContextAction } from "../partner-cabinet/actions/workspace-context.action";
import { productNavigationAccess } from "../partner-cabinet/components/active-navigation";
import { getPartnerLocale } from "../partner-locale/server";
import { isMode, presentationCookie } from "./modes";

const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

// Workspace access comes from the verified server identity. The session claim
// only scopes a display preference across access-token refreshes.
export const presentationSession = cache(async () => {
  const [workspace, locale, jar] = await Promise.all([
    getPartnerWorkspaceContextAction(),
    getPartnerLocale(),
    cookies(),
  ]);
  if (!workspace.success) return null;
  const context = workspace.data;
  if (!["active", "missing_price_type"].includes(context.accessState) || !context.companyId) return null;
  const { data } = await (await createClient()).auth.getSession();
  if (!data.session) return null;
  const claims = JSON.parse(Buffer.from(data.session.access_token.split(".")[1], "base64url").toString());
  if (!claims.session_id || claims.sub !== context.userId) return null;
  const key = digest(context.userId + ":" + claims.session_id);
  const [owner, value] = (jar.get(presentationCookie)?.value ?? "").split(".");
  const mode = owner === key && isMode(value) && value !== "PARTNER" ? value : null;
  const { capabilities } = context;
  const catalog = productNavigationAccess(capabilities.navigation).catalogAvailable;
  return {
    context,
    locale,
    key,
    mode,
    catalog,
    scope: digest(key + ":" + context.companyId),
    prices: capabilities.productCard.showPrice && capabilities.productCard.showRetailPrice !== false,
    stock: capabilities.productCard.showStock,
    proposals: capabilities.canCreateCommercialProposal,
  };
});

export type PresentationSession = NonNullable<Awaited<ReturnType<typeof presentationSession>>>;
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return (
    !!origin &&
    URL.canParse(origin) &&
    new URL(origin).host === request.headers.get("host") &&
    request.headers.get("sec-fetch-site") !== "cross-site"
  );
}
