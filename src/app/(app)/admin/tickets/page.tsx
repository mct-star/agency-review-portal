import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/supabase/admin";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import TicketsTable from "./TicketsTable";

export const metadata = {
  title: "Support Tickets",
};

export default async function AdminTicketsPage() {
  const profile = await requireAdmin();
  if (!profile) redirect("/login");

  const supabase = await createAdminSupabaseClient();
  const { data, error } = await supabase
    .from("support_tickets")
    .select("*, company:companies(name)")
    .order("created_at", { ascending: false })
    .limit(100);

  const tickets = (data || []).map((row) => {
    const { company, ...rest } = row as Record<string, unknown> & { company?: { name?: string } | { name?: string }[] | null };
    const name = Array.isArray(company) ? company[0]?.name : company?.name;
    return { ...rest, company_name: name ?? null };
  }) as unknown as React.ComponentProps<typeof TicketsTable>["tickets"];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="workspace-title">Support Tickets</h1>
        <p className="workspace-description">
          View and manage user-reported issues
        </p>
      </div>
      {error && (
        <p className="text-sm text-red-600">The tickets did not load: {error.message}</p>
      )}
      <div>
        <TicketsTable tickets={tickets} />
      </div>
    </div>
  );
}
