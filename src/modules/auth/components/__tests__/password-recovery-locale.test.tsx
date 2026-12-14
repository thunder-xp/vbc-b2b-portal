import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import PasswordRecoveryPage from "@/app/auth/password-recovery/page";

const mock = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
  auth: { getUser: vi.fn(), updateUser: vi.fn(), signOut: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => mock }));
vi.mock("@/src/lib/supabase/client", () => ({ createClient: () => mock }));

describe("password recovery locale", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.auth.getUser.mockResolvedValue({ data: { user: { id: "qa" } } });
    mock.auth.updateUser.mockResolvedValue({ error: null });
  });

  it.each([
    ["ru", "&lang=ru"],
    ["ro", "&lang=ro"],
    [undefined, ""],
    ["unsupported", ""],
  ] as const)("preserves the explicit supported language %s on success", async (lang, suffix) => {
    render(await PasswordRecoveryPage({ searchParams: Promise.resolve({ lang }) }));
    const button = screen.getByRole("button");
    await waitFor(() => expect(button).toBeEnabled());
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(lang === "ro" ? "Parolă nouă" : "Новый пароль"), "example-input");
    await user.type(screen.getByLabelText(lang === "ro" ? "Repetați parola" : "Повторите пароль"), "example-input");
    await user.click(button);
    expect(mock.auth.updateUser).toHaveBeenCalledTimes(1);
    expect(mock.auth.signOut).toHaveBeenCalledTimes(1);
    expect(mock.replace).toHaveBeenCalledWith("/auth/sign-in?password_reset=1" + suffix);
  });

  it("keeps the Romanian warning and stays on the form on failure", async () => {
    mock.auth.updateUser.mockResolvedValue({ error: { message: "test failure" } });
    render(await PasswordRecoveryPage({ searchParams: Promise.resolve({ lang: "ro" }) }));
    const button = screen.getByRole("button");
    await waitFor(() => expect(button).toBeEnabled());
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Parolă nouă"), "example-input");
    await user.type(screen.getByLabelText("Repetați parola"), "example-input");
    await user.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("Parola nu a putut fi schimbată.");
    expect(mock.auth.signOut).not.toHaveBeenCalled();
    expect(mock.replace).not.toHaveBeenCalled();
  });
});
