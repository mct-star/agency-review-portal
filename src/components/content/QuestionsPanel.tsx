"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import VoiceDictation from "@/components/ui/VoiceDictation";
import type { OpenQuestion } from "@/lib/content/open-questions";

export interface AnsweredQuestion {
  id: string;
  question: string;
  answer: string;
  status: "answered" | "blended" | "undone";
  answered_at: string;
  paragraph_before: string | null;
  paragraph_after: string | null;
  blend_error: string | null;
}

interface QuestionsPanelProps {
  pieceId: string;
  companyId: string;
  open: OpenQuestion[];
  approved: boolean;
}

const HIGHLIGHT = ["bg-amber-100", "ring-4", "ring-amber-300"];
const MARKED = ["bg-amber-50", "outline", "outline-2", "outline-amber-300", "rounded-sm"];

/** "MICHAEL" reads as "Michael" in the card. */
function displayName(asker: string): string {
  return asker.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());
}

/** The article blocks that hold a question, in order, matched on the placeholder text. */
function blocksFor(q: OpenQuestion): HTMLElement[] {
  const body = document.querySelector<HTMLElement>("[data-review-body]");
  if (!body) return [];
  const needle = q.question.slice(0, 60);
  return Array.from(body.querySelectorAll<HTMLElement>("p, li, blockquote, h1, h2, h3, h4, h5, h6, td"))
    .filter((el) => (el.textContent || "").includes(needle))
    .filter((el, _i, all) => !all.some((other) => other !== el && el.contains(other)));
}

function blockFor(q: OpenQuestion): HTMLElement | null {
  const n = Number(q.key.split("#").pop()) || 0;
  const blocks = blocksFor(q);
  return blocks[n] ?? blocks[0] ?? null;
}

/**
 * "Questions for you" (4 Dec 2026). One card per [NAME: question] a writer
 * left in the piece: the question, a button that scrolls to it in the text,
 * and a reply box with dictation. Submitting puts the words in verbatim and
 * the writer blends them into the paragraph; each answer can be undone.
 */
