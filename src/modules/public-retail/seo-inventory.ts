import "server-only";

import { unstable_cache } from "next/cache";

import { getPublicRevision } from "@/src/lib/supabase/anonymous-catalog-rpc";
import { createPublicReadClient } from "@/src/lib/supabase/public";

const MAX_SITEMAP_PRODUCTS = 5_000;

type RawCategory = { slug?: unknown };
type RawRow = { slug?: unknown; category_path?: unknown; categoryPath?: unknown; last_modified?: unknown; lastModified?: unknown };

export type PublicSeoCategory = { slug: string };
export type PublicSeoProduct = { slug: string; categoryPath: PublicSeoCategory[]; lastModified: Date | null };

async function queryPublicSeoProducts(revision: string): Promise<PublicSeoProduct[]> {
  const { data, error } = await createPublicReadClient({ cache: "no-store" })
    .rpc("read_public_retail_at_revision_v1", {
      p_revision: revision, p_operation: "list_public_retail_sitemap_inventory", p_args: {},
    }).retry(false);

  if (error || !Array.isArray(data)) throw new Error("PUBLIC_SEO_INVENTORY_UNAVAILABLE");
  if (data.length > MAX_SITEMAP_PRODUCTS) throw new Error("PUBLIC_SEO_INVENTORY_LIMIT_EXCEEDED");
  return parsePublicSeoProducts(data as RawRow[]);
}

const byRevision = unstable_cache(
  async (revision: string) => ({ revision, items: await queryPublicSeoProducts(revision) }),
  ["public-retail-seo-inventory-v2"],
  { revalidate: 3600, tags: ["public-retail-publication"] },
);

export async function listPublicSeoProducts() {
  return (await byRevision(await getPublicRevision())).items;
}

export function parsePublicSeoProducts(rows: RawRow[]): PublicSeoProduct[] {
  const seen = new Set<string>();
  const products: PublicSeoProduct[] = [];
  for (const row of rows) {
    if (typeof row.slug !== "string" || !isSafeSlug(row.slug) || seen.has(row.slug)) continue;
    const categoryPath = parseCategoryPath(row.category_path ?? row.categoryPath);
    if (categoryPath === null) continue;
    seen.add(row.slug);
    products.push({ slug: row.slug, categoryPath, lastModified: parseLastModified(row.last_modified ?? row.lastModified) });
  }
  return products;
}

function parseLastModified(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
}

function parseCategoryPath(value: unknown): PublicSeoCategory[] | null {
  if (!Array.isArray(value)) return [];
  const result: PublicSeoCategory[] = [];
  for (const raw of value as RawCategory[]) {
    if (!raw || typeof raw !== "object") return null;
    if (typeof raw.slug !== "string" || !isSafeSlug(raw.slug) || raw.slug === "project-equipment") return null;
    result.push({ slug: raw.slug });
  }
  return result;
}

function isSafeSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 180;
}
