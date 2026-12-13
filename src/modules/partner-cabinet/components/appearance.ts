import "server-only";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";

export async function partnerAppearance(userId: string) {
  const key = "nt-appearance-" + createHash("sha256").update(userId).digest("hex").slice(0, 24);
  const value = (await cookies()).get(key)?.value;
  const choice: "LIGHT" | "DARK" | "SYSTEM" = value === "DARK" || value === "SYSTEM" ? value : "LIGHT";
  return { key, choice };
}
export type Appearance = Awaited<ReturnType<typeof partnerAppearance>>;
