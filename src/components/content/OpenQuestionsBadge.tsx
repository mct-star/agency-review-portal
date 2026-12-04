import { questionCountLabel } from "@/lib/weeks/open-question-counts";

/** An amber pill when a writer's questions are waiting for an answer; nothing otherwise. */
export default function OpenQuestionsBadge({ count, className = "" }: { count: number; className?: string }) {
  if (!count) return null;
  return (
    <span className={`inline-flex shrink-0 items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 ${className}`}>
      {questionCountLabel(count)}
    </span>
  );
}
