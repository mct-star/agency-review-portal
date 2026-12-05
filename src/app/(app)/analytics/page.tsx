import type { Metadata } from "next";
import { createServerSupabaseClient, getUserProfile } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import PollButton from "./PollButton";
import UpgradeGate from "@/components/billing/UpgradeGate";
import { effectivePlanFor, FEATURE_PLANS, planAllows } from "@/lib/plan-gate";

export const metadata: Metadata = {
  title: "LinkedIn analytics | AGENCY",
  description: "Engagement for LinkedIn posts published through this platform",
};

interface AnalyticsRow {
  id: string;
  content_piece_id: string | null;
  publishing_job_id: string | null;
  platform: string;
  external_post_id: string | null;
  impressions: number;
  likes: number;
  comments: number;
  shares: number;
  clicks: number;
  engagement_rate: number;
  post_type: string | null;
  day_of_week: string | null;
  posted_at: string | null;
  last_polled_at: string | null;
  poll_count: number;
  content_pieces?: { title: string; content_type: string; post_type: string | null } | null;
}

export default async function AnalyticsPage() {
  const profile = await getUserProfile();
  if (!profile) redirect("/login");

  // Plan check: the same table the menu reads (src/lib/plan-features.ts).
  if (profile.role !== "admin" && profile.company_id) {
    const plan = await effectivePlanFor(profile.company_id);
    if (plan && !planAllows(plan, "analytics")) {
      return (
        <div className="p-6">
          <UpgradeGate allowed={false} featureName="Analytics" requiredPlan={FEATURE_PLANS.analytics} companyId={profile.company_id}>
            <div />
          </UpgradeGate>
        </div>
      );
    }
  }

  const supabase = await createServerSupabaseClient();

  // Fetch analytics data
  const query = supabase
    .from("post_analytics")
    .select("*, content_pieces(title, content_type, post_type)")
    .order("posted_at", { ascending: false })
    .limit(100);

  // Non-admin users only see their own company
  if (profile.role !== "admin" && profile.company_id) {
    query.eq("company_id", profile.company_id);
  }

  const { data: analytics } = await query;
  const rows = (analytics || []) as AnalyticsRow[];

  // Calculate summary stats
  const totalPosts = rows.length;
  const avgEngagement =
    totalPosts > 0
      ? rows.reduce((sum, r) => sum + (r.engagement_rate || 0), 0) / totalPosts
      : 0;

  // Best post type
  const postTypeStats = new Map<string, { total: number; count: number }>();
  for (const row of rows) {
    const pt = row.post_type || row.content_pieces?.post_type || row.content_pieces?.content_type || "unknown";
    const existing = postTypeStats.get(pt) || { total: 0, count: 0 };
    existing.total += row.likes + row.comments + row.shares;
    existing.count += 1;
    postTypeStats.set(pt, existing);
  }

  let bestPostType = "N/A";
  let bestPostTypeAvg = 0;
  for (const [pt, stats] of postTypeStats) {
    const avg = stats.count > 0 ? stats.total / stats.count : 0;
    if (avg > bestPostTypeAvg) {
      bestPostTypeAvg = avg;
      bestPostType = pt;
    }
  }

  // Best day of week
  const dayStats = new Map<string, { total: number; count: number }>();
  for (const row of rows) {
    if (!row.day_of_week) continue;
    const existing = dayStats.get(row.day_of_week) || { total: 0, count: 0 };
    existing.total += row.likes + row.comments + row.shares;
    existing.count += 1;
    dayStats.set(row.day_of_week, existing);
  }

  let bestDay = "N/A";
  let bestDayAvg = 0;
  for (const [day, stats] of dayStats) {
    const avg = stats.count > 0 ? stats.total / stats.count : 0;
    if (avg > bestDayAvg) {
      bestDayAvg = avg;
      bestDay = day;
    }
  }

  // Post type breakdown for bar chart
  const postTypeBreakdown = Array.from(postTypeStats.entries())
    .map(([name, stats]) => ({
      name: formatLabel(name),
      avgEngagement: stats.count > 0 ? stats.total / stats.count : 0,
      count: stats.count,
    }))
    .sort((a, b) => b.avgEngagement - a.avgEngagement);

  const maxPostTypeEngagement = Math.max(
    ...postTypeBreakdown.map((p) => p.avgEngagement),
    1
  );

  // Day of week breakdown
  const dayOrder = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const dayBreakdown = dayOrder
    .map((day) => {
      const stats = dayStats.get(day);
      return {
        name: day,
        avgEngagement: stats && stats.count > 0 ? stats.total / stats.count : 0,
        count: stats?.count || 0,
      };
    })
    .filter((d) => d.count > 0);

  const maxDayEngagement = Math.max(
    ...dayBreakdown.map((d) => d.avgEngagement),
    1
  );

  const isAdmin = profile.role === "admin";

  return (
    <div className="space-y-6 md:pr-14">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-5">
        <div>
          <h1 className="workspace-title">LinkedIn analytics</h1>
          <p className="workspace-description max-w-2xl">
            Engagement for LinkedIn posts published through this platform. Other social networks and posts published outside this platform are not counted here.
          </p>
        </div>
        {isAdmin && <div className="shrink-0"><PollButton /></div>}
      </div>

      {/* Summary Cards */}
      <dl className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <SummaryCard
          label="Posts tracked"
          value={totalPosts.toString()}
          sublabel="with analytics"
        />
        <SummaryCard
          label="Avg engagement rate"
          value={`${avgEngagement.toFixed(1)}%`}
          sublabel="across all posts"
        />
        <SummaryCard
          label="Best post type"
          value={formatLabel(bestPostType)}
          muted={bestPostType === "N/A" || bestPostType === "unknown"}
          sublabel={bestPostTypeAvg > 0 ? `${bestPostTypeAvg.toFixed(1)} avg interactions` : ""}
        />
        <SummaryCard
          label="Best day"
          value={bestDay}
          muted={bestDay === "N/A"}
          sublabel={bestDayAvg > 0 ? `${bestDayAvg.toFixed(1)} avg interactions` : ""}
        />
      </dl>

      {(postTypeBreakdown.length > 0 || dayBreakdown.length > 0) && (
      <div className="grid gap-4 lg:grid-cols-2">
      {/* Post Type Breakdown */}
      {postTypeBreakdown.length > 0 && (
        <div className="workspace-panel p-6">
          <h2 className="workspace-section-title mb-4">
            Performance by post type
          </h2>
          <div className="space-y-3">
            {postTypeBreakdown.map((pt) => (
              <div key={pt.name} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1 sm:flex">
                <span title={pt.name} className="col-span-3 truncate text-sm text-gray-600 sm:w-28 sm:shrink-0">
                  {pt.name}
                </span>
                <div className="flex-1" aria-hidden="true">
                  <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        background: "var(--purple-ink)",
                        width: `${(pt.avgEngagement / maxPostTypeEngagement) * 100}%`,
                      }}
                    />
                  </div>
                </div>
                <span className="w-20 shrink-0 text-right text-sm font-medium tabular-nums text-gray-900">
                  {pt.avgEngagement.toFixed(1)} avg
                </span>
                <span className="w-14 shrink-0 text-right text-xs text-gray-600">
                  {pt.count} post{pt.count !== 1 ? "s" : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Day of Week Breakdown */}
      {dayBreakdown.length > 0 && (
        <div className="workspace-panel p-6">
          <h2 className="workspace-section-title mb-4">
            Performance by day of week
          </h2>
          <div className="space-y-3">
            {dayBreakdown.map((d) => (
              <div key={d.name} className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 gap-y-1 sm:flex">
                <span className="col-span-3 text-sm text-gray-600 sm:w-28 sm:shrink-0">
                  {d.name}
                </span>
                <div className="flex-1" aria-hidden="true">
                  <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        background: "var(--purple-ink)",
                        width: `${(d.avgEngagement / maxDayEngagement) * 100}%`,
                      }}
                    />
                  </div>
                </div>
                <span className="w-20 shrink-0 text-right text-sm font-medium tabular-nums text-gray-900">
                  {d.avgEngagement.toFixed(1)} avg
                </span>
                <span className="w-14 shrink-0 text-right text-xs text-gray-600">
                  {d.count} post{d.count !== 1 ? "s" : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      </div>
      )}

      {/* Performance Table */}
      <div>
      <div className="workspace-panel overflow-hidden">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 id="recent-performance" className="workspace-section-title">
            Recent post performance
          </h2>
        </div>
        {rows.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-gray-500">
              No analytics data yet. Publish posts to LinkedIn and poll for metrics.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto focus-visible:outline-offset-[-3px]!" role="region" aria-labelledby="recent-performance" tabIndex={0}>
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-[var(--surface)]">
                  <th scope="col" className="px-6 py-3 text-xs font-medium text-gray-600 sm:text-sm">Post</th>
                  <th scope="col" className="px-4 py-3 text-xs font-medium text-gray-600 sm:text-sm text-right">Likes</th>
                  <th scope="col" className="px-4 py-3 text-xs font-medium text-gray-600 sm:text-sm text-right">Comments</th>
                  <th scope="col" className="px-4 py-3 text-xs font-medium text-gray-600 sm:text-sm text-right">Shares</th>
                  <th scope="col" className="whitespace-nowrap px-4 py-3 text-xs font-medium text-gray-600 sm:text-sm text-right">Engagement</th>
                  <th scope="col" className="px-4 py-3 text-xs font-medium text-gray-600 sm:text-sm">Day</th>
                  <th scope="col" className="px-4 py-3 text-xs font-medium text-gray-600 sm:text-sm">Published</th>
                  <th scope="col" className="py-3 pl-4 pr-6 text-xs font-medium text-gray-600 sm:text-sm text-right">Polls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((row) => {
                  const title =
                    row.content_pieces?.title ||
                    (row.external_post_id
                      ? `Post ${row.external_post_id.slice(-8)}`
                      : "Untitled");
                  const totalInteractions = row.likes + row.comments + row.shares;

                  return (
                    <tr key={row.id} className="hover:bg-gray-50 focus-within:bg-gray-50">
                      <td title={title} className="px-6 py-3 max-w-xs truncate font-medium text-gray-900">
                        {title}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                        {row.likes}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                        {row.comments}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                        {row.shares}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span
                          className={`inline-flex min-w-8 justify-center rounded-md px-2 py-0.5 text-sm font-medium tabular-nums ${
                            totalInteractions >= 20
                              ? "bg-emerald-100 font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-300"
                              : totalInteractions >= 5
                              ? "bg-amber-100 text-amber-700 ring-1 ring-inset ring-amber-300"
                              : "bg-gray-100 text-gray-700"
                          }`}
                        >
                          {totalInteractions}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-600">
                        {row.day_of_week ? row.day_of_week.slice(0, 3) : "-"}
                      </td>
                      <td className="px-4 py-3 text-gray-600">
                        {row.posted_at
                          ? new Date(row.posted_at).toLocaleDateString("en-GB", {
                              day: "numeric",
                              month: "short",
                            })
                          : "-"}
                      </td>
                      <td className="py-3 pl-4 pr-6 text-right text-gray-600 tabular-nums">
                        {row.poll_count}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  sublabel,
  muted,
}: {
  label: string;
  value: string;
  sublabel: string;
  muted?: boolean;
}) {
  return (
    <div className="workspace-panel flex min-w-0 flex-col p-4 sm:p-5">
      <dt className="min-h-[2.5em] text-sm text-gray-600 sm:min-h-0">
        {label}
      </dt>
      <dd className={`mt-2 font-medium tabular-nums [overflow-wrap:anywhere] ${muted ? "text-xl text-gray-600 sm:text-2xl" : "text-2xl sm:text-3xl"}`}>{value}</dd>
      {sublabel && (
        <dd className="mt-auto pt-1 text-xs text-gray-600">{sublabel}</dd>
      )}
    </div>
  );
}

function formatLabel(slug: string): string {
  return slug
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
