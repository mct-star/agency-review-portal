import { redirect } from "next/navigation";
import { createServerSupabaseClient, getUserProfile } from "@/lib/supabase/server";
import Link from "next/link";
import AddCompanyButton from "./AddCompanyButton";
import ViewAsButton from "./ViewAsButton";
import type { Company } from "@/types/database";

export default async function CompaniesPage() {
  const profile = await getUserProfile();
  if (!profile) redirect("/login");

  // Non-admin users should never see the companies grid
  if (profile.role !== "admin") {
    redirect(profile.company_id ? `/setup/${profile.company_id}` : "/home");
  }

  const supabase = await createServerSupabaseClient();
  const { data: companies } = await supabase
    .from("companies")
    .select("*")
    .order("name");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-5">
        <h1 className="workspace-title">Companies</h1>
        <AddCompanyButton />
      </div>

      {/* Company cards */}
      <div className="grid items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(companies || []).map((company: Company) => {
          const initials = (company.spokesperson_name || company.name)
            .split(" ")
            .map((n: string) => n[0])
            .join("")
            .toUpperCase()
            .slice(0, 2);

          return (
            <div key={company.id} className="workspace-panel workspace-card flex h-full flex-col overflow-hidden focus-within:border-[#a58bbf]!">
            <Link
              href={`/setup/${company.id}`}
              className="group block flex-1 transition-all hover:bg-gray-50 focus-visible:outline-offset-[-3px]! focus-visible:rounded-t-xl"
            >
              {/* Brand bar */}
              <div className="h-1.5" style={{ backgroundColor: company.brand_color || "#d4bdf4" }} />

              <div className="p-5">
                <div className="flex items-start gap-4">
                  {/* Logo or initials */}
                  <div className="shrink-0">
                    {company.logo_url ? (
                      <img
                        src={company.logo_url}
                        alt={company.name}
                        className="h-12 w-12 rounded-lg border border-gray-200 bg-[var(--surface)] object-contain p-1.5"
                      />
                    ) : (
                      <div
                        className={`flex h-12 w-12 items-center justify-center rounded-lg text-sm font-bold ${company.brand_color ? "text-white" : "border border-[#d4bdf4] text-[#38234d]"}`}
                        style={{ backgroundColor: company.brand_color || "#e2d3fa" }}
                      >
                        {initials}
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <h3 className="text-base font-semibold text-gray-900 group-hover:text-violet-800">
                      {company.name}
                    </h3>
                    {company.spokesperson_name && (
                      <div className="mt-1 flex items-center gap-2">
                        {company.profile_picture_url ? (
                          <img
                            src={company.profile_picture_url}
                            alt={company.spokesperson_name}
                            className="h-5 w-5 rounded-full object-cover"
                          />
                        ) : (
                          <div
                            className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${company.brand_color ? "text-white" : "text-[#38234d]"}`}
                            style={{ backgroundColor: company.brand_color || "#e9dcff" }}
                          >
                            {company.spokesperson_name.split(" ").map((n: string) => n[0]).join("").slice(0, 2)}
                          </div>
                        )}
                        <span className="text-sm text-gray-500">{company.spokesperson_name}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-600 break-all">{company.slug}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${
                      company.plan === "agency"
                        ? "bg-violet-100 text-violet-800"
                        : company.plan === "pro"
                        ? "bg-sky-100 text-sky-800"
                        : "bg-gray-100 text-gray-700"
                    }`}>
                      {company.plan || "free"}
                    </span>
                  </div>
                  <span className="text-sm font-medium text-gray-700 transition-colors group-hover:text-violet-700">
                    Configure <span aria-hidden="true">→</span>
                  </span>
                </div>
              </div>
            </Link>
            <div className="mt-auto">
              <ViewAsButton companyId={company.id} companyName={company.name} />
            </div>
            </div>
          );
        })}
      </div>

      {(!companies || companies.length === 0) && (
        <div className="workspace-panel workspace-panel-dashed p-6 text-center sm:p-10">
          <p className="text-gray-500">No companies yet. Add your first company to get started.</p>
        </div>
      )}
    </div>
  );
}
