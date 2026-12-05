import { describe, it, expect, vi } from "vitest";
import { fakeSupabase } from "@/test/fake-supabase";
import { repairActivityJobs } from "./repair-activity-posts";

const ACT = "7524755431408259072";
const wrong = (id = "j1") => ({ id, content_piece_id: "p1", external_id: `urn:li:ugcPost:${ACT}`, publish_payload: { manual: true, source: "manual", link_kind: "activity", author_checked: false } });
const resolved = { ok: true as const, urn: "urn:li:share:7524755430531715073", authorHandle: null };

function setup(rows: unknown[], staleCount = 1) {
  return fakeSupabase({ publishing_jobs: { data: rows }, post_analytics: { data: [], count: staleCount } });
}
const updates = (calls: ReturnType<typeof fakeSupabase>["calls"]) => calls.filter((c) => c.table === "publishing_jobs" && c.method === "update");

describe("repairActivityJobs", () => {
  it("re-resolves an activity row and replaces the wrong external id, keeping the activity URN", async () => {
    const fake = setup([wrong()]);
    const resolve = vi.fn(async () => resolved);
    const report = await repairActivityJobs(fake.client as never, { dryRun: false, resolve });
    expect(resolve).toHaveBeenCalledWith(ACT);
    expect(report.repaired).toEqual([{ jobId: "j1", from: `urn:li:ugcPost:${ACT}`, to: resolved.urn, staleAnalyticsRows: 1 }]);
    expect(updates(fake.calls)).toHaveLength(1);
    expect(updates(fake.calls)[0].args[0]).toMatchObject({
      external_id: resolved.urn,
      publish_payload: { link_kind: "activity", activity_urn: `urn:li:activity:${ACT}`, repaired_from: `urn:li:ugcPost:${ACT}`, author_checked: false },
    });
  });

  it("changes nothing on a dry run, and says what it would do", async () => {
    const fake = setup([wrong()]);
    const report = await repairActivityJobs(fake.client as never, { dryRun: true, resolve: async () => resolved });
    expect(updates(fake.calls)).toHaveLength(0);
    expect(report.dryRun).toBe(true);
    expect(report.repaired).toHaveLength(1);
  });

  it("leaves a row alone when the page cannot be read, and never guesses", async () => {
    const fake = setup([wrong()]);
    const report = await repairActivityJobs(fake.client as never, { dryRun: false, resolve: async () => ({ ok: false as const, reason: "no pair" }) });
    expect(updates(fake.calls)).toHaveLength(0);
    expect(report.failed).toEqual([{ jobId: "j1", reason: "no pair" }]);
    expect(report.repaired).toEqual([]);
  });

  it("skips a row that is already repaired and one whose activity id cannot be known", async () => {
    const done = { ...wrong("j2"), external_id: resolved.urn, publish_payload: { link_kind: "activity", activity_urn: `urn:li:activity:${ACT}` } };
    const odd = { ...wrong("j3"), external_id: "urn:li:share:1", publish_payload: { link_kind: "activity" } };
    const fake = setup([done, odd]);
    const resolve = vi.fn(async () => resolved);
    const report = await repairActivityJobs(fake.client as never, { dryRun: false, resolve });
    expect(resolve).not.toHaveBeenCalled();
    expect(report.skipped.map((s) => s.jobId)).toEqual(["j2", "j3"]);
    expect(updates(fake.calls)).toHaveLength(0);
  });

  it("only touches the row asked for, and only rows of link kind activity", async () => {
    const fake = setup([wrong("j1")]);
    await repairActivityJobs(fake.client as never, { dryRun: true, jobId: "j1", resolve: async () => resolved });
    const eqs = fake.calls.filter((c) => c.table === "publishing_jobs" && c.method === "eq").map((c) => c.args);
    expect(eqs).toContainEqual(["publish_payload->>link_kind", "activity"]);
    expect(eqs).toContainEqual(["id", "j1"]);
  });
});
