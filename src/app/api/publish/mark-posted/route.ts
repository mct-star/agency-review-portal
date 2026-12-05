import { NextResponse } from "next/server";
import { requireCompanyUser, createAdminSupabaseClient } from "@/lib/supabase/admin";
import { canManageChannels } from "@/lib/auth/permissions";
import { refuseHospitality } from "@/lib/hospitality/pack-guard";
import { pieceFeed } from "@/lib/content/feed";
import { resolveDefaultPage } from "@/lib/linkedin/default-page";
import { decrypt } from "@/lib/crypto";
import { getMemberVanityName } from "@/lib/linkedin/client";
import { resolveActivityPost } from "@/lib/linkedin/resolve-activity";
import { handleBelongsTo, parsePostLink, postedAtFromId } from "@/lib/linkedin/post-link";

/**
 * POST /api/publish/mark-posted  { pieceId, url }
 *
 * "Mark as posted" for a LinkedIn post Michael made by hand. He pastes the
 * post's link; this reads the post id, records a published publishing_jobs row
 * (source manual) against the connected account, and sets the piece's
 * publish_status to published. The daily figures job (src/lib/linkedin/figures.ts)
 * then finds the post through that row and reads its own figures.
 *
 * It never posts to LinkedIn: it only records a post that already exists. The one
 * read it makes is for an activity link, whose number is not the post's id: the
 * real share or ugcPost id is read from LinkedIn's public page by exact activity
 * match (resolve-activity.ts), kept as the page gives it, with the activity URN
 * in publish_payload.activity_urn. If the page cannot be read, nothing is stored. A /posts/ link names the profile or page that made it, and a
 * link from anyone other than the connected account is refused. A feed link
 * carries no author (an activity link's page shows it), so it is accepted when
 * exactly one account could own it, and the row says the author was not checked.
 *
 * Safe to repeat: the same post on the same piece records nothing new and only
 * makes sure the status is set. A piece already marked with a different post,
 * or a post already marked on another piece, is refused.
 */
const LINKEDIN = ["linkedin_personal", "linkedin_company"] as const;
const OWN_CONTROL = new Set(["linkedin_article", "blog_article"]);

type AccountRow = { id: string; platform: string; account_name: string | null; is_active: boolean | null; platform_metadata: Record<string, unknown> | null; access_token_encrypted?: string | null; token_expires_at?: string | null };
type JobRow = { id: string; content_piece_id: string | null; external_id: string | null; external_url: string | null; published_at: string | null; target_platform?: string };

/** Reads a personal profile's vanity name with its own token and stores it. Read only on LinkedIn; any failure leaves the profile unconfirmed. */
async function backfillVanity(supabase: Awaited<ReturnType<typeof createAdminSupabaseClient>>, account: AccountRow): Promise<void> {
  if (!account.access_token_encrypted) return;
  const expiry = Date.parse(account.token_expires_at || "");
  if (!Number.isFinite(expiry) || expiry <= Date.now()) return;
  let token: string;
  try { token = decrypt(account.access_token_encrypted); } catch { return; }
  const found = await getMemberVanityName(token);
  if (!found) return;
  const metadata = { ...(account.platform_metadata || {}), vanity_name: found };
  const { error } = await supabase.from("company_social_accounts").update({ platform_metadata: metadata }).eq("id", account.id);
  if (error) console.error("[mark-posted] could not store the vanity name:", error.message);
  account.platform_metadata = metadata;
}

