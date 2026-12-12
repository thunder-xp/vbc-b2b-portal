import { afterEach, expect, it, vi } from "vitest";

import { GET } from "../commercial-opportunities/route";

const { authorize, rpc } = vi.hoisted(() => ({ authorize: vi.fn(), rpc: vi.fn() }));
vi.mock("@/src/lib/cron-auth", () => ({ authorizeCronRequest: authorize }));
vi.mock("@/src/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));

afterEach(() => { vi.resetAllMocks(); vi.restoreAllMocks(); });

it("submits one bounded projection transaction per authorized tick", async () => {
  authorize.mockResolvedValue({ authorized: true });
  const result = { status: "succeeded", companiesProcessed: 0, failures: 0 };
  rpc.mockResolvedValue({ data: result, error: null });
  const response = await GET(new Request("http://localhost/api/cron/commercial-opportunities"));
  expect(await response.json()).toEqual(result);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("process_partner_commercial_opportunity_dirty_companies", { target_limit: 4 });
});

it("surfaces a cancelled database transaction for the next scheduled retry", async () => {
  authorize.mockResolvedValue({ authorized: true });
  rpc.mockResolvedValue({ data: null, error: { code: "57014" } });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await GET(new Request("http://localhost/api/cron/commercial-opportunities"));
  expect(response.status).toBe(500);
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ errorCode: "57014" }));
  expect(rpc).toHaveBeenCalledTimes(1);
});

const tick = () => GET(new Request("http://localhost/api/cron/commercial-opportunities"));
const ok = (companiesProcessed: number, failures = 0) => ({
  data: { status: failures ? "failed" : "succeeded", companiesProcessed, failures }, error: null,
});

it("bounds a busy tick to four sequential small transactions", async () => {
  authorize.mockResolvedValue({ authorized: true });
  rpc.mockResolvedValue(ok(4));
  expect(await (await tick()).json()).toMatchObject({ companiesProcessed: 16, batches: 4 });
  expect(rpc).toHaveBeenCalledTimes(4);
  for (const [, args] of rpc.mock.calls) expect(args).toEqual({ target_limit: 4 });
});

it("continues past backed-off companies and stops when drained", async () => {
  authorize.mockResolvedValue({ authorized: true });
  rpc.mockResolvedValueOnce(ok(0, 4)).mockResolvedValueOnce(ok(2));
  expect(await (await tick()).json()).toMatchObject({ companiesProcessed: 2, failures: 4, status: "partial" });
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("keeps committed progress visible if the next transaction times out", async () => {
  authorize.mockResolvedValue({ authorized: true });
  rpc.mockResolvedValueOnce(ok(4)).mockResolvedValueOnce({ error: { code: "57014" } });
  const response = await tick();
  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ companiesProcessed: 4 });
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("stops on a competing worker", async () => {
  authorize.mockResolvedValue({ authorized: true });
  rpc.mockResolvedValue({ data: { status: "locked", companiesProcessed: 0 } });
  expect((await (await tick()).json()).status).toBe("locked");
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("does no work before authorization", async () => {
  authorize.mockResolvedValue({ authorized: false });
  expect((await tick()).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});

it("yields for a slow batch before the function deadline", async () => {
  authorize.mockResolvedValue({ authorized: true });
  vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(41_000);
  rpc.mockResolvedValue(ok(4));
  expect((await (await tick()).json()).companiesProcessed).toBe(4);
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("resumes a time-sliced batch in a new transaction", async () => {
  authorize.mockResolvedValue({ authorized: true });
  rpc.mockResolvedValueOnce({ data: { ...ok(2).data, budgetReached: true } }).mockResolvedValueOnce(ok(1));
  expect((await (await tick()).json()).companiesProcessed).toBe(3);
  expect(rpc).toHaveBeenCalledTimes(2);
});
