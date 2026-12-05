import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveActivityPost, type ActivityResolution } from "./resolve-activity";

/**
 * One-off repair for "Mark as posted" rows made before activity links were
 * resolved: those stored the activity number as a ugcPost id, which is not the
 * post's id, so LinkedIn returned no figures for them. Each row is re-resolved
 * from LinkedIn's public page by exact activity match and its external_id
 * replaced; the activity URN and the old value are kept in publish_payload.
 * Reports every row it touched, skipped or could not read. A row it cannot
 * resolve is left exactly as it was. Rows in post_analytics under the old id
 * are counted, never changed.
 */
type Job = { id: string; content_piece_id: string | null; external_id: string | null; publish_payload: Record<string, unknown> | null };

export type RepairReport = {
  dryRun: boolean;
  repaired: Array<{ jobId: string; from: string | null; to: string; staleAnalyticsRows: number }>;
  failed: Array<{ jobId: string; reason: string }>;
  skipped: Array<{ jobId: string; reason: string }>;
};

export async function repairActivityJobs(
  supabase: SupabaseClient,
  options: { dryRun: boolean; jobId?: string; resolve?: (activityId: string) => Promise<ActivityResolution> },
): Promise<RepairReport> {
  const resolve = options.resolve ?? ((id: string) => resolveActivityPost(id));
  const report: RepairReport = { dryRun: options.dryRun, repaired: [], failed: [], skipped: [] };

  let query = supabase.from("publishing_jobs").select("id, content_piece_id, external_id, publish_payload")
    .eq("publish_payload->>link_kind", "activity").eq("status", "published");
  if (options.jobId) query = query.eq("id", options.jobId);
  const { data, error } = await query;
  if (error) throw new Error(`could not read the rows to repair: ${error.message}`);

  for (const job of (data || []) as Job[]) {
    const payload = job.publish_payload || {};
    if (typeof payload.activity_urn === "string") { report.skipped.push({ jobId: job.id, reason: "already repaired" }); continue; }
    const activityId = /^urn:li:ugcPost:(\d{15,25})$/.exec(job.external_id || "")?.[1];
    if (!activityId) { report.skipped.push({ jobId: job.id, reason: "the stored id is not an activity number stored as a ugcPost" }); continue; }
    const found = await resolve(activityId);
    if (!found.ok) { report.failed.push({ jobId: job.id, reason: found.reason }); continue; }

    const { count } = await supabase.from("post_analytics").select("external_post_id", { count: "exact", head: true })
      .eq("platform", "linkedin").eq("external_post_id", job.external_id!);
    if (!options.dryRun) {
      const { error: updateError } = await supabase.from("publishing_jobs").update({
        external_id: found.urn,
        publish_payload: { ...payload, activity_urn: `urn:li:activity:${activityId}`, repaired_from: job.external_id },
      }).eq("id", job.id);
      if (updateError) { report.failed.push({ jobId: job.id, reason: `could not update: ${updateError.message}` }); continue; }
    }
    report.repaired.push({ jobId: job.id, from: job.external_id, to: found.urn, staleAnalyticsRows: count ?? 0 });
  }
  return report;
}
