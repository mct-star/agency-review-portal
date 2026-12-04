import { isHealthcareIndustry } from "@/lib/utils/industry";
import { attachRules } from "@/lib/content-rules/input";
import { NextResponse } from "next/server";
import { requireCompanyUser, createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getContentProvider, getImageProvider, resolveProvider } from "@/lib/providers";
import { enhanceImagePrompt } from "@/lib/providers/image-generation/prompt-enhancer";
import { routeImageStyle, getEffectiveProvider } from "@/lib/providers/image-routing";
import { buildVoicePrompt } from "@/lib/voice-to-prompt";
import { loadGenerationVoiceProfile } from "@/lib/generation/voice-profile";
import {
  buildPreGenerationContext,
  runPostGenerationGates,
  buildGateFixInstructions,
  hasCriticalFailures,
  type GateResult,
} from "@/lib/generation/content-intelligence";
import { generateQuoteCard, QUOTE_CARD_COLORS } from "@/lib/image/quote-card";
import { generateCarousel, type CarouselSlide } from "@/lib/image/carousel";
import { getScenePrompt } from "@/lib/image/scene-quote";
import { finishSceneQuoteImage, generateSceneBackground, sceneHook, type ScenePlacement } from "@/lib/image/scene-quote-image";
import { getEffectivePlan } from "@/lib/utils/get-effective-plan";
import { checkPostLimit, isVisualStyleAllowed, isFaceMatchAllowed } from "@/lib/utils/plan-limits";
import type { PlanTier } from "@/types/database";
import { getPostType, packOf } from "@/lib/constants/post-types";
import { refuseHospitality } from "@/lib/hospitality/pack-guard";
import { contentPrincipal } from "@/lib/ops-content/principal";
import { createStageTimer } from "@/lib/generation/stage-timer";
import { restoreExactSignoff } from "@/lib/generation/signoff-repair";
import type { QuickStage } from "@/lib/generation/quick-stream";
import { resolveTextConfig } from "@/lib/providers/text-runtime";

/**
 * POST /api/generate/quick
 *
 * Quick Generate , creates a single post (text + image) in one call.
 * No week/calendar required. Used by the dashboard Quick Generate widget.
 *
 * Body: {
 *   companyId: string,
 *   topic: string,           // Free-text topic
 *   postTypeSlug: string,    // e.g. "insight", "if_i_was", "founder_friday"
 *   platform: string,        // "linkedin" | "x" | "instagram"
 * }
 *
 * Returns: {
 *   postText: string,
 *   firstComment: string | null,
 *   imageUrl: string | null,
 *   imagePrompt: string | null,
 * }
 */

// Post type to archetype + image style mapping (from the atoms)
// Pixar archetypes use a dynamic character description from the company's
// spokesperson_appearance field, so the Pixar character resembles the real person.
const DEFAULT_APPEARANCE = "professional in smart business attire";

interface PostTypeConfig {
  archetype: string;
  imageStyle: string | ((appearance: string) => string);
  dimensions: { width: number; height: number };
  wordCountMin?: number;
  wordCountMax?: number;
  /** Post-type-specific content instructions. Overrides the generic social_post format. */
  contentInstructions?: string;
}

const DEFAULT_DIMENSIONS = { width: 1080, height: 1080 };

/**
 * Builds the per-request post type config from the post-type registry
 * (src/lib/constants/post-types.ts), so there is one place to add or edit
 * a post type instead of a duplicate map per route.
 */
function getTypeConfig(postTypeSlug: string): PostTypeConfig {
  const postType = getPostType(postTypeSlug) || getPostType("insight");
  if (!postType) {
    throw new Error(`Unknown post type: ${postTypeSlug}`);
  }
  return {
    archetype: postType.archetype,
    imageStyle: postType.generation.imageStyle || "SKIP",
    dimensions: postType.generation.dimensions || DEFAULT_DIMENSIONS,
    wordCountMin: postType.generation.minWords,
    wordCountMax: postType.generation.maxWords,
    contentInstructions: postType.generation.contentInstructions,
  };
}

// Image style slug to prompt template map. Used when a company overrides
// the default archetype for a post type via image-mapping setup.
// Functions receive (appearance: string) for styles that depict a person.
const STYLE_PROMPTS: Record<string, string | ((appearance: string) => string)> = {
  pixar_3d: (appearance) =>
    `Pixar/Disney-adjacent 3D rendered scene. Sophisticated lighting, slightly exaggerated proportions. Main character: ${appearance}. The Pixar character should clearly resemble this person. Detailed environment with depth.`,
  editorial_photography: "Photorealistic editorial photograph in a professional business or healthcare setting. Documentary quality, authentic lighting. Clean composition, no people. Shot on 35mm, shallow depth of field.",
  lifestyle_photography: "Warm lifestyle photography with soft natural lighting. Product-in-context, authentic moment. Shallow depth of field, muted tones, editorial quality.",
  quote_card: "PROGRAMMATIC", // Handled by quote card generator, not AI
  carousel_framework: "Clean white background with purple (#A27BF9) accents. Typography-led framework slide. Oversized accent number + heading + body text. Generous whitespace. Line-art icon. Professional, airy layout.",
  infographic: "Clean infographic with structured data visualisation. Modern flat design, clear hierarchy. Brand accent colours. White background, minimal decoration. Statistics and data points clearly presented.",
  editorial_photo: "Candid editorial photography. Natural light, warm golden tones. Lifestyle scene , walking outdoors, coffee shop, workspace, nature, city streets. Authentic and unposed, real-life moment. Shot on 35mm film aesthetic. Shallow depth of field. Warm, human, relatable. No text on image. No people's faces unless specifically described.",
  real_photo: "SKIP", // User-uploaded photos, no generation
  flat_illustration: "Modern flat vector illustration with clean lines and bold shapes. Minimal detail, geometric forms. Professional and approachable. Limited colour palette with one accent colour. Concept-level abstraction.",
};


