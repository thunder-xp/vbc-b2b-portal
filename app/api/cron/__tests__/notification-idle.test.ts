import { afterEach, expect, it, vi } from "vitest";
import { GET } from "../notification-deliveries/route";

const { run, tick } = vi.hoisted(() => ({ run: vi.fn(), tick: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn(), NextResponse: Response }));
vi.mock("@/src/lib/cron-auth", () => ({ authorizeCronRequest: () => ({ authorized: true }) }));
vi.mock("@/src/modules/integration/sync/commercial-sync-tick", () => ({ signalCommercialSync: tick }));
vi.mock("@/src/modules/notifications/gateway", () => ({
  NotificationDeliveryWorkerService: class { run = run; },
  SupabaseNotificationDeliveryRepository: class {},
  SmtpNotificationChannelAdapter: class {},
  createMoldcellSmsChannelAdapter: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("keeps all ticks, one idle heartbeat per ten minutes, deliveries and failures", async () => {
  vi.useFakeTimers();
  vi.stubEnv("COMMUNICATION_OUTBOUND_KILL_SWITCH", "OFF");
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const request = new Request("https://example.test/cron");
  run.mockResolvedValue({ claimed: 0 });
  for (let minute = 0; minute < 10; minute++) {
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 20, 10, minute)));
    expect((await GET(request)).status).toBe(200);
  }
  expect(tick).toHaveBeenCalledTimes(10);
  expect(run).toHaveBeenCalledTimes(10);
  expect(info).toHaveBeenCalledOnce();
  run.mockResolvedValueOnce({ claimed: 1, failed: 1 });
  await GET(request);
  expect(info).toHaveBeenCalledTimes(2);
  run.mockRejectedValueOnce(new Error("offline"));
  expect((await GET(request)).status).toBe(500);
  expect(error).toHaveBeenCalledOnce();
});
