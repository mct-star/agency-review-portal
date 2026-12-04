import { NextResponse } from "next/server";
import { findUnblendedAnswers, sanitiseAnswer } from "@/lib/content/open-questions";
import { blendAnswer } from "@/lib/content/blend-answer";
import { APPROVED_REFUSAL, authoriseQuestions, QUESTION_COLUMNS, saveBody } from "../access";

/**
 * PATCH /api/content/[pieceId]/questions/[questionId]
 *
 *   { action: "undo" }   put the piece back as it was before the answer, so
 *                        the question is open again. Refused if the text
 *                        has been edited since the answer went in.
 *   { action: "blend" }  try the blend again for an answer that is still in
 *                        the text word for word.
 */
type Params = { params: Promise<{ pieceId: string; questionId: string }> };

export const maxDuration = 120;

interface QuestionRow {
  id: string;
  status: string;
  answer: string;
  body_before: string;
  body_after: string;
}

export async function PATCH(request: Request, { params }: Params) {
  const { pieceId, questionId } = await params;
  const auth = await authoriseQuestions(pieceId);
  if (!auth.ok) return auth.error;
  const { piece, supabase, profile } = auth;

  const input = await request.json().catch(() => ({} as Record<string, unknown>));
  const action = input.action;
  if (action !== "undo" && action !== "blend") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  if (piece.approval_status === "approved") return NextResponse.json({ error: APPROVED_REFUSAL }, { status: 409 });

  const { data: q } = await supabase
    .from("content_questions").select("id, status, answer, body_before, body_after")
    .eq("id", questionId).eq("content_piece_id", pieceId).eq("company_id", piece.company_id)
    .maybeSingle<QuestionRow>();
  if (!q) return NextResponse.json({ error: "Answer not found." }, { status: 404 });
  if (q.status === "undone") return NextResponse.json({ error: "This answer has already been undone." }, { status: 409 });
  if ((piece.markdown_body || "") !== q.body_after) {
    return NextResponse.json({ error: "The text has been edited since this answer went in, so it cannot be changed automatically. Edit the text instead." }, { status: 409 });
  }

  if (action === "undo") {
    const savedAt = await saveBody(supabase, piece, q.body_before);
    if (!savedAt) return NextResponse.json({ error: "The piece changed just now. Reload and try again." }, { status: 409 });
    const { data: row } = await supabase.from("content_questions")
      .update({ status: "undone", undone_at: new Date().toISOString(), undone_by: profile.id })
      .eq("id", q.id).eq("company_id", piece.company_id)
      .select(QUESTION_COLUMNS).maybeSingle();
    return NextResponse.json({ question: row });
  }

  if (q.status !== "answered") return NextResponse.json({ error: "This answer is already blended." }, { status: 409 });
  const marker = findUnblendedAnswers(q.body_after).find((m) => m.answer === sanitiseAnswer(q.answer));
  if (!marker) return NextResponse.json({ error: "Your words are no longer marked in the text." }, { status: 409 });
  const blend = await blendAnswer(supabase, piece.company_id, q.body_after, marker.start, q.answer);
  if (!blend.blended) return NextResponse.json({ error: `Not blended: ${blend.error} Your words are still in, as you said them.` }, { status: 422 });
  const savedAt = await saveBody(supabase, piece, blend.body);
  if (!savedAt) return NextResponse.json({ error: "The piece changed just now. Reload and try again." }, { status: 409 });
  const { data: row } = await supabase.from("content_questions")
    .update({
      status: "blended", body_after: blend.body, paragraph_after: blend.paragraphAfter,
      blend_provider: blend.provider, blend_model: blend.model, blend_error: null,
    })
    .eq("id", q.id).eq("company_id", piece.company_id)
    .select(QUESTION_COLUMNS).maybeSingle();
  return NextResponse.json({ question: row });
}
