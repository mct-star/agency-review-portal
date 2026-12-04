import type { SupabaseClient } from "@supabase/supabase-js";
import { openItemCount } from "@/lib/content/open-questions";

/**
 * Open writer's questions (and answers still to be blended) per week, for
 * the Week Board and the review list cards. Only weeks with at least one
 * are in the map. The caller passes weeks it is already allowed to see.
 */
export async function openQuestionCountsByWeek(
  supabase: SupabaseClient,
  weekIds: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (weekIds.length === 0) return counts;
  const { data } = await supabase
    .from("content_pieces")
    .select("week_id, markdown_body")
    .in("week_id", weekIds)
    .like("markdown_body", "%[%:%]%");
  for (const row of (data || []) as { week_id: string | null; markdown_body: string | null }[]) {
    const n = openItemCount(row.markdown_body);
    if (n && row.week_id) counts.set(row.week_id, (counts.get(row.week_id) ?? 0) + n);
  }
  return counts;
}

export function questionCountLabel(n: number): string {
  return `${n} open question${n === 1 ? "" : "s"}`;
}
