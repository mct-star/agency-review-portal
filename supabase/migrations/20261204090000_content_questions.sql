-- Questions a writer leaves for a person inside a piece (4 Dec 2026).
--
-- Writer agents leave placeholders such as [MICHAEL: what did you get
-- wrong?] in content_pieces.markdown_body. The "Questions for you" panel on
-- /content/[pieceId] lists them; each answer is stored here. The answer goes
-- into the body verbatim, marked, and the company's writer then blends it
-- into the paragraph. body_before and body_after keep the whole body either
-- side of the change, so it can be shown and undone.
--
-- status: answered (in the text word for word, not yet blended),
-- blended, or undone (the body was put back and the question is open again).
--
-- Written and read only by the service role, through
-- /api/content/[pieceId]/questions, which checks the caller's company first.
CREATE TABLE IF NOT EXISTS public.content_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_piece_id uuid NOT NULL REFERENCES public.content_pieces(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  question text NOT NULL,
  placeholder text NOT NULL,
  answer text NOT NULL CHECK (length(btrim(answer)) > 0 AND length(answer) <= 4000),
  status text NOT NULL CHECK (status IN ('answered', 'blended', 'undone')),
  answered_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  answered_at timestamptz NOT NULL DEFAULT now(),
  body_before text NOT NULL,
  body_after text NOT NULL,
  paragraph_before text,
  paragraph_after text,
  blend_provider text,
  blend_model text,
  blend_error text,
  undone_at timestamptz,
  undone_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.content_questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_questions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.content_questions TO service_role;

CREATE INDEX IF NOT EXISTS content_questions_piece_idx
  ON public.content_questions (content_piece_id, created_at);
CREATE INDEX IF NOT EXISTS content_questions_company_idx
  ON public.content_questions (company_id);
