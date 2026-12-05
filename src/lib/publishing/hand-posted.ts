import type { PostedRecord } from "@/components/content/MarkPostedControl";

type PieceLike = { id: string; title?: string | null; content_type: string; week?: { date_start?: string } | null };
type JobLike = { content_piece_id: string | null; status: string; target_platform: string; external_url: string | null; published_at?: string | null };

/** Pieces that can be posted to LinkedIn by hand. Articles have their own controls. */
export function handPostable(piece: { content_type: string }): boolean {
  return !["linkedin_article", "blog_article"].includes(piece.content_type);
}

/** Pieces that already have a published LinkedIn post with a link. */
export function postedByPiece(jobs: JobLike[]): Map<string, PostedRecord> {
  const map = new Map<string, PostedRecord>();
  for (const job of jobs) {
    if (!job.content_piece_id || job.status !== "published" || !job.external_url) continue;
    if (job.target_platform !== "linkedin_personal" && job.target_platform !== "linkedin_company") continue;
    if (!map.has(job.content_piece_id)) map.set(job.content_piece_id, { url: job.external_url, at: job.published_at ?? null });
  }
  return map;
}

/** The week's pieces together, newest week first. Week dates are plain YYYY-MM-DD, read at noon so the day holds in every time zone. */
export function weekGroups<T extends PieceLike>(pieces: T[]): Array<{ key: string; label: string; pieces: T[] }> {
  const byWeek = new Map<string, T[]>();
  for (const piece of pieces) {
    const key = piece.week?.date_start || "";
    byWeek.set(key, [...(byWeek.get(key) || []), piece]);
  }
  return [...byWeek.entries()]
    .sort(([a], [b]) => (a && b ? b.localeCompare(a) : a ? -1 : b ? 1 : 0))
    .map(([key, list]) => ({
      key: key || "none",
      label: key ? `Week of ${new Date(key + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : "No week set",
      pieces: list,
    }));
}
