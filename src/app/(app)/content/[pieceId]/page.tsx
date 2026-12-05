import Link from "next/link";
import { createServerSupabaseClient, getUserProfile } from "@/lib/supabase/server";
import { redirect, notFound } from "next/navigation";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canAccessCompany } from "@/lib/auth/permissions";
import Badge from "@/components/ui/Badge";
import ContentViewTabs from "@/components/content/ContentViewTabs";
import ApprovalButtons from "@/components/content/ApprovalButtons";
import CommentThread from "@/components/comments/CommentThread";
import CommentForm from "@/components/comments/CommentForm";
import { formatWeekLabel } from "@/lib/utils/format-week-label";
import ContentAssets from "@/components/content/ContentAssets";
import BankPicker from "@/components/content/BankPicker";
import PlatformVariants from "@/components/content/PlatformVariants";
import GenerateActions from "@/components/content/GenerateActions";
import { resolveBlogTarget } from "@/lib/publishing/blog-target";
import WebsitePublishPanel from "@/components/content/WebsitePublishPanel";
import BlogImageRecordPanel from "@/components/content/BlogImageRecordPanel";
import { loadBlogImagesPayload } from "@/lib/publishing/blog-images";
import LinkedInPublishButton from "@/components/content/LinkedInPublishButton";
import DeletePieceButton from "@/components/content/DeletePieceButton";
import type { Comment, ContentImage, User } from "@/types/database";
import { resolvePieceMedia } from "@/lib/content/piece-media";
import { basePostType, pieceFeed } from "@/lib/content/feed";
import ContentSourceReference from "@/components/content/ContentSourceReference";
import ReviewNotes from "@/components/content/ReviewNotes";
import NewsletterCopyPanel from "@/components/content/NewsletterCopyPanel";
import MarkPostedControl from "@/components/content/MarkPostedControl";
import { buildNewsletterCopy } from "@/lib/publishing/newsletter-copy";
import { canManageChannels } from "@/lib/auth/permissions";
import QuestionsPanel from "@/components/content/QuestionsPanel";
import { approvalLockReason, findOpenQuestions } from "@/lib/content/open-questions";

interface PageProps {
  params: Promise<{ pieceId: string }>;
}

const contentTypeLabels: Record<string, string> = {
  social_post: "Social Post",
  blog_article: "Blog Article",
  linkedin_article: "LinkedIn Article",
  pdf_guide: "PDF Guide",
  video_script: "Video Script",
  video: "Video",
  meme: "Meme",
};

