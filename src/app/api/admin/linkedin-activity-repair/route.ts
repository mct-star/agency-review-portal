import { NextResponse } from "next/server";
import { requireAdmin, createAdminSupabaseClient } from "@/lib/supabase/admin";
import { repairActivityJobs } from "@/lib/linkedin/repair-activity-posts";

export const maxDuration = 60;

/**
 * POST /api/admin/linkedin-activity-repair  { jobId?: string, dryRun?: boolean }
 *
 * One-off, admin only. Re-resolves "Mark as posted" rows that stored an activity
 * number as a post id (see repair-activity-posts.ts). A dry run is the default:
 * it reports what would change and writes nothing. Send dryRun false to apply,
 * and jobId to touch a single row.
 */
export async function POST(request: Request) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "Admin only" }, { status: 403 });
  const body = await request.json().catch(() => ({} as Record<string, unknown>));
  const jobId = typeof body.jobId === "string" && body.jobId ? body.jobId : undefined;
  const dryRun = body.dryRun !== false;
  try {
    const report = await repairActivityJobs(await createAdminSupabaseClient(), { dryRun, jobId });
    return NextResponse.json(report);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The repair failed." }, { status: 500 });
  }
}
