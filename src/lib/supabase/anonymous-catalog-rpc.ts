import "server-only";
import { cache } from "react";

import { PublicReadError } from "../performance/coalesce-public-miss";
import { publicReads, type ReadKind } from "../performance/public-read-pool";
import { createPublicReadClient } from "./public";

// Explicit allowlist. No cookie, user, partner or service client can enter the pool.
type CatalogRpc =
  | "list_public_retail_categories" | "list_public_retail_products_v6"
  | "list_public_retail_hot_products_v3" | "get_public_retail_showcase_v7"
  | "get_public_retail_product" | "list_public_retail_related_products"
  | "list_public_retail_facets_v2" | "list_public_blog_for_category" | "list_public_blog_for_product";

export function isTemporaryFailure(status: number, code: string) {
  if ([400, 401, 403, 404, 422].includes(status) || /^(22|23|28|42501|PGRST30)/.test(code)) return false;
  return status === 0 || status === 408 || status === 429 || status >= 500 ||
    /^(08|53|57P0|57014|55P03|PGRST00[0-3])/.test(code);
}

// One authoritative read for a render, including metadata. Never memoize
// across requests: a tag cannot fence a cache write finishing after expiry.
export const getPublicRevision = cache(() => publicReads.revision(async signal => {
  const { data, error, status } = await createPublicReadClient({ cache: "no-store" })
    .rpc("get_public_retail_revision_v1").abortSignal(signal).retry(false);
  signal.throwIfAborted();
  if (error && isTemporaryFailure(status, error.code)) throw new PublicReadError("upstream");
  if (error || typeof data !== "string" || !/^[0-9a-f]{32}$/.test(data)) {
    throw new Error("Public catalog revision unavailable.");
  }
  return data;
}));

export async function readAnonymousRpc<T>(
  kind: ReadKind, name: CatalogRpc, args: Record<string, unknown>, parse: (raw: unknown) => T, revision?: string,
) {
  const scope = revision ?? (kind === "search" ? "live" : name.startsWith("list_public_blog_") ? "blog" : await getPublicRevision());
  const key = JSON.stringify([scope, name, args], (field, value) =>
    field === "p_search" && typeof value === "string" ? value.replace(/[A-Z]/g, c => c.toLowerCase()) : value);
  const fetchValue = async (signal: AbortSignal) => {
    const client = createPublicReadClient({ cache: "no-store" });
    // Only the standalone, uncached instant search and editorial reads
    // have no catalog render to pin. Never retry a mismatch without a guard.
    const request = scope === "live" || scope === "blog"
      ? client.rpc(name, args)
      : client.rpc("read_public_retail_at_revision_v1", {
          p_revision: scope, p_operation: name, p_args: args,
        });
    const { data, error, status } = await request.abortSignal(signal).retry(false);
    if (signal.aborted) throw signal.reason;
    if (error) {
      if (error.code === "PT409") throw new PublicReadError("revision");
      if (isTemporaryFailure(status, error.code)) throw new PublicReadError("upstream");
      throw new Error("Invalid public catalog response.");
    }
    return parse(data);
  };
  return scope === "live" ? publicReads.liveSearch(key, fetchValue) : publicReads.run(kind, key, fetchValue);
}
