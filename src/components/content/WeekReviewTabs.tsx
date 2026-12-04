"use client";

import { useState } from "react";
import LinkedInPreview from "./LinkedInPreview";
import { resolvePieceMedia } from "@/lib/content/piece-media";
import { basePostType, feedLabel, hasBothFeeds, pieceFeed } from "@/lib/content/feed";
import MarkdownRenderer from "./MarkdownRenderer";
import BlogArticleView from "./BlogArticleView";
import OpenQuestionsBadge from "./OpenQuestionsBadge";
import { openItemCount } from "@/lib/content/open-questions";
import type { ContentPiece, ContentImage, ContentAsset } from "@/types/database";

type ReviewTab = "social" | "blog" | "article" | "assets";

interface PieceWithExtras extends ContentPiece {
  images: ContentImage[];
  assets: ContentAsset[];
}

interface WeekReviewTabsProps {
  socialPieces: PieceWithExtras[];
  blogPieces: PieceWithExtras[];
  articlePieces: PieceWithExtras[];
  allPieces: PieceWithExtras[];
  authorName: string;
  authorTagline?: string;
  authorAvatarUrl?: string;
  brandColor?: string;
  /** The company page posts as the company: its name and logo in the preview. */
  companyName?: string;
  companyLogoUrl?: string;
  /** A blog's website preview pull request, by piece id (Vercel posts the preview link on it). */
  websitePreviews?: Record<string, string>;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// Map post_type slugs to human-readable labels
const POST_TYPE_LABELS: Record<string, string> = {
  insight: "Problem Diagnosis",
  problem_post: "Problem Diagnosis",
  launch_story: "Launch Story",
  if_i_was: "If I Was...",
  contrarian: "Contrarian Take",
  contrarian_take: "Contrarian Take",
  tactical: "Tactical How-To",
  tactical_howto: "Tactical How-To",
  founder_friday: "Personal Reflection",
  blog_teaser: "Blog Teaser",
  experience_story: "Experience Story",
  expert_perspective: "Expert Perspective",
  client_result: "Client Result",
  data_insight: "Data Insight",
};

function getPostTypeLabel(postType: string | null): string {
  const slug = basePostType(postType);
  if (!slug) return "";
  return POST_TYPE_LABELS[slug] || slug.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-gray-100 text-gray-600",
  approved: "bg-green-100 text-green-700",
  changes_requested: "bg-amber-100 text-amber-700",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  approved: "Approved",
  changes_requested: "Changes Requested",
};

export default function WeekReviewTabs({
  socialPieces,
  blogPieces,
  articlePieces,
  allPieces,
  authorName,
  authorTagline,
  authorAvatarUrl,
  brandColor,
  companyName,
  companyLogoUrl,
  websitePreviews = {},
}: WeekReviewTabsProps) {
  // A feed chip on every post only when the week holds both feeds.
  const showFeedChips = hasBothFeeds(socialPieces);
  const [activeTab, setActiveTab] = useState<ReviewTab>("social");
  // Track which social posts are expanded (show full LinkedIn preview)
  const [expandedPieces, setExpandedPieces] = useState<Set<string>>(new Set());
  // Track image generation state per piece
  const [generatingImage, setGeneratingImage] = useState<Set<string>>(new Set());
  const [generatedImages, setGeneratedImages] = useState<Map<string, string>>(new Map());
  const [imageErrors, setImageErrors] = useState<Map<string, string>>(new Map());

  const handleGenerateImage = async (pieceId: string, companyId: string) => {
    // Find the image prompt from the piece's assets
    const piece = allPieces.find((p) => p.id === pieceId);
    const imagePromptAsset = piece?.assets.find((a) => a.asset_type === "image_prompt");
    if (!imagePromptAsset?.text_content) return;

    // Clear any previous error for this piece
    setImageErrors((prev) => { const next = new Map(prev); next.delete(pieceId); return next; });
    setGeneratingImage((prev) => new Set(prev).add(pieceId));

    try {
      const res = await fetch("/api/generate/images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          contentPieceId: pieceId,
          prompts: [{ prompt: imagePromptAsset.text_content, style: "vivid", aspectRatio: "1:1" }],
        }),
      });
      const data = await res.json();

      if (!res.ok || data.status === "failed") {
        // Show the actual error so the user knows what went wrong
        const msg = data.error || "Image generation failed";
        setImageErrors((prev) => new Map(prev).set(pieceId, msg));
        return;
      }

