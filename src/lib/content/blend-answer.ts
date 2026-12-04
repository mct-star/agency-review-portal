import type { SupabaseClient } from "@supabase/supabase-js";
import { generateText } from "@/lib/providers/content-generation/generate-text";
import { buildVoicePrompt } from "@/lib/voice-to-prompt";
import { checkBlend, cleanBlend, paragraphAt, replaceParagraph } from "./open-questions";

export interface BlendOutcome {
  /** The body to save: blended when the check passed, otherwise the body with the marked words. */
  body: string;
  blended: boolean;
  paragraphAfter: string;
  provider: string | null;
  model: string | null;
  error: string | null;
}

const SYSTEM = [
  "You edit one paragraph of a finished article.",
  "The paragraph contains the author's own words inside the marker [[Your words, to be blended: ...]].",
  "Rewrite only this paragraph so the author's words sit naturally in it, in the author's voice.",
  "Keep the author's words as close to verbatim as you can: smooth the joins, fix grammar, nothing more.",
  "Do not add, remove or change any fact, name, figure, date or claim. Do not add new ideas.",
  "British English. No long dash punctuation, no emojis.",
  "Return only the rewritten paragraph as plain markdown, with no marker, no quotes and no commentary.",
].join(" ");

/**
 * Blend the author's marked words into the paragraph around markerStart,
 * through the company's own writer (text runtime, its fallback rules apply).
 * Never throws: a failed or unsafe blend keeps the words as given, marked.
 */
export async function blendAnswer(
  supabase: SupabaseClient,
  companyId: string,
  body: string,
  markerStart: number,
  answer: string,
): Promise<BlendOutcome> {
  const paragraph = paragraphAt(body, markerStart);
  const keep = (error: string, provider: string | null = null, model: string | null = null): BlendOutcome =>
    ({ body, blended: false, paragraphAfter: paragraph.text, provider, model, error });

  let voice = "";
  try {
    const { data } = await supabase.from("company_voice_profiles").select("*")
      .eq("company_id", companyId).eq("is_active", true)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    voice = buildVoicePrompt(data as Parameters<typeof buildVoicePrompt>[0]);
  } catch {
    voice = "";
  }

  const context = (range: { start: number; end: number }, dir: -1 | 1) =>
    dir < 0 ? body.slice(Math.max(0, range.start - 600), range.start).trim() : body.slice(range.end, range.end + 600).trim();

  try {
    const result = await generateText({
      companyId,
      task: "writing",
      maxTokens: 900,
      systemPrompt: voice ? `${SYSTEM}\n\nTHE AUTHOR'S VOICE:\n${voice}` : SYSTEM,
      userPrompt: [
        `Text before (for context only, do not return it):\n${context(paragraph, -1) || "(start of article)"}`,
        `PARAGRAPH TO REWRITE:\n${paragraph.text}`,
        `Text after (for context only, do not return it):\n${context(paragraph, 1) || "(end of article)"}`,
      ].join("\n\n"),
    });
    const blended = cleanBlend(result.text || "");
    const check = checkBlend(paragraph.text, answer, blended);
    if (!check.ok) return keep(check.reason, result.provider, result.model);
    return {
      body: replaceParagraph(body, paragraph, blended),
      blended: true,
      paragraphAfter: blended,
      provider: result.provider,
      model: result.model,
      error: null,
    };
  } catch (err) {
    return keep(err instanceof Error ? err.message : "The writer could not blend the answer.");
  }
}
