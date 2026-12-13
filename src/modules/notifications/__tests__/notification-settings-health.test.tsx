import fs from "node:fs";
import path from "node:path";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { NotificationPreferences } from "../components";
import type { PartnerCommunicationPreference } from "../types";
import { setNotificationPreferenceAction } from "../actions/notification.actions";

vi.mock("../actions/notification.actions", () => ({
  setNotificationPreferenceAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("../../behavior-analytics/components", () => ({
  recordBehaviorInteraction: vi.fn(),
}));

const base = {
  inAppEnabled: true,
  emailEnabled: false,
  deliveryMode: "immediate" as const,
  limitDaily: false,
  disabledOpportunities: [],
};
const preferences: PartnerCommunicationPreference[] = [
  { ...base, eventGroup: "orders", category: "transactional" },
  { ...base, eventGroup: "shipments", category: "transactional" },
  { ...base, eventGroup: "company_access", category: "system" },
  { ...base, eventGroup: "products", category: "optional" },
  { ...base, eventGroup: "commercial", category: "commercial", disabledOpportunities: ["related_product"] },
];

describe("notification preferences and health", () => {
  it("only exposes choices for optional in-app communications and recommendation types", () => {
    render(<NotificationPreferences preferences={preferences} />);
    expect(screen.getByText("Заказы · Отгрузки")).toBeInTheDocument();
    expect(screen.getByText("Доступ сотрудников")).toBeInTheDocument();
    expect(screen.getAllByText("В приложении включено")).toHaveLength(2);
    expect(screen.queryByRole("checkbox", { name: /email|sms|Заказы|Доступ сотрудников/i })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Связанные товары" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Товары и поступления · В приложении/ })).toBeChecked();
    expect(screen.queryByText("Ежедневная сводка")).toBeNull();
  });

  it("saves only the chosen setting and restores server state on failure", async () => {
    vi.mocked(setNotificationPreferenceAction).mockResolvedValueOnce({
      success: false, errorCode: "ERROR", message: "Failed", data: null,
    });
    render(<NotificationPreferences preferences={preferences} />);
    const limit = screen.getByRole("checkbox", { name: /Товары и поступления · Не чаще/ });
    fireEvent.click(limit);
    await waitFor(() => expect(setNotificationPreferenceAction).toHaveBeenCalledWith("products", "limit_daily", true));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(limit).not.toBeChecked();
  });

  it("guards admin health with the explicit integration permission", () => {
    const page = fs.readFileSync(
      path.join(process.cwd(), "app/(admin)/admin/integrations/notifications/page.tsx"),
      "utf8",
    );
    expect(page).toContain('requireAdminPagePermission("admin.integrations.view")');
    expect(page).not.toMatch(/smtp|credential|authorization/i);
    expect(page).toContain("Товары под наблюдением");
    expect(page).toContain("Коммерческие публикации");
    expect(page).toContain("getPriceSyncStateAction");
    expect(page).toContain("getStockSyncStateAction");
    expect(page).toContain("Безопасность каналов");
    expect(page).toContain("communicationRuntimePolicyFromEnvironment");
    expect(page).toContain("FINANCE_REMINDER_OUTBOUND_MODE");
    expect(page).toContain("Принято провайдером за 24 часа");
    expect(page).not.toContain("Отправлено за 24 часа");
    expect(page).toContain("delivery.templateKey");
    expect(page).toContain("delivery.templateVersion");
    expect(page).toContain("delivery.createdAt");
    expect(page).toContain("delivery.attemptedAt");
  });
});
