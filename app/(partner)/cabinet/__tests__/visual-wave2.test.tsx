import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { participationLabels } from "@/src/modules/installation-marketplace/copy";
import { INSTALLATION_PARTICIPATION_STATUSES } from "@/src/modules/installation-marketplace/types";
import { getCatalogCopy, getOrdersCopy, partnerText } from "@/src/modules/partner-locale";
import NewEstimatePage from "../estimates/new/page";
import ProjectSpecificationsPage from "../specifications/page";
import PasswordRecoveryPage from "../../../auth/password-recovery/page";

const locale = vi.hoisted(() => vi.fn());
vi.mock("@/src/modules/partner-locale/server", () => ({ getPartnerLocale: locale }));
vi.mock("@/src/modules/project-specifications/actions", () => ({
  listProjectSpecificationsAction: async () => ({ success: true, data: [] }),
}));
vi.mock("@/src/modules/project-specifications/components", () => ({ StatusBadge: () => null }));
vi.mock("@/src/modules/estimates/actions", () => ({
  listEstimateCurrenciesAction: async () => ({ success: true, data: [] }),
}));
vi.mock("@/src/modules/estimates/components/EstimateCreateForm", () => ({ EstimateCreateForm: () => null }));
vi.mock("@/src/modules/estimates/components/CreateEstimateFromCartButton", () => ({ CreateEstimateFromCartButton: () => null }));

describe.each(["ru", "ro"] as const)("commercial presentation in %s", (lang) => {
  const ro = lang === "ro";

  it("uses one status for the arrival filter and date prefix without losing unknown freshness", () => {
    const copy = getCatalogCopy(lang);
    expect(copy.expected).toBe(ro ? "Recepție estimată" : "К поступлению");
    expect(copy.expectedArrival).toBe(copy.expected);
    expect(getOrdersCopy(lang).updateTimeUnknown).toBe(ro ? "Ora actualizării nu este disponibilă" : "Время обновления неизвестно");
    expect(partnerText(lang, "dashboard.loadErrorMessage")).toBe(ro
      ? "Datele nu au putut fi încărcate. Încercați mai târziu."
      : "Не удалось загрузить данные. Попробуйте позже.");
  });

  it("labels all activation states without exposing technical codes", () => {
    expect(participationLabels[lang].NOT_ENROLLED).toBe(ro ? "Neînscris" : "Не подключено");
    for (const code of INSTALLATION_PARTICIPATION_STATUSES) {
      expect(participationLabels[lang][code]).toBeTruthy();
      expect(participationLabels[lang][code]).not.toBe(code);
    }
  });

  it("keeps a single create action in the empty specification list", async () => {
    locale.mockResolvedValue(lang);
    const { container } = render(await ProjectSpecificationsPage());
    expect(container.querySelectorAll('a[href="/cabinet/specifications/new"]')).toHaveLength(1);
    expect(screen.getByRole("link", { name: ro ? "Creează specificație" : "Создать спецификацию" })).toBeInTheDocument();
  });

  it("shows the estimate title once and keeps the selected product context", async () => {
    locale.mockResolvedValue(lang);
    const { unmount } = render(await NewEstimatePage({ searchParams: Promise.resolve({}) }));
    expect(screen.getAllByRole("heading", { name: ro ? "Deviz nou" : "Новая смета" })).toHaveLength(1);
    unmount();
    render(await NewEstimatePage({ searchParams: Promise.resolve({ source: "selection" }) }));
    expect(screen.getByRole("heading", { level: 2, name: ro ? "Ofertă cu produsele selectate" : "Смета с выбранным оборудованием" })).toBeInTheDocument();
  });

  it("retains the expired-link warning and administrator privacy notice", async () => {
    render(await PasswordRecoveryPage({ searchParams: Promise.resolve({ lang, recovery_error: "expired" }) }));
    expect(screen.getByRole("alert")).toHaveTextContent(ro ? /nevalid sau a expirat/ : /недействительна или истекла/);
    expect(screen.getByText(ro ? /Administratorul nu vede și nu stabilește parola/ : /Администратор не видит и не задаёт пароль/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