/**
 * With `stream: true` in the body the response is NDJSON: one
 * {"type":"stage","stage":...} line as each stage starts, then one
 * {"type":"done","status":...,"body":...} line carrying exactly what the
 * plain JSON response would have. Without it the response is unchanged.
 */
export async function POST(request: Request) {
  const body = await request.json();
  if (body?.stream !== true) return handle(body, () => {});
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // A closed tab cancels the stream; generation still finishes, it just has no one to tell.
      const send = (line: unknown) => {
        try { controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`)); } catch { /* client gone */ }
      };
      try {
        const res = await handle(body, (stage) => send({ type: "stage", stage }));
        send({ type: "done", status: res.status, body: await res.json() });
      } catch (err) {
        console.error("[quick] Streamed generation failed:", err);
        send({ type: "done", status: 500, body: { error: "Generation failed" } });
      }
      try { controller.close(); } catch { /* already cancelled */ }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform" },
  });
}

// The body is the parsed request JSON, read field by field below as it always was.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function handle(body: Record<string, any>, emit: (stage: QuickStage) => void): Promise<Response> {
  const timer = createStageTimer();
  const { companyId, spokespersonId, topic, postTypeSlug, platform } = body;
  const nativeContext=contentPrincipal()?`\nActual supplied media inventory: ${JSON.stringify(body.sourceContext || [])}. Never infer events or visual details from filenames. Selected canonical CTA: ${body.ctaUrl || "none"}. Use only this CTA when supplied; if none, do not invent a CTA URL. No fictional personal stories.`:"";

  if (!companyId || !topic || !postTypeSlug) {
    return NextResponse.json(
      { error: "companyId, topic, and postTypeSlug are required" },
      { status: 400 }
    );
  }

  const requestedType = getPostType(postTypeSlug);
  if (requestedType && packOf(requestedType) === "hospitality") {
    return NextResponse.json(
      { error: `${requestedType.label} is part of the hospitality pack and is written from the hospitality Quick Post.` },
      { status: 400 }
    );
  }
  if (requestedType?.medium === "video" && requestedType.production === "mac") {
    return NextResponse.json(
      {
        error: `${requestedType.label} is produced on the Mac, not Quick Post. Add it to the Week Board and it will pick it up.`,
      },
      { status: 400 }
    );
  }

  // Allow admin OR the company's own users to generate
  const user = await requireCompanyUser(companyId);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  {
    const refused = await refuseHospitality(user, companyId);
    if (refused) return refused;
  }
  emit("context");

  const supabase = await createAdminSupabaseClient();
  const typeConfig = getTypeConfig(postTypeSlug);

  try {
    // ── 1. Fetch company context + spokesperson ─────────────────
    const { data: company, error: companyError } = await supabase
      .from("companies")
      .select("*")
      .eq("id", companyId)
      .single();

    // ── Plan enforcement ──────────────────────────────────────
    if (!company) {
      console.error(`[quick] Company not found for id=${companyId}`, companyError);
      return NextResponse.json({ error: `Company not found (id: ${companyId})` }, { status: 404 });
    }

    const effectivePlan = getEffectivePlan(company as { plan: PlanTier; trial_plan?: PlanTier | null; trial_expires_at?: string | null });
    const postCheck = await checkPostLimit(supabase, companyId, effectivePlan);
    if (!postCheck.allowed) {
      return NextResponse.json(
        {
          error: `Monthly post limit reached (${postCheck.used}/${postCheck.limit}). Upgrade to Pro for unlimited content generation.`,
          limitReached: true,
          used: postCheck.used,
          limit: postCheck.limit,
        },
        { status: 429 }
      );
    }

    // Resolve effective image style for this post type.
    // Priority: per-post-type mapping > preferred styles > hardcoded default
    const imageMapping = (company?.post_type_image_mapping as Record<string, { imageStyle: string; color?: string; characterDescription?: string }>) || {};
    const postTypeOverride = imageMapping[postTypeSlug];
    const preferredStyles = (company?.preferred_image_styles as string[]) || [];

    // Blog teasers use CTA URLs instead of sign-offs, and have no first comment.
    // Other post types use the standard signoff + first comment flow.
    const isBlogTeaser = postTypeSlug === "blog_teaser";

    // The context lookups do not depend on each other, so they run together
    // (they were one after another: about 2.5 s before the writer started).
    const [blueprintRes, personRes, voiceProfile, signoffsRes, ctaUrlsRes, contentProviderPick] = await Promise.all([
      supabase
        .from("company_blueprints")
        .select("id, version, blueprint_content, derived_source_context")
        .eq("company_id", companyId)
        .eq("is_active", true)
        .single(),
      spokespersonId
        ? supabase
            .from("company_spokespersons")
            .select("name, tagline, profile_picture_url, appearance_description")
            .eq("id", spokespersonId)
            .eq("company_id", companyId)
            .single()
        : Promise.resolve({ data: null }),
      loadGenerationVoiceProfile(supabase, companyId, spokespersonId),
      isBlogTeaser
        ? Promise.resolve({ data: null })
        : supabase
            .from("company_signoffs")
            .select("*")
            .eq("company_id", companyId)
            .eq("is_active", true)
            .order("sort_order"),
      isBlogTeaser
        ? supabase
            .from("company_cta_urls")
            .select("label, url")
            .eq("company_id", companyId)
            .eq("is_active", true)
            .order("sort_order")
        : Promise.resolve({ data: null }),
      getContentProvider(companyId),
    ]);
    const blueprint = blueprintRes.data;

    // If a specific spokesperson was selected, use their details instead of company defaults
    let activeSpokesPerson: { name: string; tagline: string | null; appearance: string | null } | null = null;
    const person = personRes.data as { name: string; tagline: string | null; appearance_description: string | null } | null;
    if (person) {
      activeSpokesPerson = {
        name: person.name,
        tagline: person.tagline,
        appearance: person.appearance_description || null,
      };
    }

    const voicePromptText = buildVoicePrompt(voiceProfile);

    // The matching signoff for this post type (none for blog teasers)
    type Signoff = { signoff_text?: string; first_comment_template?: string };
    let selectedSignoff: Signoff | null = null;
    if (!isBlogTeaser) {
      const signoffs = signoffsRes.data as Record<string, unknown>[] | null;
      const matchedSignoff = signoffs?.find(
        (s: Record<string, unknown>) =>
          Array.isArray(s.applies_to_post_types) &&
          (s.applies_to_post_types as string[]).length > 0 &&
          (s.applies_to_post_types as string[]).includes(postTypeSlug)
      );
      const defaultSignoff = signoffs?.find(
        (s: Record<string, unknown>) => !Array.isArray(s.applies_to_post_types) || (s.applies_to_post_types as string[]).length === 0
      );
      selectedSignoff = (matchedSignoff || defaultSignoff || signoffs?.[0] || null) as Signoff | null;
    }

    // For blog teasers, the CTA URLs to include in the post
    let ctaUrlContext = "";
    const ctaUrls = ctaUrlsRes.data as { label: string; url: string }[] | null;
    if (isBlogTeaser && ctaUrls && ctaUrls.length > 0) {
      ctaUrlContext = `\n\nCTA URLs AVAILABLE (include the most relevant one in the post body as a call-to-action):\n${ctaUrls.map((u) => `- ${u.label}: ${u.url}`).join("\n")}`;
    }

    // ── 2. Generate content ───────────────────────────────────────
    const { provider: contentProvider } = contentProviderPick;

    // Build Content Intelligence pre-generation context
    const preGenContext = buildPreGenerationContext({
      postTypeSlug,
      weekNumber: 0,
      isHealthcareCompany: isHealthcareIndustry((company as Record<string, unknown>)?.industry as string),
    });

    const blogTeaserContext = isBlogTeaser
      ? `This is a Blog Teaser post. RULES:
- Do NOT include a sign-off ("Enjoy this? Repost..." etc). Blog teasers end with a CTA link, not a sign-off.
- Do NOT generate a first comment. Set firstComment to null.
- Include one relevant CTA URL in the post body (not in a first comment).
- The post should make the reader want to click through to learn more.
- Keep it short and punchy: 60-120 words.${ctaUrlContext}`
      : "";

    const generateInput = {
      blueprintContent: blueprint?.blueprint_content || "",
      blueprintId: blueprint?.id,
      blueprintVersion: blueprint?.version,
      sourceContext: blueprint?.derived_source_context || undefined,
      authorId: spokespersonId || undefined,
      channel: platform || "linkedin",
      topicTitle: topic,
      topicDescription: null,
      pillar: null,
      audienceTheme: null,
      contentType: "social_post" as const,
      weekNumber: 0,
      spokespersonName: activeSpokesPerson?.name || company?.spokesperson_name || null,
      postTypeSlug,
      postTypeLabel: getPostType(postTypeSlug)?.label || postTypeSlug,
      imageArchetype: typeConfig.archetype,
      wordCountMin: typeConfig.wordCountMin,
      wordCountMax: typeConfig.wordCountMax,
      signoffText: isBlogTeaser ? undefined : (selectedSignoff?.signoff_text || undefined),
      firstCommentTemplate: isBlogTeaser ? undefined : (selectedSignoff?.first_comment_template || undefined),
      // Inject full voice profile (structured or legacy)
      voicePrompt: voicePromptText || undefined,
      voiceDescription: !voicePromptText ? (voiceProfile?.voice_description || undefined) : undefined,
      bannedVocabulary: !voicePromptText ? (voiceProfile?.banned_vocabulary || undefined) : undefined,
      signatureDevices: !voicePromptText ? (voiceProfile?.signature_devices || undefined) : undefined,
      additionalContext: `Platform: ${platform || "linkedin"}. This is a standalone quick-generated post, not part of a weekly ecosystem.${nativeContext}${blogTeaserContext ? `\n\n${blogTeaserContext}` : ""}`,
      // Company context for industry-aware content
      companyIndustry: (company as Record<string, unknown>)?.industry as string || undefined,
      companyDescription: (company as Record<string, unknown>)?.description as string || undefined,
      // Content Intelligence pre-generation context
      preGenerationContext: preGenContext,
    };

    // ── Image style (resolved before writing, so AI images can start in parallel) ────────────────────────────────────────
    let imageUrl: string | null = null;
    let imagePrompt: string | null = null;
    let carouselImageUrls: string[] | null = null;
    let imageError: string | null = null;
    // Scene Provocation only: board (first scene), board_retry (regenerated scene) or caption.
    let imageTextPlacement: ScenePlacement | null = null;

    // Resolve the effective image style for this post type.
    // Per-post-type mapping takes priority, then we check if the default
    // archetype should be overridden by a preferred style.
    let effectiveStyle = typeConfig.archetype; // e.g. "quote_card", "pixar_healthcare"
    let effectiveColor = postTypeOverride?.color;
    let effectiveCharacterDesc = postTypeOverride?.characterDescription;

    if (postTypeOverride?.imageStyle) {
      effectiveStyle = postTypeOverride.imageStyle;
    }

    // Normalize: map archetype names to style slugs for consistent lookup
    const archetypeToStyle: Record<string, string> = {
      quote_card: "quote_card",
      quote_card_green: "quote_card",
      quote_card_purple: "quote_card",
      quote_card_blue: "quote_card",
      quote_card_amber: "quote_card",
      quote_card_teal: "quote_card",
      pixar_healthcare: "pixar_3d",
      pixar_fantasy: "pixar_3d",
      carousel: "carousel_framework",
      editorial_photo: "editorial_photo",
      scene_quote: "scene_quote",
      text_only: "skip",
      meme_card: "skip",
    };
    // Native Ops uses private, explicitly selected real media. This scoped
    // call generates copy only; it must never publish generated draft images.
    const styleSlug = contentPrincipal() ? "real_photo" : (archetypeToStyle[effectiveStyle] || effectiveStyle);

    const isQuoteCard = styleSlug === "quote_card";
    const isCarousel = styleSlug === "carousel_framework";
    const isSceneQuote = styleSlug === "scene_quote";
    const isSkip = styleSlug === "real_photo" || styleSlug === "skip";

    // Check if the visual style is allowed on this plan
    // If not, fall back to quote card (always free, always available).
    // Text-only and meme post types are a deliberate no-image state, not a
    // plan restriction, so they are exempt from the fallback.
    if (!isSkip && !isVisualStyleAllowed(effectivePlan, styleSlug)) {
      console.log(`[quick] Style "${styleSlug}" not allowed on ${effectivePlan} plan , falling back to quote_card`);
      // Override to quote card
      effectiveStyle = "quote_card";
    }

    // Scene backgrounds and AI images depend only on the topic and the style,
    // not on the post text, so they start now and run while the writer works.
    // (Before 4 Dec 2026 they started only after writing and review.)
    const settle = <T,>(p: Promise<T>) => p.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
    const scenePrompt = isSceneQuote
      ? getScenePrompt((company as Record<string, unknown>)?.industry as string || (company as Record<string, unknown>)?.description as string || undefined, topic)
      : null;
    const sceneBackground = scenePrompt ? settle(generateSceneBackground(companyId, scenePrompt)) : null;
    const aiImageJob = !isQuoteCard && !isCarousel && !isSceneQuote && !isSkip ? settle((async () => {
      let imageUrl: string | null = null;
      let imagePrompt: string | null = null;
        // Route to optimal provider based on image style
        // Check for company-specific provider override first
        const companyRouting = (company as Record<string, unknown>)?.provider_routing as Record<string, string> | null;
        const providerOverride = companyRouting?.[styleSlug];

        const hasRefPhotos = !!(spokespersonId && styleSlug === "pixar_3d");
        const route = routeImageStyle(styleSlug, hasRefPhotos);

        // Use company override if set and not "auto", otherwise use smart routing
        const effectiveProviderKey = (providerOverride && providerOverride !== "auto")
          ? providerOverride as "gemini_imagen" | "fal_flux" | "openai_gpt_image"
          : getEffectiveProvider(route.provider);
        console.log(`[quick] Image routing: ${route.reason}${providerOverride ? ` (override: ${providerOverride})` : ""} to using ${effectiveProviderKey}`);

        // Get the routed provider (may differ from company default)
        let imgProvider;
        if (effectiveProviderKey === "gemini_imagen") {
          // Use Gemini directly if available
          const { createGeminiImageProvider } = await import("@/lib/providers/image-generation/gemini");
          imgProvider = createGeminiImageProvider(
            { api_key: process.env.GOOGLE_GEMINI_API_KEY || "" },
            {}
          );
        } else {
          // Fall back to company's configured provider (likely fal.ai)
          const result = await getImageProvider(companyId);
          imgProvider = result.provider;
        }

        const appearance = effectiveCharacterDesc
          || activeSpokesPerson?.appearance
          || company?.spokesperson_appearance
          || DEFAULT_APPEARANCE;

        // Use style override prompt if available, otherwise fall back to post type config
        const stylePromptTemplate = STYLE_PROMPTS[styleSlug];
        let resolvedStyle: string;

        if (stylePromptTemplate && stylePromptTemplate !== "PROGRAMMATIC" && stylePromptTemplate !== "SKIP") {
          resolvedStyle = typeof stylePromptTemplate === "function"
            ? stylePromptTemplate(appearance)
            : stylePromptTemplate;
        } else {
          // Fall back to the hardcoded post type config
          resolvedStyle = typeof typeConfig.imageStyle === "function"
            ? typeConfig.imageStyle(appearance)
            : typeConfig.imageStyle;
        }

        const rawPrompt = `${resolvedStyle} Scene illustrating: ${topic.slice(0, 120)}`;

        imagePrompt = rawPrompt;

        // Enhance with Claude if available
        const contentProviderData = await resolveProvider(companyId, "content_generation");
        const claudeApiKey = contentProviderData?.credentials?.api_key as string | undefined;
        const enhancedPrompt = claudeApiKey
          ? await enhanceImagePrompt(rawPrompt, styleSlug, claudeApiKey, undefined, companyId)
          : rawPrompt;

        // Resolve dimensions: square for most styles, 4:3 for 3D/Pixar
        const is3DStyle = styleSlug === "pixar_3d";
        const aspectRatio = is3DStyle ? "4:3" : "1:1";

        // For person-depicting styles (Pixar/3D), fetch reference photos
        // to enable face-consistent generation via PuLID
        let referenceImageUrls: string[] | undefined;
        if (is3DStyle) {
          const personId = spokespersonId || null;
          if (personId) {
            // List reference photos from Supabase Storage
            const { data: refFiles } = await supabase.storage
              .from("content-assets")
              .list(`reference-photos/${companyId}/${personId}`, { limit: 3 });
            if (refFiles && refFiles.length > 0 && isFaceMatchAllowed(effectivePlan)) {
              referenceImageUrls = refFiles.map((f) => {
                const { data: urlData } = supabase.storage
                  .from("content-assets")
                  .getPublicUrl(`reference-photos/${companyId}/${personId}/${f.name}`);
                return urlData.publicUrl;
              });
            } else if (refFiles && refFiles.length > 0) {
              console.log(`[quick] Face-match photos found but plan "${effectivePlan}" does not include PuLID , using generic Pixar`);
            }
          }
        }

        const imgResult = await imgProvider.generate({
          prompt: enhancedPrompt,
          style: styleSlug,
          aspectRatio,
          count: 1,
          referenceImageUrls,
        });

        if (imgResult.images.length > 0) {
          // Upload to permanent storage
          const imgUrl = imgResult.images[0].url;
          const filename = `quick-${Date.now()}.png`;
          const storagePath = `images/${companyId}/quick/${filename}`;

          let buffer: Buffer;
          if (imgUrl.startsWith("data:")) {
            // Gemini returns base64 data URIs , decode directly
            const base64Data = imgUrl.split(",")[1];
            buffer = Buffer.from(base64Data, "base64");
          } else {
            // fal.ai / OpenAI return HTTP URLs , fetch the image
            const imgRes = await fetch(imgUrl, { signal: AbortSignal.timeout(30_000) });
            if (!imgRes.ok) throw new Error(`Image fetch failed: ${imgRes.status}`);
            buffer = Buffer.from(await imgRes.arrayBuffer());
          }

          await supabase.storage.from("content-assets").upload(storagePath, buffer, {
            contentType: "image/png",
            upsert: true,
          });
          const { data: urlData } = supabase.storage
            .from("content-assets")
            .getPublicUrl(storagePath);
          imageUrl = urlData.publicUrl;
        }
      return { imageUrl, imagePrompt };
    })()) : null;

    timer.lap("context");
    emit("writing");
    let contentResult = await contentProvider.generate(generateInput);
    const exactSignoff = isBlogTeaser ? undefined : selectedSignoff?.signoff_text;
    contentResult = { ...contentResult, markdownBody: restoreExactSignoff(contentResult.markdownBody || "", exactSignoff) };
    timer.lap("write", contentResult.writer ? `${contentResult.writer.provider}/${contentResult.writer.model}` : undefined);

    // ── Run post-generation quality gates ──────────────────────
    let qualityGates: GateResult[] = [];
    let retryCount = 0;
    // One targeted fix at most: each one is a full rewrite by the writing model.
    const MAX_RETRIES = 1;

    emit("checking");
    try {
      qualityGates = await runPostGenerationGates({
        rules: contentResult.rules,
        postTypeSlug,
        content: contentResult.markdownBody || "",
        hookLine: (contentResult.markdownBody || "").trim().split("\n")[0] || "",
        companyId,
        weekNumber: 0,
        isHealthcareCompany: isHealthcareIndustry((company as Record<string, unknown>)?.industry as string),
        contentType: "social_post",
        signoffText: isBlogTeaser ? undefined : (selectedSignoff?.signoff_text || undefined),
        firstComment: contentResult.firstComment,
        title: contentResult.title || "",
      });
      timer.lap("review");

      // Retry loop for critical gate failures
      while (hasCriticalFailures(qualityGates) && retryCount < MAX_RETRIES) {
        retryCount++;
        const fixInstructions = buildGateFixInstructions(qualityGates);

        // The fix uses the company's own writer and its approved fallback, as the
        // first draft did. It used to build a Claude client from whatever key the
        // company had, so an OpenAI company's fix never completed, and each
        // attempt waited out the full 60 s deadline before the draft was kept.
        emit("fixing");
        const textConfig = await resolveTextConfig(companyId).catch(() => null);
        if (textConfig) {
          const { createClaudeFixProvider } = await import(
            "@/lib/providers/content-generation/anthropic"
          );
          const fixProvider = createClaudeFixProvider(
            { api_key: textConfig.apiKey },
            { ...textConfig.settings, provider: textConfig.provider },
            textConfig,
            30_000
          );
          const rules = contentResult.rules;
          const fixed = await fixProvider.fix(contentResult, fixInstructions).catch((fixErr) => {
            console.warn("[quick] Fix attempt failed, keeping the first draft:", fixErr);
            return null;
          });
          if (!fixed) break;
          contentResult = { ...fixed, markdownBody: restoreExactSignoff(fixed.markdownBody || "", exactSignoff) };
          if (rules) contentResult = attachRules(contentResult, rules);
          timer.lap(`fix_${retryCount}`);

          // Re-run gates on fixed content
          qualityGates = await runPostGenerationGates({
        rules: contentResult.rules,
            postTypeSlug,
            content: contentResult.markdownBody || "",
            hookLine: (contentResult.markdownBody || "").trim().split("\n")[0] || "",
            companyId,
            weekNumber: 0,
            isHealthcareCompany: isHealthcareIndustry((company as Record<string, unknown>)?.industry as string),
            contentType: "social_post",
            signoffText: isBlogTeaser ? undefined : (selectedSignoff?.signoff_text || undefined),
            firstComment: contentResult.firstComment,
            title: contentResult.title || "",
          });
          timer.lap(`review_${retryCount}`);
        } else {
          break;
        }
      }
    } catch (gateErr) {
      // Quality gates are additive , don't block content delivery
      console.warn("[quick] Quality gate evaluation error:", gateErr);
      timer.lap("review_error");
    }

    // Separate warnings (high gates that failed but content is still returned)
    const warnings = qualityGates
      .filter((g) => !g.passed && (g.severity === "high" || g.severity === "critical"))
      .map((g) => ({ gate: g.gate, severity: g.severity, explanation: g.explanation }));

    emit("image");
    if (isQuoteCard) {
      try {
        // Extract the hook text (first line of content) for the card
        const hookText = contentResult.markdownBody?.trim().split("\n")[0] || topic;
        // Strip markdown formatting (bold, italic, etc.)
        let cleanHookText = hookText
          .replace(/\*\*/g, "")
          .replace(/\*/g, "")
          .replace(/^#+\s*/, "")
          .replace(/^[""]|[""]$/g, "")
          .trim();

        // ENFORCE max 12 words for quote cards , truncate if longer
        const words = cleanHookText.split(/\s+/);
        if (words.length > 12) {
          // Try to find a natural break point (period, comma, dash) within 12 words
          const truncated = words.slice(0, 12).join(" ");
          const lastPunc = Math.max(
            truncated.lastIndexOf("."),
            truncated.lastIndexOf(","),
            truncated.lastIndexOf("?"),
            truncated.lastIndexOf("!")
          );
          if (lastPunc > truncated.length * 0.5) {
            cleanHookText = truncated.slice(0, lastPunc + 1);
          } else {
            cleanHookText = truncated;
          }
        }

        // Resolve colour: per-post-type override > default for post type
        // Colour priority: per-post-type mapping > company brand colour > fallback palette
        // Colour priority: per-post-type mapping > brand palette (rotating) > single brand colour > defaults
        const brandPalette = (company as Record<string, unknown>)?.brand_palette as string[] | null;
        let paletteColor: string | undefined;
        if (brandPalette && brandPalette.length > 0) {
          // Rotate through palette based on post type index
          const postTypeIndex = Object.keys(QUOTE_CARD_COLORS).indexOf(postTypeSlug);
          paletteColor = brandPalette[Math.abs(postTypeIndex) % brandPalette.length];
        }
        const cardColor = effectiveColor || paletteColor || company?.brand_color || QUOTE_CARD_COLORS[postTypeSlug] || "#7C3AED";

        // Fetch spokesperson details for profile pic
        let profilePicUrl: string | null = null;
        let profileName: string | null = null;

        if (spokespersonId) {
          const { data: person } = await supabase
            .from("company_spokespersons")
            .select("name, photo_url, profile_picture_url")
            .eq("id", spokespersonId)
            .eq("company_id", companyId)
            .single();
          if (person) {
            profilePicUrl = person.photo_url || person.profile_picture_url || null;
            profileName = person.name;
          }
        }
        if (!profileName) {
          // Fall back to primary spokesperson or company default
          const { data: primaryPerson } = await supabase
            .from("company_spokespersons")
            .select("name, photo_url, profile_picture_url")
            .eq("company_id", companyId)
            .eq("is_primary", true)
            .limit(1)
            .single();
          if (primaryPerson) {
            profilePicUrl = profilePicUrl || primaryPerson.photo_url || primaryPerson.profile_picture_url || null;
            profileName = profileName || primaryPerson.name;
          }
        }
        if (!profilePicUrl) {
          // Try company-level profile picture
          const { data: companyDetails } = await supabase
            .from("companies")
            .select("profile_picture_url")
            .eq("id", companyId)
            .single();
          profilePicUrl = companyDetails?.profile_picture_url || null;
        }
        profileName = profileName || activeSpokesPerson?.name || company?.spokesperson_name || null;

        // Fetch company logo for bottom-right
        const { data: companyBrand } = await supabase
          .from("companies")
          .select("overlay_logo_url, logo_url, name")
          .eq("id", companyId)
          .single();

        const quoteResult = await generateQuoteCard({
          text: cleanHookText,
          color: cardColor,
          postType: postTypeSlug,
          profilePicUrl,
          profileName,
          logoUrl: companyBrand?.overlay_logo_url || companyBrand?.logo_url || null,
          companyName: companyBrand?.name || null,
          width: typeConfig.dimensions.width,
          height: typeConfig.dimensions.height,
        });

        // Upload to Supabase Storage
        const filename = `quote-card-${Date.now()}.png`;
        const storagePath = `images/${companyId}/quick/${filename}`;

        await supabase.storage.from("content-assets").upload(storagePath, quoteResult.buffer, {
          contentType: "image/png",
          upsert: true,
        });

        const { data: urlData } = supabase.storage
          .from("content-assets")
          .getPublicUrl(storagePath);
        imageUrl = urlData.publicUrl;
        imagePrompt = `[Programmatic quote card] "${cleanHookText}" on ${cardColor} background`;
      } catch (quoteErr) {
        console.warn("[quick] Programmatic quote card generation failed:", quoteErr);
        // Fall through , imageUrl stays null, content is still usable
      }
    } else if (isCarousel) {
      // Carousel: parse generated content into slides and render programmatically
      try {
        const body = contentResult.markdownBody || "";
        // Parse numbered points from the content (e.g. "1. Title\nBody text")
        const pointPattern = /(?:^|\n)(?:\d+[\.\)]\s*\*?\*?)(.+?)(?:\*?\*?\n)([\s\S]*?)(?=\n\d+[\.\)]\s|\n*$)/g;
        const contentSlides: { title: string; body?: string }[] = [];
        let match;
        while ((match = pointPattern.exec(body)) !== null) {
          const slideTitle = match[1].replace(/\*\*/g, "").trim();
          const slideBody = match[2].trim().replace(/\*\*/g, "").replace(/\n+/g, " ");
          if (slideTitle) {
            contentSlides.push({ title: slideTitle, body: slideBody || undefined });
          }
        }

        // Fallback: if no numbered points found, split by paragraphs
        if (contentSlides.length === 0) {
          const paragraphs = body.split(/\n\n+/).filter((p) => p.trim().length > 20);
          for (const p of paragraphs.slice(0, 5)) {
            const lines = p.trim().split("\n");
            contentSlides.push({
              title: lines[0].replace(/\*\*/g, "").replace(/^#+\s*/, "").trim(),
              body: lines.slice(1).join(" ").replace(/\*\*/g, "").trim() || undefined,
            });
          }
        }

        // Limit to 5 content slides
        const slides = contentSlides.slice(0, 5);
        if (slides.length > 0) {
          // Fetch branding
          const { data: companyBrand } = await supabase
            .from("companies")
            .select("overlay_logo_url, logo_url, name, brand_color")
            .eq("id", companyId)
            .single();

          // Fetch spokesperson for cover/CTA
          let carouselProfilePic: string | null = null;
          let carouselProfileName: string | null = null;
          if (spokespersonId) {
            const { data: person } = await supabase
              .from("company_spokespersons")
              .select("name, photo_url, profile_picture_url")
              .eq("id", spokespersonId)
              .eq("company_id", companyId)
              .single();
            if (person) {
              carouselProfilePic = person.photo_url || person.profile_picture_url || null;
              carouselProfileName = person.name;
            }
          }
          if (!carouselProfileName) {
            carouselProfileName = activeSpokesPerson?.name || company?.spokesperson_name || null;
          }

          const carouselSlides: CarouselSlide[] = [
            { type: "cover", title: contentResult.title || topic, body: `${slides.length} key insights` },
            ...slides.map((s, i) => ({
              type: "content" as const,
              slideNumber: i + 1,
              totalSlides: slides.length,
              title: s.title,
              body: s.body,
            })),
            { type: "cta", title: "Want to learn more?", body: carouselProfileName ? `Follow ${carouselProfileName} for more insights like this.` : undefined },
          ];

          const carouselResult = await generateCarousel({
            slides: carouselSlides,
            accentColor: effectiveColor || ((companyBrand as Record<string, unknown>)?.brand_palette as string[] | null)?.[0] || companyBrand?.brand_color || "#A27BF9",
            profilePicUrl: carouselProfilePic,
            profileName: carouselProfileName,
            logoUrl: companyBrand?.overlay_logo_url || companyBrand?.logo_url || null,
            companyName: companyBrand?.name || null,
          });

          // Upload all slides
          const timestamp = Date.now();
          carouselImageUrls = [];
          for (const slide of carouselResult.slides) {
            const filename = `carousel-${timestamp}-slide-${slide.slideIndex}.png`;
            const storagePath = `images/${companyId}/quick/${filename}`;
            await supabase.storage.from("content-assets").upload(storagePath, slide.buffer, {
              contentType: "image/png",
              upsert: true,
            });
            const { data: urlData } = supabase.storage
              .from("content-assets")
              .getPublicUrl(storagePath);
            carouselImageUrls.push(urlData.publicUrl);
          }
          // Use cover slide as the primary image
          imageUrl = carouselImageUrls[0] || null;
          imagePrompt = `[Programmatic carousel] ${slides.length} slides for "${topic}"`;
        }
      } catch (carouselErr) {
        console.warn("[quick] Carousel generation failed:", carouselErr);
      }
    } else if (isSceneQuote) {
      // Scene Quote: the background was started alongside the writer; the hook is composited now.
      imagePrompt = scenePrompt;
      const settled = await sceneBackground;
      try {
        if (!settled?.ok) throw settled?.error ?? new Error("No scene background");
        const scene = await finishSceneQuoteImage({
          supabase,
          companyId,
          hook: sceneHook(contentResult.markdownBody?.trim().split("\n")[0] || topic),
          background: settled.value,
          accentColor: effectiveColor || company?.brand_color || "#7C3AED",
        });
        imageUrl = scene.url;
        imageTextPlacement = scene.textPlacement;
      } catch (sceneErr) {
        console.warn("[quick] Scene quote generation failed:", sceneErr);
        imageError = "The image could not be made this time. Use Add image to try again.";
      }
    } else if (isSkip) {
      // real_photo style , user provides their own photos, no generation
      imageUrl = null;
      imagePrompt = null;
    } else {
      // AI image, started alongside the writer (see aiImageJob)
      const settled = await aiImageJob;
      if (settled?.ok) {
        imageUrl = settled.value.imageUrl;
        imagePrompt = settled.value.imagePrompt;
      } else {
        if (settled) console.warn("[quick] Image generation failed:", settled.error);
        imageError = "The image could not be made this time. Use Add image to try again.";
      }
    }

    timer.lap("image", `${styleSlug}:${imageUrl ? "made" : "none"}${imageTextPlacement ? `:${imageTextPlacement}` : ""}`);
    const timings = timer.summary();
    console.info(`[quick] timings ${JSON.stringify({ postTypeSlug, ...timings })}`);

    return NextResponse.json({
      postText: contentResult.markdownBody || "",
      rulesProvenance: contentResult.rules || null,
      firstComment: contentResult.firstComment || null,
      imageUrl,
      imagePending: isSkip && !imageUrl,
      imageError,
      imageTextPlacement,
      imagePrompt: imagePrompt || contentResult.imagePrompt || null,
      carouselImageUrls,
      qualityGates,
      warnings,
      // Admins only: which model family answered, so the API smoke test can
      // fail when Claude is down and Gemini quietly wrote the post.
      ...(user.role === "admin" ? { provider: contentResult.writer?.provider, model: contentResult.writer?.model, timings } : {}),
    });
  } catch (err) {
    console.error("[quick] Generation failed:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Generation failed" },
      { status: 500 }
    );
  }
}
