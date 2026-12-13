import { describe, expect, it, vi } from "vitest";
import { cacheAccessRead, withAccessReads } from "../access-read-scope";

describe("access reads in a single handler", () => {
  it("shares pending reads only within the same request, identity, company and loader", async () => {
    const load = vi.fn(async (user: string, company: string) => ({ user, company }));
    const first = cacheAccessRead(load);
    const second = cacheAccessRead(load);
    const run = () => withAccessReads(async () => {
      const current = first("a", "b");
      expect(first("a", "b")).toBe(current);
      expect(first("c", "b")).not.toBe(current);
      expect(first("a", "d")).not.toBe(current);
      expect(second("a", "b")).not.toBe(current);
      await Promise.resolve();
      expect(first("a", "b")).toBe(current);
      return current;
    });
    const [a, b] = await Promise.all([run(), run()]);
    expect(a).not.toBe(b);
    expect(load).toHaveBeenCalledTimes(8);
  });

  it("preserves denial and reloads after permissions change", async () => {
    const load = vi.fn(async () => true).mockRejectedValueOnce(new Error("denied"));
    const read = cacheAccessRead(load);
    await withAccessReads(async () => {
      await expect(read()).rejects.toThrow("denied");
      await expect(read()).rejects.toThrow("denied");
    });
    expect(load).toHaveBeenCalledOnce();
    await expect(withAccessReads(read)).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
