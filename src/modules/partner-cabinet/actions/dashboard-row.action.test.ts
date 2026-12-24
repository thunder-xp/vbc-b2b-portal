import { expect, it, vi } from "vitest";
import { getAuthenticatedUser } from "../../access-control/actions/service-factory";
import { createWorkspaceHomeService } from "./service-factory";
import { getDashboardRowAction } from "./dashboard-row.action";

vi.mock("../../access-control/actions/service-factory", () => ({ getAuthenticatedUser: vi.fn() }));
vi.mock("./service-factory", () => ({ createWorkspaceHomeService: vi.fn() }));

it("rejects a stale opportunity cursor before any session or repository read", async () => {
  await expect(getDashboardRowAction({ row: "opportunities", offset: 12 })).rejects.toMatchObject({ name: "ZodError" });
  expect(getAuthenticatedUser).not.toHaveBeenCalled();
  expect(createWorkspaceHomeService).not.toHaveBeenCalled();
});