export default function QuestionsPanel({ pieceId, companyId, open, approved }: QuestionsPanelProps) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notFound, setNotFound] = useState<string | null>(null);
  const [answered, setAnswered] = useState<AnsweredQuestion[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const base = `/api/content/${encodeURIComponent(pieceId)}/questions`;
  const live = answered.filter((a) => a.status !== "undone");

  // The answers already given, read again whenever the open questions change (after an answer or an undo).
  useEffect(() => {
    let current = true;
    fetch(base)
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!current) return;
        if (!res.ok) throw new Error(json.error || "Could not load the answers.");
        setAnswered(json.answered || []);
        setLoadError(null);
      })
      .catch((err) => current && setLoadError(err instanceof Error ? err.message : "Could not load the answers."));
    return () => {
      current = false;
    };
  }, [base, open]);

  // Mark each open question in the article so it can be seen while reading.
  useEffect(() => {
    const marked = open.map(blockFor).filter((el): el is HTMLElement => !!el);
    marked.forEach((el) => el.classList.add(...MARKED));
    return () => marked.forEach((el) => el.classList.remove(...MARKED));
  }, [open]);

  // Clear a pending highlight if the panel goes away first.
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
  }, []);

  if (open.length === 0 && live.length === 0 && !loadError) return null;

  function showMe(q: OpenQuestion) {
    const el = blockFor(q);
    if (!el) {
      setNotFound(q.key);
      return;
    }
    setNotFound(null);
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add(...HIGHLIGHT);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => el.classList.remove(...HIGHLIGHT), 4000);
  }

  function setDraft(key: string, text: string) {
    setDrafts((d) => ({ ...d, [key]: text }));
  }

  async function submit(q: OpenQuestion) {
    const answer = (drafts[q.key] || "").trim();
    if (!answer) return;
    setBusy(q.key);
    setErrors((e) => ({ ...e, [q.key]: "" }));
    try {
      const res = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: q.key, answer }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not save the answer.");
      setDraft(q.key, "");
      router.refresh();
    } catch (err) {
      setErrors((e) => ({ ...e, [q.key]: err instanceof Error ? err.message : "Could not save the answer." }));
    } finally {
      setBusy(null);
    }
  }

  async function act(a: AnsweredQuestion, action: "undo" | "blend") {
    setBusy(a.id);
    setErrors((e) => ({ ...e, [a.id]: "" }));
    try {
      const res = await fetch(`${base}/${encodeURIComponent(a.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "That did not work.");
      router.refresh();
    } catch (err) {
      setErrors((e) => ({ ...e, [a.id]: err instanceof Error ? err.message : "That did not work." }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section id="questions-for-you" className="workspace-panel mb-6 scroll-mt-6 p-5 sm:p-6" aria-labelledby="questions-heading">
      <h2 id="questions-heading" className="workspace-section-title">Questions for you</h2>
      <p className="mt-2 text-sm text-gray-500">
        {open.length === 0
          ? "Every question in this piece has an answer."
          : `The writer left ${open.length === 1 ? "1 question" : `${open.length} questions`} in this piece. Answer in your own words; they go in as you say them, then are blended into the paragraph.`}
      </p>

      {loadError && <p role="alert" className="mt-2 text-xs text-red-700">{loadError}</p>}

      <ol className="mt-4 space-y-4">
        {open.map((q, i) => {
          const draft = drafts[q.key] || "";
          const id = `answer-${i}`;
          return (
            <li key={q.key} className="rounded-lg border border-amber-200 bg-amber-50/40 p-3">
              <p className="text-xs font-medium uppercase tracking-wide text-amber-800">For {displayName(q.asker)}</p>
              <p className="mt-1 text-sm text-gray-900 [overflow-wrap:anywhere]">{q.question}</p>
              <button
                type="button"
                onClick={() => showMe(q)}
                className="mt-2 flex min-h-11 items-center text-sm font-medium text-violet-700 hover:underline"
              >
                Show me where
              </button>
              {notFound === q.key && (
                <p className="text-xs text-gray-600" role="status">Open the Content tab to see it in the text.</p>
              )}
              {approved ? (
                <p className="mt-2 text-xs text-gray-600">This piece is approved. Request changes first to answer.</p>
              ) : (
                <div className="mt-2 space-y-2">
                  <label htmlFor={id} className="block text-sm font-medium text-gray-700">Your answer</label>
                  <textarea
                    id={id}
                    value={draft}
                    onChange={(e) => setDraft(q.key, e.target.value)}
                    rows={3}
                    maxLength={4000}
                    placeholder="Type or dictate your answer"
                    className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <VoiceDictation
                      companyId={companyId}
                      placeholder="Dictate"
                      ariaLabel={`Dictate an answer to question ${i + 1}`}
                      disabled={busy !== null}
                      onTranscription={(text) => setDrafts((d) => ({ ...d, [q.key]: d[q.key]?.trim() ? `${d[q.key].trim()} ${text}` : text }))}
                    />
                    <button
                      type="button"
                      onClick={() => submit(q)}
                      disabled={busy !== null || !draft.trim()}
                      className="workspace-button"
                    >
                      {busy === q.key ? "Blending..." : "Submit"}
                    </button>
                  </div>
                  {errors[q.key] && <p role="alert" className="text-xs text-red-700">{errors[q.key]}</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {live.length > 0 && (
        <div className="mt-5 space-y-3">
          <h3 className="text-sm font-semibold text-gray-900">Answered</h3>
          {live.map((a) => (
            <div key={a.id} className="rounded-lg border border-gray-200 p-3 text-sm">
              <p className="text-gray-600 [overflow-wrap:anywhere]">{a.question}</p>
              <p className="mt-1 text-xs font-medium text-gray-700">
                {a.status === "blended" ? "Blended into the text" : "In the text as you said it, still to be blended"}
              </p>
              {a.status === "answered" && a.blend_error && (
                <p className="mt-1 text-xs text-amber-800">Not blended: {a.blend_error}</p>
              )}
              <details className="mt-2">
                <summary className="flex min-h-11 cursor-pointer items-center text-violet-700">See before and after</summary>
                <p className="mt-1 text-xs font-medium text-gray-500">Before</p>
                <p className="whitespace-pre-wrap text-gray-700 [overflow-wrap:anywhere]">{a.paragraph_before}</p>
                <p className="mt-2 text-xs font-medium text-gray-500">After</p>
                <p className="whitespace-pre-wrap text-gray-900 [overflow-wrap:anywhere]">{a.paragraph_after}</p>
              </details>
              {!approved && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {a.status === "answered" && (
                    <button type="button" onClick={() => act(a, "blend")} disabled={busy !== null} className="workspace-button">
                      {busy === a.id ? "Blending..." : "Blend again"}
                    </button>
                  )}
                  <button type="button" onClick={() => act(a, "undo")} disabled={busy !== null} className="workspace-button workspace-button-secondary">
                    Undo
                  </button>
                </div>
              )}
              {errors[a.id] && <p role="alert" className="mt-1 text-xs text-red-700">{errors[a.id]}</p>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