export default async function ContentPiecePage({ params }: PageProps) {
  const { pieceId } = await params;
  const profile = await getUserProfile();
  if (!profile) return null; // Layout handles the "no profile" state

  const supabase = await createServerSupabaseClient();

  const { data: piece } = await supabase
    .from("content_pieces")
    .select("*, week:weeks(*)")
    .eq("id", pieceId)
    .single();

  if (!piece || !canAccessCompany(profile, piece.company_id)) notFound();

  const { data: images } = await supabase
    .from("content_images")
    .select("*")
    .eq("content_piece_id", pieceId)
    .order("sort_order", { ascending: true });

  // Every asset with a file: the media rule needs cards, videos and PDFs, not just gallery images.
  const { data: mediaAssets } = await supabase
    .from("content_assets")
    .select("asset_type, file_url, text_content, asset_metadata")
    .eq("content_piece_id", pieceId)
    .not("file_url", "is", null);
  const media = resolvePieceMedia(piece, images || [], mediaAssets || []);
  const isCompanyPagePiece = pieceFeed(piece.post_type) === "company_page";

  const { data: comments } = await supabase
    .from("comments")
    .select("*, user:users(*)")
    .eq("content_piece_id", pieceId)
    .order("created_at", { ascending: true });

  // Fetch company data for LinkedIn preview (spokesperson name, brand color)
  const { data: company } = await supabase
    .from("companies")
    .select("name, logo_url, spokesperson_name, spokesperson_tagline, brand_color, profile_picture_url, post_pack")
    .eq("id", piece.company_id)
    .single();


  // People are admin-only under RLS. The piece company was authorised above.
  const { data: spokesperson } = piece.spokesperson_id
    ? await (await createAdminSupabaseClient()).from("company_spokespersons")
        .select("name, tagline, profile_picture_url")
        .eq("id", piece.spokesperson_id)
        .eq("company_id", piece.company_id)
        .maybeSingle()
    : { data: null };

  // Find the first generated image for preview (if any)
  const previewImageUrl = (images && images.length > 0) ? images[0].public_url : null;

  // A LinkedIn newsletter article is pasted by hand; this is what was recorded when it went out.
  const newsletterCopy = piece.content_type === "linkedin_article"
    ? buildNewsletterCopy({ title: piece.title, markdown_body: piece.markdown_body, imageUrl: null })
    : null;
  let newsletterPublished: { by: string | null; at: string } | null = null;
  if (newsletterCopy) {
    const adminDb = await createAdminSupabaseClient();
    const { data: job } = await adminDb.from("publishing_jobs").select("published_at, triggered_by")
      .eq("content_piece_id", pieceId).eq("company_id", piece.company_id)
      .eq("target_platform", "linkedin_newsletter").eq("status", "published")
      .order("published_at", { ascending: false }).limit(1).maybeSingle();
    if (job?.published_at) {
      const { data: by } = job.triggered_by
        ? await adminDb.from("users").select("full_name, email").eq("id", job.triggered_by).maybeSingle()
        : { data: null };
      newsletterPublished = { by: by?.full_name || by?.email || null, at: job.published_at };
    }
  }

  // A LinkedIn post made by hand is marked with its link; this is what was recorded.
  const canMarkPosted = canManageChannels(profile, piece.company_id)
    && !["linkedin_article", "blog_article"].includes(piece.content_type)
    && (profile.role === "admin" || company?.post_pack !== "hospitality");
  let handPosted: { url: string | null; at: string | null } | null = null;
  if (canMarkPosted) {
    const adminDb = await createAdminSupabaseClient();
    const { data: postedJob } = await adminDb.from("publishing_jobs").select("external_url, published_at")
      .eq("content_piece_id", pieceId).eq("company_id", piece.company_id)
      .in("target_platform", ["linkedin_personal", "linkedin_company"]).eq("status", "published")
      .not("external_id", "is", null)
      .order("published_at", { ascending: false }).limit(1).maybeSingle();
    if (postedJob) handPosted = { url: postedJob.external_url, at: postedJob.published_at };
  }

  // Rendered videos written back by the Mac (phone clips and podcast hook clips).
  const { data: videoAssets } = await supabase
    .from("content_assets")
    .select("id, file_url, text_content, asset_metadata")
    .eq("content_piece_id", pieceId)
    .eq("asset_metadata->>type", "rendered_video")
    .order("created_at", { ascending: true });

  // The weekly PDF guide, written back by the Mac beside the blog article.
  const { data: pdfAssets } = await supabase
    .from("content_assets")
    .select("id, file_url, text_content")
    .eq("content_piece_id", pieceId)
    .eq("asset_type", "pdf_file")
    .not("file_url", "is", null)
    .order("created_at", { ascending: false })
    .limit(1);
  const pdf = pdfAssets?.[0] ?? null;

  // A blog's image prompts, for its website panel.
  const { data: blogPrompts } = piece.content_type === "blog_article"
    ? await supabase.from("content_assets").select("asset_type, text_content")
        .eq("content_piece_id", pieceId)
        .in("asset_type", ["hero_image_prompt", "cover_image_prompt", "in_article_image_prompt_1", "in_article_image_prompt_2", "in_article_image_prompt_3"])
    : { data: null };
  const blogPrompt = (t: string) => blogPrompts?.find(a => a.asset_type === t)?.text_content || null;
  const articlePrompts = [1, 2, 3].flatMap(n => {
    const prompt = blogPrompt(`in_article_image_prompt_${n}`);
    return prompt ? [{ n, prompt }] : [];
  });
  const articleDone = [1, 2, 3].filter(n => (images || []).some(i => i.archetype === `in_article_image_prompt_${n}`));
  // The services the blog can point readers to: the company's own publish target.
  const websiteTarget = profile.role === "admin" && piece.content_type === "blog_article"
    ? await resolveBlogTarget(await createAdminSupabaseClient(), piece.company_id)
    : null;
  const websiteClusters = websiteTarget ? ("target" in websiteTarget ? websiteTarget.target.ctaClusters : []) : undefined;

  // A blog's image records, share image and image checks, for everyone who can see the piece.
  // The piece's company was authorised above; the company's gate settings are read on the service role.
  const blogImages = piece.content_type === "blog_article"
    ? await loadBlogImagesPayload(await createAdminSupabaseClient(), piece)
    : null;

  // The blog's website preview pull request, newest first (POST /api/publish/website with preview).
  const { data: previewLink } = piece.content_type === "blog_article"
    ? await supabase.from("content_syndication_links").select("external_url")
      .eq("content_piece_id", pieceId).eq("platform", "website_preview")
      .order("created_at", { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const websitePreviewUrl = (previewLink as { external_url?: string } | null)?.external_url || null;

  // Questions a writer left for a person in the text. The answers already
  // given are loaded by the panel from /api/content/[pieceId]/questions.
  const openQuestions = findOpenQuestions(piece.markdown_body);
  const lockReason = approvalLockReason(piece.markdown_body);

  // Long-form reads get the dictate bar: notes spoken while scrolling, kept per paragraph.
  const dictatedNotes = ["blog_article", "linkedin_article"].includes(piece.content_type);

  return (
    <div className={`mx-auto max-w-6xl space-y-6${dictatedNotes ? " pb-28" : ""}`}>
      <nav aria-label="Content breadcrumb" className="flex flex-wrap items-center gap-2 text-sm text-gray-500">
        <Link href="/review" className="flex min-h-11 items-center hover:text-gray-900">Content Review</Link>
        {piece.week_id && (piece.week?.week_number ?? 0) > 0 && <><span aria-hidden="true">/</span><Link href={`/review/${piece.week_id}`} className="flex min-h-11 items-center hover:text-gray-900">{formatWeekLabel(piece.week?.date_start, piece.week?.week_number ?? 0)}</Link></>}
      </nav>

      {/* Header */}
      <div className="workspace-panel p-5 sm:p-6">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row">
          <div>
            <span className="workspace-eyebrow">
              {contentTypeLabels[piece.content_type]}
            </span>
            <h1 className="mt-3 text-gray-900 [overflow-wrap:anywhere]">
              {piece.title}
            </h1>
          </div>
          <Badge status={piece.approval_status} />
        </div>

        {/* Metadata */}
        <div className="mt-4 flex flex-wrap gap-3 text-sm text-gray-500">
          {piece.day_of_week && (
            <span>{piece.day_of_week}</span>
          )}
          {piece.scheduled_time && (
            <span>{piece.scheduled_time}</span>
          )}
          {piece.word_count && (
            <span>{piece.word_count.toLocaleString()} words</span>
          )}
          {piece.pillar && (
            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium">
              {piece.pillar}
            </span>
          )}
          {piece.audience_theme && (
            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium">
              Theme: {piece.audience_theme}
            </span>
          )}
          <ContentSourceReference reference={piece.topic_bank_ref} isAdmin={profile.role === "admin"} />
          {pieceFeed(piece.post_type) === "company_page" && (
            <span className="rounded bg-gray-900 px-1.5 py-0.5 text-xs font-medium text-white">
              Company page
            </span>
          )}
          {piece.post_type && (
            <span className="text-gray-500">{basePostType(piece.post_type)}</span>
          )}
        </div>
      </div>

      {(videoAssets || []).length > 0 && (
        <div className="workspace-panel p-5 sm:p-6">
          <h3 className="mb-3 text-sm font-semibold text-gray-900">Video</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {(videoAssets || []).map((v) => {
              const meta = (v.asset_metadata || {}) as { aspect?: string; durationSeconds?: number; thumbnailUrl?: string };
              return (
                <div key={v.id} className="space-y-1">
                  <video controls playsInline preload="metadata" poster={meta.thumbnailUrl} src={v.file_url || undefined} className="w-full rounded-lg border border-gray-200 bg-black" />
                  <p className="text-xs text-gray-500">{[meta.aspect, meta.durationSeconds ? `${meta.durationSeconds}s` : null, v.text_content].filter(Boolean).join(" · ")}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {pdf?.file_url && (
        <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-gray-900">{pdf.text_content || "PDF guide"}</h3>
            <a href={pdf.file_url} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-violet-700 hover:underline">
              Open or download the PDF
            </a>
          </div>
          <iframe src={`${pdf.file_url}#view=FitH`} title={pdf.text_content || "PDF guide"} className="h-[80vh] w-full rounded border border-gray-200" />
        </div>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
      {/* Content Body + LinkedIn Preview (tabbed) */}
      <ContentViewTabs
        markdownBody={piece.markdown_body}
        firstComment={piece.first_comment}
        contentType={piece.content_type}
        {...(isCompanyPagePiece
          ? { authorName: company?.name || "Company page", authorAvatarUrl: company?.logo_url || undefined, authorTagline: "Company page" }
          : {
              authorName: spokesperson ? spokesperson.name : company?.spokesperson_name || "Author",
              authorAvatarUrl: spokesperson ? spokesperson.profile_picture_url || undefined : company?.profile_picture_url || undefined,
              authorTagline: spokesperson ? spokesperson.tagline || "" : company?.spokesperson_tagline || "",
            })}
        brandColor={company?.brand_color || "#0a66c2"}
        postType={basePostType(piece.post_type)}
        imageUrl={previewImageUrl}
        media={media}
        companyId={piece.company_id}
        contentPieceId={piece.id}
        blogImages={piece.content_type === "blog_article" ? (images || []) : undefined}
      />

        </div>
        <aside className="xl:sticky xl:top-6 xl:max-h-[calc(100vh-3rem)] xl:overflow-y-auto" aria-label="Review decision">
      <QuestionsPanel
        pieceId={piece.id}
        companyId={piece.company_id}
        open={openQuestions}
        approved={piece.approval_status === "approved"}
      />
      {/* Approval Actions */}
      <ApprovalButtons
        pieceId={piece.id}
        weekId={piece.week_id}
        currentStatus={piece.approval_status}
        lockReason={lockReason}
      />

        </aside>
      </div>

      {dictatedNotes && (
        <ReviewNotes pieceId={piece.id} companyId={piece.company_id} title={piece.title || ""} />
      )}

      {/* Images */}
      {(images || []).length > 0 && (
        <div className="workspace-panel p-5 sm:p-6">
          <h3 className="mb-3 text-sm font-semibold text-gray-900">
            Associated Images
          </h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {(images || []).map((img: ContentImage) => (
              <div key={img.id} className="space-y-1">
                <img
                  src={img.public_url}
                  alt={img.filename}
                  className="rounded-lg border border-gray-200"
                />
                <p className="text-xs text-gray-500">{img.filename}</p>
                {img.archetype && (
                  <p className="text-xs text-gray-500">{img.archetype}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Real photos and clips from the bank */}
      {profile.role === "admin" && <BankPicker pieceId={piece.id} companyId={piece.company_id} />}

      {/* Content Assets */}
      <ContentAssets
        pieceId={piece.id}
        isAdmin={profile.role === "admin"}
      />

      {/* Platform Variants (only for social posts) */}
      {(piece.content_type === "social_post" ||
        piece.content_type === "linkedin_article") && (
        <PlatformVariants
          pieceId={piece.id}
          isAdmin={profile.role === "admin"}
        />
      )}

      {/* Generate Actions (admin only) */}
      <GenerateActions
        pieceId={piece.id}
        companyId={piece.company_id}
        contentType={piece.content_type}
        isAdmin={profile.role === "admin"}
      />

      {(profile.role === "admin" || profile.can_publish) && piece.approval_status === "approved" && ["social_post", "video", "video_script"].includes(piece.content_type) && (
        <div className="workspace-panel space-y-3 p-5">
          <h2 className="text-lg font-semibold">Publish this content</h2>
          <p className="text-sm text-gray-600">Choose a connected account and time, then confirm the publishing details.</p>
          <Link href={`/publish?companyId=${encodeURIComponent(piece.company_id)}&pieceId=${encodeURIComponent(piece.id)}`} className="workspace-button">Choose destination and time</Link>
        </div>
      )}

      {canMarkPosted && (
        <div className="workspace-panel space-y-3 p-5" data-testid="mark-posted-panel">
          <div>
            <h2 className="text-lg font-semibold">Posted it by hand?</h2>
            <p className="text-sm text-gray-600">Paste the link to the LinkedIn post. The portal records it as published and reads its figures once a day. Nothing is posted to LinkedIn.</p>
          </div>
          <MarkPostedControl pieceId={piece.id} posted={handPosted} />
        </div>
      )}

      {/* Publishing always goes through the confirm step below, which shows
          the exact post; there is no one-click approve-and-publish. */}
      {/* The Mac path handles memes and multi-image social posts; ordinary social posts use Publish. */}
      {/* Company page posts go out through the company page's own schedule, never the spokesperson's profile. */}
      {profile.role === "admin" && !isCompanyPagePiece && ["none", "image", "images"].includes(media.shape) && (piece.content_type === "meme" || (piece.content_type === "social_post" && media.shape === "images")) && (
        <LinkedInPublishButton
          pieceId={piece.id}
          companyId={piece.company_id}
          isApproved={piece.approval_status === "approved"}
          authorPersonName={spokesperson ? spokesperson.name : company?.spokesperson_name}
          authorAvatarUrl={spokesperson ? spokesperson.profile_picture_url : company?.profile_picture_url}
          authorTagline={spokesperson ? spokesperson.tagline : company?.spokesperson_tagline}
        />
      )}

      {/* LinkedIn newsletter article: no integration, so a copy-ready page and a manual "Mark as published". */}
      {piece.content_type === "linkedin_article" && (
        <NewsletterCopyPanel
          pieceId={piece.id}
          {...newsletterCopy!}
          imageUrl={previewImageUrl}
          isApproved={piece.approval_status === "approved"}
          canMarkPublished={canManageChannels(profile, piece.company_id)}
          published={newsletterPublished}
        />
      )}

      {/* Blog images: the record on each image, the share image and the checks (blogs only) */}
      {blogImages && ("error" in blogImages
        ? <div className="workspace-panel p-5 sm:p-6"><p className="text-sm text-red-600">{blogImages.error}</p></div>
        : <BlogImageRecordPanel pieceId={piece.id} initial={blogImages} />)}

      {/* Website (admin only, blogs only): images, preview, then a pull request */}
      {profile.role === "admin" && piece.content_type === "blog_article" && (
        <WebsitePublishPanel
          pieceId={piece.id}
          companyId={piece.company_id}
          isApproved={piece.approval_status === "approved"}
          heroPrompt={blogPrompt("hero_image_prompt")}
          coverPrompt={blogPrompt("cover_image_prompt")}
          hasHero={(images || []).some(i => i.archetype === "hero_image_prompt")}
          hasOg={(images || []).some(i => i.archetype === "cover_image_prompt")}
          articlePrompts={articlePrompts}
          articleDone={articleDone}
          clusters={websiteClusters}
          previewUrl={websitePreviewUrl}
        />
      )}

      {/* Delete (admin only) */}
      {profile.role === "admin" && (
        <DeletePieceButton
          pieceId={piece.id}
          weekId={piece.week_id}
          title={piece.title}
        />
      )}

      {/* Comments */}
      <div className="workspace-panel p-5 sm:p-6">
        <h3 className="mb-4 text-sm font-semibold text-gray-900">
          Comments ({(comments || []).length})
        </h3>
        <CommentThread comments={(comments || []) as (Comment & { user: User })[]} />
        <CommentForm pieceId={piece.id} weekId={piece.week_id} />
      </div>
    </div>
  );
}
