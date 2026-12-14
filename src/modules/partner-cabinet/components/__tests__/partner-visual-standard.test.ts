import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { SUPPORTED_PARTNER_ROUTE_AREAS } from "@/src/modules/partner-locale";

const root = process.cwd();
const cabinetRoot = path.join(root, "app", "(partner)", "cabinet");
const read = (relative: string) => fs.readFileSync(path.join(root, relative), "utf8");

function collectPageFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectPageFiles(absolute);
    return entry.name === "page.tsx" ? [absolute] : [];
  });
}

describe("Partner Cabinet visual standard", () => {
  it("audits every governed Partner Cabinet route family", () => {
    const pages = collectPageFiles(cabinetRoot);
    const routeAreas = new Set(
      pages
        .map((file) => path.relative(cabinetRoot, file).split(path.sep)[0]!)
        .filter((area) => area !== "page.tsx"),
    );

    expect(pages).toHaveLength(65);
    expect([...routeAreas].sort()).toEqual([...SUPPORTED_PARTNER_ROUTE_AREAS].sort());
  });

  it("governs every route-level title header through the compact shared rule", () => {
    const ungoverned = collectPageFiles(cabinetRoot).flatMap((file) => {
      const source = fs.readFileSync(file, "utf8");
      const headers = [...source.matchAll(/<header\b([^>]*)>([\s\S]*?)<\/header>/g)];
      // The dedicated campaign hero is a banner with its own typography and coverage.
      return headers.some(([, attrs, body]) => body.includes("<h1") &&
        !attrs.includes("data-partner-page-header") && !(file === path.join(cabinetRoot, "offers", "[campaignId]", "page.tsx") && attrs.includes('data-testid="campaign-hero"')))
        ? [path.relative(root, file)]
        : [];
    });

    expect(ungoverned).toEqual([]);
    const css = read("app/globals.css");
    expect(css).toContain("[data-partner-page-header] h1");
    expect(css).not.toMatch(/\[data-partner-page-header\]\s+p\b[^{]*\{[^}]*display:\s*none/);
    const orders = read("app/(partner)/cabinet/orders/page.tsx");
    expect(orders).toMatch(/data-order-freshness>[\s\S]*copy\.ordersUpdated[\s\S]*<time dateTime=\{result\.data\.freshness\.updatedAt\}[\s\S]*copy\.updateTimeUnknown/);
  });

  it("inherits the global system UI font and tabular numerals in the Partner Cabinet", () => {
    const rootLayout = read("app/layout.tsx");
    const partnerLayout = read("src/modules/partner-cabinet/components/PartnerLayout.tsx");
    const globalCss = read("app/globals.css");
    expect(rootLayout).toContain('data-app-font="System UI"');
    expect(rootLayout).not.toContain("next/font");
    expect(rootLayout).not.toMatch(/Inter(?:_Tight)?|IBM_Plex_Sans|Onest/i);
    expect(partnerLayout).not.toContain("font-partner-cabinet");
    expect(partnerLayout).not.toContain("data-partner-font");
    expect(globalCss).toContain(
      '--font-app-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;',
    );
    expect(globalCss).toContain("font-variant-numeric: tabular-nums");
  });

  it("keeps important page actions while removing their redundant visual title blocks", () => {
    const estimates = read("app/(partner)/cabinet/estimates/page.tsx");
    const support = read("app/(partner)/cabinet/support/page.tsx");
    expect(estimates).toContain('href="/cabinet/estimates/new"');
    expect(estimates).toContain("data-partner-page-header");
    expect(support).toContain('href="/cabinet/support/new"');
    expect(support).toContain("data-partner-page-header");
  });
});
