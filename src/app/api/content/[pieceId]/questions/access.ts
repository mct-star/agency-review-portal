import { NextResponse } from "next/server";
import { createAdminSupabaseClient, getSignedInProfile } from "@/lib/supabase/admin";
import { canAccessCompany } from "@/lib/auth/permissions";

export interface QuestionPiece {
  id: string;
  company_id: string;
  markdown_body: string | null;
  approval_status: string;
  updated_at: string | null;
}

export type QuestionAccess =
  | {
      ok: true;
      profile: NonNullable<Awaited<ReturnType<typeof getSignedInProfile>>>;
      supabase: Awaited<ReturnType<typeof createAdminSupabaseClient>>;
      piece: QuestionPiece;
    }
  | { ok: false; error: NextResponse };

export const QUESTION_COLUMNS =
  "id, content_piece_id, question, placeholder, answer, status, answered_at, answered_by, paragraph_before, paragraph_after, body_before, body_after, blend_error, undone_at, created_at";

/** Signed in, and the piece belongs to a company the caller may see. Another company's piece answers as missing. */
export async function authoriseQuestions(pieceId: string): Promise<QuestionAccess> {
  const profile = await getSignedInProfile();
  if (!profile) return { ok: false, error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const supabase = await createAdminSupabaseClient();
  const { data: piece } = await supabase
    .from("content_pieces")
    .select("id, company_id, markdown_body, approval_status, updated_at")
    .eq("id", pieceId)
    .maybeSingle<QuestionPiece>();
  if (!piece || !canAccessCompany(profile, piece.company_id)) {
    return { ok: false, error: NextResponse.json({ error: "Content piece not found" }, { status: 404 }) };
  }
  return { ok: true, profile, supabase, piece };
}

export const APPROVED_REFUSAL =
  "This piece is already approved. Request changes first, then answer the question.";

/**
 * Save a new body only if nobody has changed the piece since it was read.
 * Returns the updated_at as stored (a trigger stamps it, so it is read back,
 * never assumed), or null when the piece moved underneath.
 */
export async function saveBody(
  supabase: Awaited<ReturnType<typeof createAdminSupabaseClient>>,
  piece: QuestionPiece,
  body: string,
): Promise<string | null> {
  const now = new Date().toISOString();
  let query = supabase.from("content_pieces")
    .update({ markdown_body: body, updated_at: now })
    .eq("id", piece.id)
    .eq("company_id", piece.company_id);
  query = piece.updated_at === null ? query.is("updated_at", null) : query.eq("updated_at", piece.updated_at);
  const { data, error } = await query.select("id, updated_at").maybeSingle<{ id: string; updated_at: string | null }>();
  if (error || !data) return null;
  return data.updated_at ?? now;
}
