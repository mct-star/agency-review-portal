import Link from "next/link";
import { createServerSupabaseClient, getUserProfile } from "@/lib/supabase/server";
import { notFound, redirect } from "next/navigation";
import Badge from "@/components/ui/Badge";
import WeekReviewTabs from "@/components/content/WeekReviewTabs";
import ApproveWeekButton from "@/components/review/ApproveWeekButton";
import MetricoolExportButton from "@/components/weeks/MetricoolExportButton";
import { formatWeekLabel } from "@/lib/utils/format-week-label";
import type { Company, ContentPiece, ContentImage, ContentAsset } from "@/types/database";

interface PageProps {
  params: Promise<{ weekId: string }>;
}

export default async function WeekReviewPage({ params }: PageProps) {
  const { weekId } = await params;
  const profile = await getUserProfile();
  if (!profile) return null;

  // A venue has one week page of its own, with the download on it.
  const venue = profile.company as { post_pack?: string | null } | null | undefined;
  if (profile.role !== "admin" && venue?.post_pack === "hospitality") redirect("/review");

  const supabase = await createServerSupabaseClient();

  // Fetch week with company data
  const { data: week } = await supabase
    .from("weeks")
    .select("*, company:companies(*)")
    .eq("id", weekId)
    .single();

  if (!week) notFound();

  const company = week.company as Company;

  // Fetch content pieces first, then batch-fetch their images and assets
  const { data: piecesData } = await supabase
    .from("content_pieces")
    .select("*")
    .eq("week_id", weekId)
    .order("sort_order", { ascending: true });

  const pieces = (piecesData || []) as ContentPiece[];
  const pieceIds = pieces.map((p) => p.id);

  // A blog's website preview: the draft pull request Vercel builds (POST /api/publish/website with preview).
  const blogIds = pieces.filter((p) => p.content_type === "blog_article").map((p) => p.id);
  const [imagesForPieces, assetsForPieces, previewLinks] = await Promise.all([
    supabase
      .from("content_images")
      .select("*")
      .in("content_piece_id", pieceIds.length > 0 ? pieceIds : ["__none__"])
      .order("sort_order", { ascending: true }),
    supabase
      .from("content_assets")
      .select("*")
      .in("content_piece_id", pieceIds.length > 0 ? pieceIds : ["__none__"])
      .order("sort_order", { ascending: true }),
    blogIds.length > 0
      ? supabase
          .from("content_syndication_links")
          .select("content_piece_id, external_url, created_at")
          .eq("platform", "website_preview")
          .in("content_piece_id", blogIds)
          .order("created_at", { ascending: true })
      : Promise.resolve({ data: [] as Array<{ content_piece_id: string; external_url: string }> }),
  ]);

  // The newest preview per blog.
  const websitePreviews: Record<string, string> = {};
  for (const link of (previewLinks.data || []) as Array<{ content_piece_id: string; external_url: string }>) {
    websitePreviews[link.content_piece_id] = link.external_url;
  }

  const imagesByPiece = new Map<string, ContentImage[]>();
  for (const img of (imagesForPieces.data || []) as ContentImage[]) {
    const existing = imagesByPiece.get(img.content_piece_id) || [];
    existing.push(img);
    imagesByPiece.set(img.content_piece_id, existing);
  }

  const assetsByPiece = new Map<string, ContentAsset[]>();
  for (const asset of (assetsForPieces.data || []) as ContentAsset[]) {
    const existing = assetsByPiece.get(asset.content_piece_id) || [];
    existing.push(asset);
    assetsByPiece.set(asset.content_piece_id, existing);
  }

  // Enrich pieces with their images and assets
  const enrichedPieces = pieces.map((p) => ({
    ...p,
    images: imagesByPiece.get(p.id) || [],
    assets: assetsByPiece.get(p.id) || [],
  }));

  // Group by content type
  // Memes and videos are feed posts too; the PDF guide travels with its blog.
  const socialPieces = enrichedPieces.filter((p) => ["social_post", "meme", "video", "video_script"].includes(p.content_type));
  const blogPieces = enrichedPieces
    .filter((p) => p.content_type === "blog_article" || p.content_type === "pdf_guide")
    .sort((a, b) => (a.content_type === "blog_article" ? 0 : 1) - (b.content_type === "blog_article" ? 0 : 1));
  const articlePieces = enrichedPieces.filter((p) => p.content_type === "linkedin_article");

  // Progress stats
  const totalPieces = pieces.length;
  const approvedCount = pieces.filter((p) => p.approval_status === "approved").length;
  // Approve week covers pieces awaiting a decision; one with changes
  // requested stays out until it is revised.
  const pendingCount = pieces.filter((p) => p.approval_status === "pending").length;
  const changesCount = pieces.filter((p) => p.approval_status === "changes_requested").length;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm text-gray-500">
        <Link href="/review" className="hover:text-gray-700">
          Weeks
        </Link>
        <span>/</span>
        <span className="text-gray-900">
          {formatWeekLabel(week.date_start, week.week_number)}
        </span>
      </div>

      {/* Header */}
      <div className="rounded-lg border border-gray-200 bg-white p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="text-2xl font-bold text-gray-900">
                {formatWeekLabel(week.date_start, week.week_number, " Review")}
              </h1>
              <Badge status={week.status} />
            </div>
            {week.title && (
              <p className="mt-1 text-gray-600">{week.title}</p>
            )}
            <p className="mt-1 text-sm text-gray-500">
              {new Date(week.date_start + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })} to {new Date(week.date_end + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
              <span className="ml-2 text-gray-500">| {company.name}</span>
            </p>
            {week.pillar && (
              <div className="mt-2 flex gap-1">
                <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                  Pillar: {week.pillar}
                </span>
                {week.theme && (
                  <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                    Theme: {week.theme}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <a
              href={`/api/generate/report/preview?weekId=${weekId}&companyId=${company.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center rounded-md border border-violet-200 bg-violet-50 px-3 py-1.5 text-sm font-medium text-violet-700 transition-colors hover:bg-violet-100"
            >
              Preview Report
            </a>
            <a
              href={`/api/generate/report?weekId=${weekId}&companyId=${company.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center rounded-md border border-sky-200 bg-sky-50 px-3 py-1.5 text-sm font-medium text-sky-700 transition-colors hover:bg-sky-100"
            >
              Strategy Report
            </a>
            {socialPieces.length > 0 && (
              <MetricoolExportButton
                weekId={weekId}
                draft={approvedCount < totalPieces}
              />
            )}
          </div>
        </div>

        {/* Approve week: every piece not yet approved, recorded one by one */}
        {pendingCount > 0 && (
          <div className="mt-4">
            <ApproveWeekButton weekId={weekId} unapprovedCount={pendingCount} />
          </div>
        )}

        {/* Progress bar */}
        {totalPieces > 0 && (
          <div className="mt-4">
            <div className="flex justify-between text-sm">
              <span className="text-gray-600">
                {approvedCount}/{totalPieces} approved
              </span>
              {changesCount > 0 && (
                <span className="text-amber-600">
                  {changesCount} need changes
                </span>
              )}
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100">
              <div
                className="h-full rounded-full bg-green-500 transition-all"
                style={{
                  width: `${totalPieces ? (approvedCount / totalPieces) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Delivery panel — appears when all pieces are approved */}
      {totalPieces > 0 && approvedCount === totalPieces && (
        <div className="rounded-lg border-2 border-green-200 bg-green-50 p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-green-100">
              <svg className="h-5 w-5 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <div>
              <h2 className="text-lg font-bold text-green-800">
                {formatWeekLabel(week.date_start, week.week_number, " Approved")}
              </h2>
              <p className="text-sm text-green-600">All {totalPieces} pieces approved. Ready to deliver.</p>
            </div>
          </div>

          {/* Deploy week: one confirmed action that queues the week (13 Nov 2026) */}
          {(profile.role === "admin" || profile.can_publish) && (
            <Link href={`/review/${weekId}/deploy`} className="workspace-button mb-4 inline-block">
              Deploy week
            </Link>
          )}

          <div className="grid gap-3 sm:grid-cols-3">
            {/* Scheduling CSV */}
            {socialPieces.length > 0 && (
              <MetricoolExportButton weekId={weekId} draft={false} />
            )}

            {/* Direct LinkedIn publish */}
            {(profile.role === "admin" || profile.can_publish) && <Link
              href={`/publish?companyId=${encodeURIComponent(company.id)}`}
              className="flex items-center gap-2 rounded-lg border border-blue-200 bg-white px-4 py-3 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50"
            >
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>
              </svg>
              Publishing options
            </Link>}

            {/* Draft CSV for preview. The button shows any post held out of the file. */}
            <MetricoolExportButton
              weekId={weekId}
              draft
              className="flex w-full items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50"
            />
          </div>
        </div>
      )}

      {/* Tabbed content */}
      <WeekReviewTabs
        socialPieces={socialPieces}
        blogPieces={blogPieces}
        articlePieces={articlePieces}
        allPieces={enrichedPieces}
        authorName={company.spokesperson_name || "Author"}
        authorTagline={company.spokesperson_tagline || "Healthcare Demand Generation"}
        authorAvatarUrl={company.profile_picture_url || undefined}
        brandColor={company.brand_color || "#0a66c2"}
        companyName={company.name}
        companyLogoUrl={company.logo_url || undefined}
        websitePreviews={websitePreviews}
      />
    </div>
  );
}
