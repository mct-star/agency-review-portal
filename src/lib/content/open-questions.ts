/**
 * Questions a writer leaves for a person inside a piece (4 Dec 2026).
 *
 * Writer agents leave placeholders such as
 * `[MICHAEL: what did you get wrong in this story? Two lines or a voice note.]`
 * in content_pieces.markdown_body. The review page lists them, the reviewer
 * answers in the page, the answer goes in word for word inside a visible
 * marker, and the writer then blends it into the paragraph. A piece with an
 * open question or an unblended answer cannot be approved.
 *
 * Pure functions only: the route and the page share them.
 */

export interface OpenQuestion {
  /** Stable while the body is unchanged: asker, question and which repeat it is. */
  key: string;
  asker: string;
  question: string;
  placeholder: string;
  start: number;
  end: number;
}

export interface UnblendedAnswer {
  answer: string;
  marker: string;
  start: number;
  end: number;
}

export interface ParagraphRange {
  start: number;
  end: number;
  text: string;
}

/**
 * An upper-case name, a colon, the text; never a markdown link, a reference
 * link or a [[double bracket]] token.
 */
const PLACEHOLDER = /(?<!\[)\[([A-Z][A-Z'\u2019 .-]{0,29}):\s*([^[\]\n]+?)\s*\](?![\](\[])/g;
/**
 * Writers' media and layout notes ("[INFOGRAPHIC: ...]", "[IMAGE PROMPT: ...]"):
 * the blog reader shows them as notes, they are not questions. Matched on
 * the first word of the name.
 */
const MEDIA_NOTE = /^(IMAGE|IMAGES|INFOGRAPHIC|DIAGRAM|PHOTO|PHOTOGRAPH|PICTURE|CHART|GRAPH|GRAPHIC|FIGURE|ILLUSTRATION|ICON|LOGO|SCREENSHOT|VIDEO|GIF|TABLE|CAROUSEL|SLIDE|CARD|CAPTION|ALT|HERO|COVER|CTA|LINK|SOURCE|SOURCES|REF|REFERENCE|CITATION|FOOTNOTE)\b/;
/**
 * A citation, not a note to a person: the text opens with a year or carries
 * a web address, and neither asks anything nor asks for anything.
 */
const CITATION_SHAPE = /^(19|20)\d\d\b|https?:\/\/|www\./i;
const ASKS = /\?|^(please|add|insert|confirm|check|tell|give|share|describe|explain|name|say|write|record|supply|provide|fill|update|verify|replace|find|what|which|who|when|where|why|how)\b/i;
const isCitation = (text: string) => CITATION_SHAPE.test(text) && !ASKS.test(text);
const MARKER_OPEN = "[[Your words, to be blended: ";
const MARKER_CLOSE = "]]";
const MARKER = /\[\[Your words, to be blended: ([\s\S]*?)\]\]/g;
const LONG_DASH = /\s*\u2014\s*/g;
const NUMBER = /\d+(?:[.,]\d+)*/g;

export const MAX_ANSWER_LENGTH = 4000;

export function findOpenQuestions(body: string | null | undefined): OpenQuestion[] {
  if (!body) return [];
  const seen = new Map<string, number>();
  const out: OpenQuestion[] = [];
  for (const m of body.matchAll(PLACEHOLDER)) {
    const asker = m[1].trim();
    const question = m[2].trim();
    // Fail safe: anything else addressed to a name is open, however it is worded,
    // because a missed note would be approved and published as it stands.
    if (MEDIA_NOTE.test(asker) || isCitation(question)) continue;
    const base = `${asker}:${question}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.push({ key: `${base}#${n}`, asker, question, placeholder: m[0], start: m.index!, end: m.index! + m[0].length });
  }
  return out;
}

export function findUnblendedAnswers(body: string | null | undefined): UnblendedAnswer[] {
  if (!body) return [];
  return Array.from(body.matchAll(MARKER), (m) => ({
    answer: m[1], marker: m[0], start: m.index!, end: m.index! + m[0].length,
  }));
}

/** The answer as it sits inside the marker: one paragraph, no square brackets. */
export function sanitiseAnswer(answer: string): string {
  return answer.replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s*\n+\s*/g, " ").trim();
}

/** Replace the question named by key with the answer, word for word, marked to be blended. */
export function insertVerbatimAnswer(body: string, key: string, answer: string):
  { body: string; question: OpenQuestion; markerStart: number } | null {
  const question = findOpenQuestions(body).find((q) => q.key === key);
  if (!question) return null;
  const marker = `${MARKER_OPEN}${sanitiseAnswer(answer)}${MARKER_CLOSE}`;
  return {
    body: body.slice(0, question.start) + marker + body.slice(question.end),
    question,
    markerStart: question.start,
  };
}

/** The blank-line paragraph that contains position. */
export function paragraphAt(body: string, position: number): ParagraphRange {
  const before = body.lastIndexOf("\n\n", position);
  const start = before === -1 ? 0 : before + 2;
  const after = body.indexOf("\n\n", position);
  const end = after === -1 ? body.length : after;
  return { start, end, text: body.slice(start, end) };
}

export function replaceParagraph(body: string, range: ParagraphRange, text: string): string {
  return body.slice(0, range.start) + text + body.slice(range.end);
}

/** Tidy what the writer returned: no fences, no wrapping quotes, no long dashes. */
export function cleanBlend(text: string): string {
  let out = text.trim().replace(/^```[a-z]*\s*/i, "").replace(/\s*```$/, "").trim();
  out = out.replace(/^["\u201c]([\s\S]*)["\u201d]$/, "$1").trim();
  return out.replace(LONG_DASH, ", ");
}

function numbers(text: string): Set<string> {
  return new Set(text.match(NUMBER) ?? []);
}

/**
 * Whether a blended paragraph can replace the marked one: something came
 * back, the marker is gone, no new question appeared, it is not padded out,
 * and every figure is the same as before (none lost, none added).
 */
export function checkBlend(markedParagraph: string, answer: string, blended: string): { ok: true } | { ok: false; reason: string } {
  const text = blended.trim();
  if (!text) return { ok: false, reason: "The blend came back empty." };
  if (text.includes("[[") || text.includes(MARKER_OPEN.trim())) return { ok: false, reason: "The blend still carried the marker." };
  if (findOpenQuestions(text).length) return { ok: false, reason: "The blend added a new question." };
  if (text.includes("\n\n")) return { ok: false, reason: "The blend split the paragraph." };
  if (text.length > markedParagraph.length * 2 + 200) return { ok: false, reason: "The blend added too much new text." };
  const expected = numbers(`${markedParagraph} ${answer}`);
  const got = numbers(text);
  for (const n of expected) if (!got.has(n)) return { ok: false, reason: `The blend dropped the figure ${n}.` };
  for (const n of got) if (!expected.has(n)) return { ok: false, reason: `The blend added the figure ${n}.` };
  return { ok: true };
}

export function openItemCount(body: string | null | undefined): number {
  return findOpenQuestions(body).length + findUnblendedAnswers(body).length;
}

/** Why the piece cannot be approved yet, or null. */
export function approvalLockReason(body: string | null | undefined): string | null {
  const open = findOpenQuestions(body).length;
  if (open) return `Answer the ${open} open question${open === 1 ? "" : "s"} before approving.`;
  const unblended = findUnblendedAnswers(body).length;
  if (unblended) {
    return unblended === 1
      ? "1 answer is still to be blended into the text. Blend it or undo it before approving."
      : `${unblended} answers are still to be blended into the text. Blend them or undo them before approving.`;
  }
  return null;
}

/** What a bulk approval says about the pieces it held back for open questions, or null. */
export function heldForQuestionsMessage(held: { id: string; title: string | null }[]): string | null {
  if (held.length === 0) return null;
  const names = held.map((p) => `"${p.title || "Untitled"}"`).join(", ");
  return held.length === 1
    ? `Not approved, because a question in it is still open: ${names}. Open it to answer.`
    : `Not approved, because questions in them are still open: ${names}. Open them to answer.`;
}
