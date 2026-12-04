import type { Metadata } from "next";
import Link from "next/link";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getUserProfile } from "@/lib/supabase/server";
import WeeklyInterview from "@/components/hospitality/WeeklyInterview";

export const metadata: Metadata = { title: "Talk through the week | AGENCY" };
export const dynamic = "force-dynamic";

export default async function WeekInterviewPage({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const profile = await getUserProfile();
  if (!profile) return null;
  const params = await searchParams;
  const companyId = profile.role === "admin" ? params.company || profile.company_id : profile.company_id;
  if (!companyId) return <div role="status" className="workspace-panel workspace-panel-dashed max-w-3xl p-6 text-center text-sm text-gray-600 sm:p-10"><p>Choose a company first.</p></div>;

  const supabase = await createAdminSupabaseClient();
  const { data: company } = await supabase.from("companies").select("id, name, post_pack").eq("id", companyId).maybeSingle();
  if (!company) return <div role="status" className="workspace-panel workspace-panel-dashed max-w-3xl p-6 text-center text-sm text-gray-600 sm:p-10"><p>Company not found.</p></div>;
  if (profile.role !== "admin" && profile.company_id !== companyId) return null;
  if (company.post_pack !== "hospitality") {
    return (
      <div className="space-y-6">
        <h1 className="workspace-title">Talk through the week</h1>
        <div className="workspace-panel workspace-panel-dashed max-w-3xl p-6 text-center text-sm text-gray-600 sm:p-10">
          <p>This is part of the hospitality pack.</p>
          <p className="mt-5">
            <Link href={`/setup/${companyId}/hospitality`} className="workspace-button workspace-button-secondary">Change the pack to use it</Link>
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <div>
        <h1 className="workspace-title">Talk through the week</h1>
        <p className="workspace-description">{company.name}. One chat becomes a week of posts, each with a photo, waiting for you to approve.</p>
      </div>
      <WeeklyInterview companyId={company.id as string} />
    </div>
  );
}
