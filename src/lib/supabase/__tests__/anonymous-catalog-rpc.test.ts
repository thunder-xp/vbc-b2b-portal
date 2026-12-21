import { describe, it, expect, vi } from "vitest";
import { isTemporaryFailure, readAnonymousRpc } from "../anonymous-catalog-rpc";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../public", () => ({ createPublicReadClient: () => ({ rpc }) }));

describe("anonymous catalog RPC boundary", () => {
  it.each([[0,""], [503,"PGRST003"], [500,"57014"], [504,""], [429,""]])(
    "recognizes transient %i %s", (status, code) => expect(isTemporaryFailure(status, code)).toBe(true),
  );
  it.each([[404,""], [400,"22023"], [401,""], [403,"42501"], [500,"22023"]])(
    "does not trip on invalid input or denial %i %s", (status, code) => expect(isTemporaryFailure(status, code)).toBe(false),
  );
  it("shares one signal, retains locale, never retries or caches the result", async () => {
    const retry = vi.fn(async () => ({ data: ["item"], status: 200, error: null }));
    const abortSignal = vi.fn(() => ({ retry }));
    rpc.mockReturnValue({ abortSignal });
    const load = (p_search: string, p_locale = "ru") =>
      readAnonymousRpc("search", "list_public_retail_products_v6", { p_search, p_locale }, value => value, "a".repeat(32));
    await Promise.all([load("Model"), load("model"), load("model", "ro")]);
    expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(retry).toHaveBeenCalledTimes(2);
    expect(retry).toHaveBeenCalledWith(false);
    await load("Model");
    expect(retry).toHaveBeenCalledTimes(3);
  });
  it("propagates the deadline to the Supabase transport", async () => {
    vi.useFakeTimers();
    try {
      const cancelled = vi.fn();
      rpc.mockReturnValue({ abortSignal: (signal: AbortSignal) => ({
        retry: () => new Promise((_, reject) => signal.addEventListener("abort", () => {
          cancelled();
          reject(signal.reason);
        })),
      }) });
      const result = readAnonymousRpc("facets", "list_public_retail_facets_v2", {}, value => value, "a".repeat(32));
      const assertion = expect(result).rejects.toMatchObject({ reason: "timeout" });
      await vi.advanceTimersByTimeAsync(3101);
      await assertion;
      expect(cancelled).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ["listing", "list_public_retail_products_v6"], ["facets", "list_public_retail_facets_v2"],
    ["categories", "list_public_retail_categories"], ["showcase", "get_public_retail_showcase_v7"],
    ["product", "get_public_retail_product"], ["related", "list_public_retail_related_products"],
    ["search", "list_public_retail_products_v6"], ["hot", "list_public_retail_hot_products_v3"],
  ] as const)("rejects changed snapshots before parsing or caching %s", async (kind, name) => {
    rpc.mockClear();
    const parse = vi.fn();
    const retry = vi.fn(async () => ({ status: 409, error: { code: "PT409" }, data: null }));
    rpc.mockReturnValue({ abortSignal: () => ({ retry }) });
    const revision = "a".repeat(32);
    await expect(readAnonymousRpc(kind, name, { p_locale: "ro" }, parse, revision))
      .rejects.toMatchObject({ reason: "revision" });
    expect(parse).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("read_public_retail_at_revision_v1", {
      p_revision: revision, p_operation: name, p_args: { p_locale: "ro" },
    });
    expect(retry).toHaveBeenCalledWith(false);
  });

  it("never attaches a post-publication caller to an old projection", async () => {
    const first = Promise.withResolvers<{ data: string; status: number; error: null }>();
    const latest = { data: "new", status: 200, error: null };
    const retry = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(latest);
    rpc.mockReturnValue({ abortSignal: () => ({ retry }) });
    const load = (revision: string) => readAnonymousRpc("listing", "list_public_retail_products_v6", {}, x => x, revision);
    const old = load("a".repeat(32));
    await vi.waitFor(() => expect(retry).toHaveBeenCalledOnce());
    await expect(load("b".repeat(32))).resolves.toBe("new");
    first.resolve({ ...latest, data: "old" });
    await expect(old).resolves.toBe("old");
    await expect(load("b".repeat(32))).resolves.toBe("new");
  });
});
