/**
 * An activity link names a post by its activity id, which is not the id
 * LinkedIn's analytics look a post up by (that is the share or ugcPost id, a
 * different number). LinkedIn's signed-out post page carries both on one
 * element, so the post id is read from there. This is a plain read of a
 * public page: nothing is posted, no token is sent.
 */

export type ActivityPair = { urn: string; authorHandle: string | null };
export type ActivityResolution = ({ ok: true } & ActivityPair) | { ok: false; reason: string };

const ACTIVITY_PAGE = "https://www.linkedin.com/feed/update/urn:li:activity";
const BROWSER_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
export const RESOLVE_TIMEOUT_MS = 8_000;

const ACTIVITY_TAG = /<[^<>]*\bdata-activity-urn="urn:li:activity:(\d+)"[^<>]*>/g;
const ACTOR_NAME_LINK = /<a\b[^<>]*\bdata-tracking-control-name="public_post_feed-actor-name"[^<>]*>/;

/**
 * The post URN on the element whose activity URN is exactly the one asked for.
 * The page holds other posts' pairs too, so the first share URN is never taken.
 * The author's handle is the profile or page the post's own actor link points at.
 */
export function parseActivityPair(html: string, activityId: string): ActivityPair | null {
  const tags = [...html.matchAll(ACTIVITY_TAG)];
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    if (tag[1] !== activityId) continue;
    const attributed = /\bdata-attributed-urn="(urn:li:(?:share|ugcPost):\d+)"/.exec(tag[0]);
    if (!attributed) continue;
    const start = (tag.index ?? 0) + tag[0].length;
    const end = tags[i + 1]?.index ?? html.length;
    const actor = ACTOR_NAME_LINK.exec(html.slice(start, end));
    const href = actor ? /\bhref="([^"]+)"/.exec(actor[0])?.[1] : undefined;
    const handle = href ? /\/(?:in|company)\/([^/?"#]+)/.exec(href)?.[1] : undefined;
    let authorHandle: string | null = null;
    if (handle) { try { authorHandle = decodeURIComponent(handle).toLowerCase(); } catch { authorHandle = handle.toLowerCase(); } }
    return { urn: attributed[1], authorHandle };
  }
  return null;
}

export async function resolveActivityPost(
  activityId: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ActivityResolution> {
  if (!/^\d{15,25}$/.test(activityId)) return { ok: false, reason: "not an activity id" };
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${ACTIVITY_PAGE}:${activityId}/`, {
      headers: { "User-Agent": BROWSER_USER_AGENT, "Accept": "text/html", "Accept-Language": "en-GB,en;q=0.9" },
      redirect: "follow",
      signal: AbortSignal.timeout(options.timeoutMs ?? RESOLVE_TIMEOUT_MS),
    });
    if (res.status !== 200) return { ok: false, reason: `LinkedIn answered ${res.status}` };
    const pair = parseActivityPair(await res.text(), activityId);
    return pair ? { ok: true, ...pair } : { ok: false, reason: "the page does not pair this activity with a post id" };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.name : "the request failed" };
  }
}
