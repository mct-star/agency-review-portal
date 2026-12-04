import { NextResponse } from "next/server";
import { findOpenQuestions, insertVerbatimAnswer, MAX_ANSWER_LENGTH, paragraphAt } from "@/lib/content/open-questions";
import { blendAnswer } from "@/lib/content/blend-answer";
import { APPROVED_REFUSAL, authoriseQuestions, QUESTION_COLUMNS, saveBody } from "./access";

/**
 * Questions a writer left for a person inside a piece (4 Dec 2026), for the
 * "Questions for you" panel on /content/[pieceId]. Table: content_questions
 * (migration 20261204090000).
 *
 *   GET   the open questions parsed from the body, and the answers given
 *   POST  { key, answer } answer one: the words go in verbatim, marked, then
 *         the company's writer blends them into the paragraph; the body
 *         before and after are kept on the answer row so it can be undone.
 *
 * The piece is read first and its company checked against the caller; every
 * write is filtered on that company. A piece that changed since it was read
 * is not overwritten.
 */
type Params = { params: Promise<{ pieceId: string }> };

export const maxDuration = 120;

export async function GET(_request: Request, { params }: Params) {
  const { pieceId } = await params;
  const auth = await authoriseQuestions(pieceId);
  if (!auth.ok) return auth.error;
  const { data, error } = await auth.supabase
    .from("content_questions").select(QUESTION_COLUMNS)
    .eq("content_piece_id", pieceId).eq("company_id", auth.piece.company_id)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: "Could not load the answers." }, { status: 500 });
  return NextResponse.json({ open: findOpenQuestions(auth.piece.markdown_body), answered: data || [] });
}

export async function POST(request: Request, { params }: Params) {
  const { pieceId } = await params;
  const auth = await authoriseQuestions(pieceId);
  if (!auth.ok) return auth.error;
  const { piece, supabase, profile } = auth;

  const input = await request.json().catch(() => ({} as Record<string, unknown>));
  const key = typeof input.key === "string" ? input.key : "";
  const answer = typeof input.answer === "string" ? input.answer.trim() : "";
  if (!key) return NextResponse.json({ error: "Say which question this answers." }, { status: 400 });
  if (!answer) return NextResponse.json({ error: "The answer is empty." }, { status: 400 });
  if (answer.length > MAX_ANSWER_LENGTH) return NextResponse.json({ error: "That answer is too long." }, { status: 400 });
  if (piece.approval_status === "approved") return NextResponse.json({ error: APPROVED_REFUSAL }, { status: 409 });

  const before = piece.markdown_body || "";
  const verbatim = insertVerbatimAnswer(before, key, answer);
  if (!verbatim) {
    return NextResponse.json({ error: "That question is no longer in the piece. Reload the page to see the current text." }, { status: 409 });
  }
  const paragraphBefore = paragraphAt(before, verbatim.question.start).text;
  const blend = await blendAnswer(supabase, piece.company_id, verbatim.body, verbatim.markerStart, answer);

  const savedAt = await saveBody(supabase, piece, blend.body);
  if (!savedAt) {
    return NextResponse.json({ error: "The piece changed while you were answering. Reload the page and answer again; your words are still in the box." }, { status: 409 });
  }

  const { data: row, error } = await supabase
    .from("content_questions")
    .insert({
      content_piece_id: piece.id,
      company_id: piece.company_id,
      question: verbatim.question.question,
      placeholder: verbatim.question.placeholder,
      answer,
      status: blend.blended ? "blended" : "answered",
      answered_by: profile.id,
      answered_at: new Date().toISOString(),
      body_before: before,
      body_after: blend.body,
      paragraph_before: paragraphBefore,
      paragraph_after: blend.paragraphAfter,
      blend_provider: blend.provider,
      blend_model: blend.model,
      blend_error: blend.error,
    })
    .select(QUESTION_COLUMNS)
    .single();

  if (error || !row) {
    // Put the text back: an answer is never in the piece without its record.
    const restored = await saveBody(supabase, { ...piece, updated_at: savedAt }, before);
    return NextResponse.json({
      error: restored
        ? "Could not save the answer, so the piece is unchanged."
        : "Could not save the answer, and the text could not be put back because the piece changed meanwhile. Check the text before approving.",
    }, { status: 500 });
  }
  return NextResponse.json({ question: row, blended: blend.blended, blendError: blend.error }, { status: 201 });
}
