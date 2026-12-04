import type { Metadata } from "next";
import Link from "next/link";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getUserProfile } from "@/lib/supabase/server";
import ComingUp from "@/components/hospitality/ComingUp";

export const metadata: Metadata = { title: "Coming up | AGENCY" };
export const dynamic = "force-dynamic";

export default async function ComingUpPage({ searchParams }: { searchParams: Promise<{ company?: string }> }) {
  const profile = await getUserProfile();
  if (!profile) return null;
  const params = await searchParams;
  const companyId = profile.role === "admin" ? params.company || profile.company_id : profile.company_id;
  if (!companyId) return <div role="status" className="workspace-panel workspace-panel-dashed max-w-3xl p-6 text-center text-sm text-gray-600 sm:p-10"><p>Choose a company first.</p></div>;
  if (profile.role !== "admin" && profile.company_id !== companyId) return null;

  const supabase = await createAdminSupabaseClient();
  const { data: company } = await supabase.from("companies").select("id, name, post_pack").eq("id", companyId).maybeSingle();
  if (!company) return <div role="status" className="workspace-panel workspace-panel-dashed max-w-3xl p-6 text-center text-sm text-gray-600 sm:p-10"><p>Company not found.</p></div>;
  if (company.post_pack !== "hospitality") {
    return (
      <div className="space-y-6">
        <h1 className="workspace-title">Coming up</h1>
        <div className="workspace-panel workspace-panel-dashed max-w-3xl p-6 text-center text-sm text-gray-600 sm:p-10">
          <p>This is for venues.</p>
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
        <h1 className="workspace-title">Coming up</h1>
        <p className="workspace-description">
          {company.name}. Your events and new dishes, menus and offers. We draft the posts for them at the right time, one a day, and you approve each one.
        </p>
      </div>
      <ComingUp companyId={company.id as string} />
    </div>
  );
}