      // API returns DB rows with public_url field
      if (data.images?.[0]?.public_url) {
        setGeneratedImages((prev) => new Map(prev).set(pieceId, data.images[0].public_url));
      } else {
        setImageErrors((prev) => new Map(prev).set(pieceId, "Generation completed but no image URL was returned"));
      }
    } catch {
      setImageErrors((prev) => new Map(prev).set(pieceId, "Network error — could not reach the image API"));
    } finally {
      setGeneratingImage((prev) => {
        const next = new Set(prev);
        next.delete(pieceId);
        return next;
      });
    }
  };

  // Build tabs based on what content exists
  const tabs: { id: ReviewTab; label: string; count: number }[] = [
    { id: "social", label: "Social Posts", count: socialPieces.length },
    ...(blogPieces.length > 0
      ? [{ id: "blog" as ReviewTab, label: blogPieces.some((p) => p.content_type === "pdf_guide") ? "Blog and PDF" : "Blog", count: blogPieces.length }]
      : []),
    ...(articlePieces.length > 0
      ? [{ id: "article" as ReviewTab, label: "LinkedIn Article", count: articlePieces.length }]
      : []),
    { id: "assets", label: "Assets", count: allPieces.reduce((sum, p) => sum + p.assets.length, 0) },
  ];

  const toggleExpand = (pieceId: string) => {
    setExpandedPieces((prev) => {
      const next = new Set(prev);
      if (next.has(pieceId)) {
        next.delete(pieceId);
      } else {
        next.add(pieceId);
      }
      return next;
    });
  };

  // Sort social pieces by day_of_week order
  const sortedSocialPieces = [...socialPieces].sort((a, b) => {
    const dayA = a.day_of_week ? DAY_NAMES.indexOf(a.day_of_week) : a.sort_order;
    const dayB = b.day_of_week ? DAY_NAMES.indexOf(b.day_of_week) : b.sort_order;
    if (dayA !== dayB) return dayA - dayB;
    // Same day — sort by time
    return (a.scheduled_time || "").localeCompare(b.scheduled_time || "");
  });

  return (
    <div>
      {/* Tab bar */}
      {/* !p-1.5 leaves room for the focus outline inside the scrolling bar. */}
      <div className="workspace-tabs mb-6 overflow-x-auto !p-1.5">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            aria-pressed={activeTab === tab.id}
            className="flex items-center gap-2 whitespace-nowrap"
          >
            {tab.label}
            <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-700">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Social Posts tab */}
      {activeTab === "social" && (
        <div className="space-y-6">
          {sortedSocialPieces.length === 0 ? (
            <div className="workspace-panel workspace-panel-dashed p-10 text-center">
              <p className="text-sm text-gray-600">No social posts in this week.</p>
            </div>
          ) : (
            sortedSocialPieces.map((piece) => {
              const isExpanded = expandedPieces.has(piece.id);
              const generated = generatedImages.get(piece.id);
              const media = generated
                ? { shape: "image" as const, items: [{ kind: "image" as const, url: generated, alt: "" }] }
                : resolvePieceMedia(piece, piece.images, piece.assets);
              const previewImage = media.items.find((m) => m.kind === "image")?.url ?? null;
              const hasImagePrompt = piece.assets.some((a) => a.asset_type === "image_prompt");
              // Show generate button when no image exists, OR when there's an existing image (allow regeneration)
              const needsImage = hasImagePrompt;
              const isGenerating = generatingImage.has(piece.id);
              const imageError = imageErrors.get(piece.id);

              return (
                <div key={piece.id} className="rounded-lg border border-gray-200 bg-white">
                  {/* Piece header — always visible */}
                  <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      {/* Day badge */}
                      <div className="flex flex-col items-center rounded-lg bg-gray-50 px-3 py-1.5">
                        <span className="text-[10px] font-medium uppercase text-gray-500">
                          {piece.day_of_week || `#${piece.sort_order + 1}`}
                        </span>
                        {piece.scheduled_time && (
                          <span className="text-xs font-semibold text-gray-600">
                            {piece.scheduled_time.slice(0, 5)}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-gray-900">{piece.title}</h3>
                        <div className="flex flex-wrap items-center gap-2 mt-0.5">
                          {showFeedChips && (
                            <span
                              data-feed={pieceFeed(piece.post_type)}
                              className={
                                pieceFeed(piece.post_type) === "company_page"
                                  ? "rounded bg-gray-900 px-1.5 py-0.5 text-[10px] font-medium text-white"
                                  : "rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-700"
                              }
                            >
                              {feedLabel(pieceFeed(piece.post_type), authorName)}
                            </span>
                          )}
                          {piece.post_type && (
                            <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-600">
                              {getPostTypeLabel(piece.post_type)}
                            </span>
                          )}
                          {piece.content_type === "social_post" && (
                            <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-600">
                              LinkedIn
                            </span>
                          )}
                          {piece.content_type === "blog_article" && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600">
                              Blog
                            </span>
                          )}
                          {piece.content_type === "linkedin_article" && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600">
                              Article
                            </span>
                          )}
                          {piece.pillar && (
                            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-500">
                              {piece.pillar}
                            </span>
                          )}
                          {piece.word_count && (
                            <span className="text-[10px] text-gray-500">
                              {piece.word_count} words
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Image thumbnail */}
                      {previewImage && (
                        <img src={previewImage} alt="" className="h-10 w-10 rounded-md object-cover border border-gray-200" />
                      )}
                      {/* Generate Image button */}
                      {needsImage && (
                        <button
                          onClick={() => handleGenerateImage(piece.id, piece.company_id)}
                          disabled={isGenerating}
                          className="min-h-[44px] rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-100 disabled:opacity-50"
                        >
                          {isGenerating ? (
                            <span className="flex items-center gap-1">
                              <span className="h-3 w-3 animate-spin rounded-full border border-amber-300 border-t-amber-600" />
                              Generating...
                            </span>
                          ) : previewImage ? (
                            "Regenerate"
                          ) : (
                            "Generate Image"
                          )}
                        </button>
                      )}
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                          STATUS_STYLES[piece.approval_status] || STATUS_STYLES.pending
                        }`}
                      >
                        {STATUS_LABELS[piece.approval_status] || piece.approval_status}
                      </span>
                        <OpenQuestionsBadge count={openItemCount(piece.markdown_body)} />
                      <a href={`/content/${piece.id}`} className="workspace-button">Open to approve</a>
                      <button
                        onClick={() => toggleExpand(piece.id)}
                        className="workspace-button workspace-button-secondary"
                      >
                        {isExpanded ? "Collapse" : "Preview"}
                      </button>
                    </div>
                  </div>

                  {/* Image generation error banner */}
                  {imageError && (
                    <div className="border-b border-red-100 bg-red-50 px-4 py-2.5 flex items-start gap-2">
                      <svg className="mt-0.5 h-4 w-4 shrink-0 text-red-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <p className="text-xs text-red-700">{imageError}</p>
                    </div>
                  )}

                  {/* LinkedIn preview — expandable */}
                  {isExpanded && (
                    <div className="bg-gray-50 p-6">
                      <LinkedInPreview
                        {...(pieceFeed(piece.post_type) === "company_page"
                          ? { authorName: companyName || authorName, authorTagline: "Company page", authorAvatarUrl: companyLogoUrl || authorAvatarUrl }
                          : { authorName, authorTagline, authorAvatarUrl })}
                        postText={piece.markdown_body}
                        firstComment={piece.first_comment}
                        postType={basePostType(piece.post_type)}
                        imageUrl={previewImage}
                        media={media}
                        brandColor={brandColor}
                      />
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Blog tab — full article with images inline + SEO assets */}
      {activeTab === "blog" && (
        <div className="space-y-6">
          {blogPieces.map((piece) => {
            const seoAssets = piece.assets.filter(
              (a) => a.asset_type === "seo_title" || a.asset_type === "seo_meta_description" || a.asset_type === "url_slug" || a.asset_type === "excerpt"
            );
            // A blog reads as the website will show it (BlogArticleView); a PDF guide keeps its cover.
            const isBlog = piece.content_type === "blog_article";
            const coverImage = isBlog ? undefined : piece.images.find((img) => img.filename?.includes("cover") || img.sort_order === 0);
            const inlineImages = isBlog ? [] : piece.images.filter((img) => img !== coverImage);
            const websitePreview = isBlog ? websitePreviews[piece.id] : undefined;

            return (
              <div key={piece.id} className="rounded-lg border border-gray-200 bg-white">
                {/* Blog header with cover image */}
                {coverImage && (
                  <img
                    src={coverImage.public_url}
                    alt={piece.title}
                    className="w-full rounded-t-lg object-cover"
                    style={{ maxHeight: "300px" }}
                  />
                )}

                <div className="border-b border-gray-100 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold text-gray-900">{piece.title}</h2>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-500">
                        {piece.post_type && (
                          <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-600">
                            {getPostTypeLabel(piece.post_type)}
                          </span>
                        )}
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600">
                          {piece.content_type === "pdf_guide" ? "PDF guide" : "Blog"}
                        </span>
                        {piece.word_count && (
                          <span>{piece.word_count.toLocaleString()} words</span>
                        )}
                        {piece.pillar && (
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium">
                            {piece.pillar}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {websitePreview && (
                        <a href={websitePreview} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-violet-700 hover:underline">Website preview</a>
                      )}
                      <a href={`/content/${piece.id}`} className="workspace-button">Open to approve</a>
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                          STATUS_STYLES[piece.approval_status] || STATUS_STYLES.pending
                        }`}
                      >
                        {STATUS_LABELS[piece.approval_status] || piece.approval_status}
                      </span>
                        <OpenQuestionsBadge count={openItemCount(piece.markdown_body)} />
                    </div>
                  </div>
                </div>

                {/* SEO assets bar */}
                {seoAssets.length > 0 && (
                  <div className="border-b border-gray-100 bg-blue-50 px-4 py-3">
                    <p className="mb-2 text-[10px] font-semibold uppercase text-blue-500">SEO Assets</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {seoAssets.map((asset) => (
                        <div key={asset.id} className="text-xs">
                          <span className="font-medium text-blue-600">
                            {asset.asset_type.replace(/_/g, " ")}:
                          </span>
                          <span className="ml-1 text-blue-900">{asset.text_content}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Blog body with inline images; a PDF guide shows the PDF itself */}
                <div className="p-6">
                  {(() => {
                    const pdf = piece.content_type === "pdf_guide" ? piece.assets.find((a) => a.asset_type === "pdf_file" && a.file_url) : null;
                    return pdf ? (
                      <div className="space-y-2">
                        <a href={pdf.file_url!} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-violet-700 hover:underline">Open or download the PDF</a>
                        <iframe src={`${pdf.file_url}#view=FitH`} title={piece.title || "PDF guide"} className="h-[75vh] w-full rounded border border-gray-200" />
                      </div>
                    ) : null;
                  })()}
                  {isBlog && <BlogArticleView markdown={piece.markdown_body} images={piece.images} />}
                  {!isBlog && piece.content_type !== "pdf_guide" && <MarkdownRenderer content={piece.markdown_body} />}

                  {/* Inline images grid */}
                  {inlineImages.length > 0 && (
                    <div className="mt-6 border-t border-gray-100 pt-4">
                      <p className="mb-3 text-xs font-semibold uppercase text-gray-500">Article Images</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {inlineImages.map((img) => (
                          <div key={img.id} className="space-y-1">
                            <img
                              src={img.public_url}
                              alt={img.filename}
                              className="rounded-lg border border-gray-200"
                            />
                            <p className="text-[10px] text-gray-500">{img.filename}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* First comment */}
                {piece.first_comment && (
                  <div className="border-t border-gray-100 bg-gray-50 px-4 py-3">
                    <p className="text-[10px] font-semibold uppercase text-gray-500">First Comment</p>
                    <p className="mt-1 text-sm text-gray-700 whitespace-pre-wrap">{piece.first_comment}</p>
                  </div>
                )}
              </div>
            );
          })}
          {blogPieces.length === 0 && (
            <div className="workspace-panel workspace-panel-dashed p-10 text-center">
              <p className="text-sm text-gray-600">No blog articles in this week.</p>
            </div>
          )}
        </div>
      )}

      {/* LinkedIn Article tab — with images + SEO assets */}
      {activeTab === "article" && (
        <div className="space-y-6">
          {articlePieces.map((piece) => {
            const seoAssets = piece.assets.filter(
              (a) => a.asset_type === "seo_title" || a.asset_type === "seo_meta_description" || a.asset_type === "excerpt"
            );
            const headerImage = piece.images.find((img) => img.sort_order === 0);
            const bodyImages = piece.images.filter((img) => img !== headerImage);

            return (
              <div key={piece.id} className="rounded-lg border border-gray-200 bg-white">
                {/* Header image */}
                {headerImage && (
                  <img
                    src={headerImage.public_url}
                    alt={piece.title}
                    className="w-full rounded-t-lg object-cover"
                    style={{ maxHeight: "250px" }}
                  />
                )}

                <div className="border-b border-gray-100 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-lg font-bold text-gray-900">{piece.title}</h2>
                      <div className="mt-1 flex items-center gap-2 text-sm text-gray-500">
                        {piece.post_type && (
                          <span className="rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-medium text-purple-600">
                            {getPostTypeLabel(piece.post_type)}
                          </span>
                        )}
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-600">
                          LinkedIn Article
                        </span>
                        {piece.word_count && (
                          <span>{piece.word_count.toLocaleString()} words</span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                        STATUS_STYLES[piece.approval_status] || STATUS_STYLES.pending
                      }`}
                    >
                      {STATUS_LABELS[piece.approval_status] || piece.approval_status}
                    </span>
                      <OpenQuestionsBadge count={openItemCount(piece.markdown_body)} />
                  </div>
                </div>

                {/* SEO assets */}
                {seoAssets.length > 0 && (
                  <div className="border-b border-gray-100 bg-blue-50 px-4 py-3">
                    <p className="mb-2 text-[10px] font-semibold uppercase text-blue-500">SEO Assets</p>
                    <div className="space-y-1">
                      {seoAssets.map((asset) => (
                        <div key={asset.id} className="text-xs">
                          <span className="font-medium text-blue-600">{asset.asset_type.replace(/_/g, " ")}:</span>
                          <span className="ml-1 text-blue-900">{asset.text_content}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Article body */}
                <div className="p-6">
                  <MarkdownRenderer content={piece.markdown_body} />

                  {bodyImages.length > 0 && (
                    <div className="mt-6 border-t border-gray-100 pt-4">
                      <p className="mb-3 text-xs font-semibold uppercase text-gray-500">In-Article Images</p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {bodyImages.map((img) => (
                          <div key={img.id} className="space-y-1">
                            <img src={img.public_url} alt={img.filename} className="rounded-lg border border-gray-200" />
                            <p className="text-[10px] text-gray-500">{img.filename}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {piece.first_comment && (
                  <div className="border-t border-gray-100 bg-gray-50 px-4 py-3">
                    <p className="text-[10px] font-semibold uppercase text-gray-500">First Comment</p>
                    <p className="mt-1 text-sm text-gray-700 whitespace-pre-wrap">{piece.first_comment}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Assets tab */}
      {activeTab === "assets" && (
        <div className="space-y-6">
          {allPieces.map((piece) => {
            const imagePrompts = piece.assets.filter((a) => a.asset_type === "image_prompt");
            const seoAssets = piece.assets.filter(
              (a) => a.asset_type === "seo_title" || a.asset_type === "seo_meta_description" || a.asset_type === "url_slug"
            );
            const otherAssets = piece.assets.filter(
              (a) => a.asset_type !== "image_prompt" && a.asset_type !== "seo_title" && a.asset_type !== "seo_meta_description" && a.asset_type !== "url_slug"
            );

            if (piece.assets.length === 0 && piece.images.length === 0) return null;

            return (
              <div key={piece.id} className="rounded-lg border border-gray-200 bg-white">
                <div className="border-b border-gray-100 px-4 py-3">
                  <h3 className="text-sm font-semibold text-gray-900">{piece.title}</h3>
                  <span className="text-xs text-gray-500">
                    {piece.day_of_week || piece.content_type}
                  </span>
                </div>
                <div className="space-y-4 p-4">
                  {/* Image prompts */}
                  {imagePrompts.map((asset) => (
                    <div key={asset.id} className="rounded-md bg-amber-50 p-3">
                      <h4 className="text-xs font-semibold uppercase text-amber-600">Image Prompt</h4>
                      <p className="mt-1 text-sm text-amber-900 whitespace-pre-wrap">
                        {asset.text_content}
                      </p>
                    </div>
                  ))}

                  {/* Generated images */}
                  {piece.images.length > 0 && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {piece.images.map((img) => (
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
                  )}

                  {/* SEO assets */}
                  {seoAssets.length > 0 && (
                    <div className="rounded-md bg-blue-50 p-3">
                      <h4 className="mb-2 text-xs font-semibold uppercase text-blue-600">SEO</h4>
                      {seoAssets.map((asset) => (
                        <div key={asset.id} className="mt-1">
                          <span className="text-xs font-medium text-blue-500">
                            {asset.asset_type.replace(/_/g, " ")}:
                          </span>
                          <span className="ml-2 text-sm text-blue-900">
                            {asset.text_content}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Other assets */}
                  {otherAssets.map((asset) => (
                    <div key={asset.id} className="rounded-md bg-gray-50 p-3">
                      <h4 className="text-xs font-semibold uppercase text-gray-500">
                        {asset.asset_type.replace(/_/g, " ")}
                      </h4>
                      <p className="mt-1 text-sm text-gray-700 whitespace-pre-wrap">
                        {asset.text_content}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {allPieces.every((p) => p.assets.length === 0 && p.images.length === 0) && (
            <div className="workspace-panel workspace-panel-dashed p-10 text-center">
              <p className="text-sm text-gray-600">No assets generated yet.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
