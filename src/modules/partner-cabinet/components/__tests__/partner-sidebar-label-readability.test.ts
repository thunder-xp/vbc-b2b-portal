import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(resolve(file), "utf8");

describe("partner sidebar label readability", () => {
  it("uses a balanced expanded width without compressing labels", () => {
    const layout = source("src/modules/partner-cabinet/components/PartnerLayout.tsx");
    const desktop = source("src/modules/partner-cabinet/components/PartnerDesktopSidebar.tsx");
    const mobile = source("src/modules/partner-cabinet/components/PartnerMobileNavigation.tsx");

    const shell = source("src/modules/partner-cabinet/components/workspace-shell.css");
    expect(desktop).toContain("data-partner-sidebar-shell");
    expect(shell).toContain("width: var(--nav-size)");
    expect(shell).toContain("padding-left: var(--nav-size)");
    expect(layout).toContain("data-partner-main-shell");
    expect(mobile).toContain("data-workspace-drawer");
    expect(shell).toContain("min(100vw, 21rem)");
    expect(desktop + layout + mobile).not.toMatch(/lg:w-64|lg:pl-64|85vw/);
  });

  it("never applies ellipsis to expanded navigation labels", () => {
    const sidebar = source("src/modules/partner-cabinet/components/PartnerSidebar.tsx");
    const capabilities = source("src/modules/partner-cabinet/services/workspace-capability.service.ts");

    expect(sidebar).not.toContain("flex-1 truncate");
    expect(sidebar.match(/flex-1 \[overflow-wrap:anywhere\]/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(capabilities).toContain("Возможности для закупки");
    expect(capabilities).toContain("Специальные предложения");
    expect(sidebar).toContain('label={t("nav.group.support")}');
    expect(sidebar).toContain("partnerNavigationLabel(locale, item.key)");
    expect(sidebar).toContain('className="size-4 shrink-0"');
  });
});