const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({} as Record<string, unknown>));
  const pieceId = typeof body.pieceId === "string" ? body.pieceId : "";
  const url = typeof body.url === "string" ? body.url : "";
  if (!pieceId) return refuse("pieceId is required", 400);
  if (!url.trim()) return refuse("Paste the link to the LinkedIn post.", 400);

  const supabase = await createAdminSupabaseClient();
  const { data: piece } = await supabase
    .from("content_pieces")
    .select("id, company_id, content_type, post_type, title")
    .eq("id", pieceId)
    .maybeSingle();
  const user = piece ? await requireCompanyUser(piece.company_id) : null;
  if (!piece || !user) return refuse("Unauthorized", 401);
  if (!canManageChannels(user, piece.company_id)) return refuse("You need the publish right to mark a post as posted.", 403);
  const refused = await refuseHospitality(user, piece.company_id);
  if (refused) return refused;
  if (OWN_CONTROL.has(piece.content_type)) {
    return refuse(piece.content_type === "linkedin_article" ? "A LinkedIn newsletter article has its own Mark as published control." : "A blog article is not a LinkedIn post.", 422);
  }

  const link = parsePostLink(url);
  if (!link.ok) return refuse(link.error, 422);

  // An activity number is not a post id. The real share or ugcPost id is read from LinkedIn's public page, by exact activity match, and kept as the page gives it.
  let postUrn = link.urn;
  let handle = link.handle;
  if (link.kind === "activity") {
    const resolved = await resolveActivityPost(link.id);
    if (!resolved.ok) return refuse("The portal could not read the post id from LinkedIn just now, so nothing was recorded. Paste the link again later.", 503);
    postUrn = resolved.urn;
    handle = handle ?? resolved.authorHandle;
  }

  const platform = pieceFeed(piece.post_type) === "company_page" ? "linkedin_company" : "linkedin_personal";
  const { data: accountRows } = await supabase
    .from("company_social_accounts")
    .select("id, platform, account_name, is_active, platform_metadata, access_token_encrypted, token_expires_at")
    .eq("company_id", piece.company_id)
    .eq("platform", platform)
    .eq("is_active", true);
  const accounts = ((accountRows || []) as AccountRow[]).filter((a) => a.platform === platform && a.is_active !== false).map((a) => ({ ...a }));
  const label = platform === "linkedin_company" ? "company page" : "LinkedIn profile";
  if (!accounts.length) return refuse(`No ${label} is connected for this company. Connect it in Settings first.`, 422);

  const vanity = (a: AccountRow) => (typeof a.platform_metadata?.vanity_name === "string" ? (a.platform_metadata.vanity_name as string) : null);
  const belongs = (a: AccountRow) => handleBelongsTo(handle!, { accountName: a.account_name, vanityName: vanity(a) });
  let account: AccountRow | null = null;
  let authorChecked = !!handle;
  if (handle) {
    // A personal profile's vanity name is stored at connect; an older connection gets it here, read-only, with its own token.
    if (platform === "linkedin_personal") for (const a of accounts) if (!vanity(a)) await backfillVanity(supabase, a);
    const matching = accounts.filter(belongs);
    if (matching.length === 1) account = matching[0];
    else if (matching.length > 1) account = platform === "linkedin_company" ? resolveDefaultPage(matching) : null;
    else {
      // No match. A profile whose vanity name could not be confirmed cannot be told apart from the link, so the link is accepted unchecked rather than refused.
      const unconfirmed = platform === "linkedin_personal" ? accounts.filter((a) => !vanity(a)) : [];
      if (unconfirmed.length === 1) { account = unconfirmed[0]; authorChecked = false; }
      else if (unconfirmed.length === 0) {
        const names = accounts.map((a) => a.account_name || "the connected account").join(", ");
        return refuse(`That link is from another profile or page (${handle}). This piece belongs to ${names}. Use a link to a post from that ${label}.`, 422);
      }
    }
  } else if (accounts.length === 1) {
    account = accounts[0];
  } else if (platform === "linkedin_company") {
    account = resolveDefaultPage(accounts);
  }
  if (!account) return refuse(`More than one ${label} is connected, and this link does not say which made it. Ask for the right account to be chosen for this piece.`, 422);

  const [byUrn, byPiece] = await Promise.all([
    supabase.from("publishing_jobs").select("id, content_piece_id, external_id, external_url, published_at, target_platform")
      .eq("company_id", piece.company_id).eq("status", "published").eq("external_id", postUrn),
    supabase.from("publishing_jobs").select("id, content_piece_id, external_id, external_url, published_at, target_platform")
      .eq("company_id", piece.company_id).eq("status", "published").eq("content_piece_id", pieceId).in("target_platform", [...LINKEDIN]),
  ]);
  const sameUrn = ((byUrn.data || []) as JobRow[]).filter((j) => j.external_id === postUrn);
  const pieceJobs = ((byPiece.data || []) as JobRow[]).filter((j) => j.content_piece_id === pieceId && (!j.target_platform || (LINKEDIN as readonly string[]).includes(j.target_platform)));

  const elsewhere = sameUrn.find((j) => j.content_piece_id !== pieceId);
  if (elsewhere) return refuse("That post is already marked against another piece of content.", 409);
  const alreadyThisPost = sameUrn.find((j) => j.content_piece_id === pieceId);
  const different = pieceJobs.find((j) => j.external_id !== postUrn);
  if (!alreadyThisPost && different) {
    return refuse(`This piece is already marked as posted${different.external_url ? ` (${different.external_url})` : ""}. Ask for the record to be corrected rather than adding a second post.`, 409);
  }

  let job: JobRow | Record<string, unknown> | undefined = alreadyThisPost;
  if (!job) {
    const now = new Date();
    const publishedAt = postedAtFromId(link.id, now) ?? now.toISOString();
    const { data: inserted, error } = await supabase
      .from("publishing_jobs")
      .insert({
        company_id: piece.company_id,
        content_piece_id: pieceId,
        target_platform: platform,
        social_account_id: account.id,
        status: "published",
        external_id: postUrn,
        external_url: link.url,
        published_at: publishedAt,
        triggered_by: user.id,
        publish_payload: { manual: true, source: "manual", author_checked: authorChecked, link_kind: link.kind, ...(link.kind === "activity" ? { activity_urn: link.urn } : {}) },
        response_payload: { source: "manual" },
      })
      .select("id, published_at, external_url")
      .single();
    if (error || !inserted) return refuse("Could not record that this post was published. Please try again.", 500);
    job = inserted;
  }

  const { error: statusError } = await supabase.from("content_pieces").update({ publish_status: "published" }).eq("id", pieceId);
  if (statusError) return refuse("The post was recorded but the piece's status could not be set. Please try again; nothing will be duplicated.", 500);

  return NextResponse.json({ job, publishStatus: "published", ...(alreadyThisPost ? {} : { authorChecked }) });
}
