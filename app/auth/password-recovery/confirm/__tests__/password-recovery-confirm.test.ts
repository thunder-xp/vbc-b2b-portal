import { describe, expect, it, vi } from "vitest";
import { GET } from "../route";

const verifyOtp = vi.hoisted(() => vi.fn());
vi.mock("@/src/lib/supabase/server", () => ({ createClient: async () => ({ auth: { verifyOtp } }) }));

describe("recovery confirmation redirect", () => {
  it.each(["ru", "ro", "unsupported"])("only forwards a supported language (%s) and the error class", async (lang) => {
    verifyOtp.mockResolvedValueOnce({ error: { message: "expired" } });
    const result = await GET(new Request("https://qa.invalid/auth/password-recovery/confirm?type=recovery&token_hash=fixture&lang=" + lang));
    const target = new URL(result.headers.get("location")!);
    expect(target.pathname).toBe("/auth/password-recovery");
    expect(Object.fromEntries(target.searchParams)).toEqual({
      ...(lang === "unsupported" ? {} : { lang }), recovery_error: "expired",
    });
  });

  it("keeps the language on success and discards the one-time arguments", async () => {
    verifyOtp.mockResolvedValueOnce({ error: null });
    const result = await GET(new Request("https://qa.invalid/auth/password-recovery/confirm?type=recovery&token_hash=fixture&lang=ro"));
    expect(result.headers.get("location")).toBe("https://qa.invalid/auth/password-recovery?lang=ro");
  });
});
