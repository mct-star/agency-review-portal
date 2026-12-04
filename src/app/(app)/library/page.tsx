import type { Metadata } from "next";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getUserProfile } from "@/lib/supabase/server";
import MediaBank from "@/components/admin/MediaBank";

export const metadata: Metadata = {
  title: "Photo and video library | AGENCY",
  description: "Your real photos and clips, in one place",
};

/**
 * The photo and video library for the signed-in company. A company user
 * sees their own library; an admin gets a company picker. The data comes
 * through /api/bank, which checks company membership on every request.
 */
export default async function LibraryPage() {
  const profile = await getUserProfile();
  if (!profile) return null;

  const supabase = await createAdminSupabaseClient();
  const isAdmin = profile.role === "admin";

  let query = supabase.from("companies").select("id, name, spokesperson_name, post_pack").order("name");
  if (!isAdmin) {
    if (!profile.company_id) {
      return <div role="status" className="workspace-panel workspace-panel-dashed max-w-3xl p-6 text-center text-sm text-gray-600 sm:p-10"><p>Your account is not linked to a company yet.</p></div>;
    }
    query = query.eq("id", profile.company_id);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let { data, error } = (await query) as { data: any[] | null; error: unknown };
  if (error) {
    // The pack column may not exist yet on an older database; the library works without it.
    let plain = supabase.from("companies").select("id, name, spokesperson_name").order("name");
    if (!isAdmin) plain = plain.eq("id", profile.company_id as string);
    ({ data, error } = (await plain) as { data: any[] | null; error: unknown });
  }
  const list = (data || []) as Array<{ id: string; name: string; spokesperson_name: string | null; post_pack?: string | null }>;
  if (list.length === 0) return <div role="status" className="workspace-panel workspace-panel-dashed max-w-3xl p-6 text-center text-sm text-gray-600 sm:p-10"><p>No companies yet.</p></div>;

  const initial =
    list.find((c) => c.id === profile.company_id) ||
    list.find((c) => c.name === "AGENCY Bristol") ||
    list[0];
  return (
    <div className="md:pr-14">
      <MediaBank companies={list} initialCompanyId={initial.id} />
    </div>
  );
}
