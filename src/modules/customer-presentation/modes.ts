export const presentationCookie = "nt-presentation";
export const modes = [
  "PARTNER",
  "RETAIL",
  "RETAIL_DISCOUNT_10",
  "RETAIL_DISCOUNT_15",
  "RETAIL_DISCOUNT_20",
] as const;
export type DisplayMode = (typeof modes)[number];
export type CustomerMode = Exclude<DisplayMode, "PARTNER">;
export function isMode(value: unknown): value is DisplayMode {
  return modes.some((mode) => mode === value);
}

export function presentationTarget(path: string, query: URLSearchParams) {
  const to = new URLSearchParams();
  if (path === "/cabinet") return "/showroom";
  if (["/cabinet/catalog", "/cabinet/quick-order", "/cabinet/search"].includes(path)) {
    to.set("view", path.endsWith("quick-order") ? "quick" : "catalog");
    to.set("search", query.get("search") || query.get("q") || "");
    if (query.get("category")) to.set("category", query.get("category")!);
  } else if (/^\/cabinet\/catalog\/[^/]+$/.test(path)) {
    to.set("view", "product");
    to.set("slug", path.split("/").at(-1)!);
  } else {
    to.set("view", "protected");
  }
  return "/showroom?" + to;
}
