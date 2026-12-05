import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({ admin: null as unknown, repair: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ requireAdmin: async () => state.admin, createAdminSupabaseClient: async () => ({}) }));
vi.mock("@/lib/linkedin/repair-activity-posts", () => ({ repairActivityJobs: state.repair }));

import { POST } from "./route";
const req = (body: unknown) => new Request("http://localhost/api/admin/linkedin-activity-repair", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => { state.admin = { id: "u", role: "admin" }; state.repair.mockReset().mockResolvedValue({ dryRun: true, repaired: [], failed: [], skipped: [] }); });

describe("POST /api/admin/linkedin-activity-repair", () => {
  it("is admin only", async () => {
    state.admin = null;
    expect((await POST(req({}))).status).toBe(403);
    expect(state.repair).not.toHaveBeenCalled();
  });
  it("defaults to a dry run", async () => {
    await POST(req({ jobId: "j1" }));
    expect(state.repair).toHaveBeenCalledWith(expect.anything(), { dryRun: true, jobId: "j1" });
  });
  it("applies only when dryRun is explicitly false", async () => {
    await POST(req({ jobId: "j1", dryRun: false }));
    expect(state.repair).toHaveBeenCalledWith(expect.anything(), { dryRun: false, jobId: "j1" });
  });
});
