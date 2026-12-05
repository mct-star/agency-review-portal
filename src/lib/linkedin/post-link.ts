/**
 * Reading a LinkedIn post link that Michael pastes after posting by hand.
 *
 * LinkedIn shows the same post under three names: share, ugcPost and activity.
 * The figures job reads a post by its share or ugcPost URN. An activity id is a
 * different number from the post's share or ugcPost id, so an activity link
 * parses to an activity URN, which is not a post id: the route resolves the
 * real one (resolve-activity.ts) and never stores the activity number as a post
 * id. Nothing here calls LinkedIn.
 */

export type PostLinkKind = "share" | "ugcPost" | "activity";

export type ParsedPostLink =
  | { ok: true; urn: string; kind: PostLinkKind; id: string; handle: string | null; url: string }
  | { ok: false; error: string };

const KINDS = "share|ugcPost|activity";
const NOT_A_POST = "That is not a link to a LinkedIn post. Open the post on LinkedIn, choose the three dots, then Copy link to post, and paste that.";

function result(kind: PostLinkKind, id: string, handle: string | null, url: string): ParsedPostLink {
  return { ok: true, urn: `urn:li:${kind}:${id}`, kind, id, handle, url };
}

export function parsePostLink(input: string): ParsedPostLink {
  let url: URL;
  try { url = new URL(input.trim()); } catch { return { ok: false, error: NOT_A_POST }; }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || !(host === "linkedin.com" || host.endsWith(".linkedin.com"))) return { ok: false, error: NOT_A_POST };
  const clean = `https://${host}${url.pathname}`;
  let path = url.pathname;
  try { path = decodeURIComponent(path); } catch { return { ok: false, error: NOT_A_POST }; }

  const feed = new RegExp(`^/(?:embed/)?feed/update/urn:li:(${KINDS}):(\\d{15,25})/?$`).exec(path);
  if (feed) return result(feed[1] as PostLinkKind, feed[2], null, clean);

  const post = new RegExp(`^/posts/([^/_]+)_[^/]*-(${KINDS})-(\\d{15,25})-[A-Za-z0-9_]{2,8}/?$`).exec(path);
  if (post) return result(post[2] as PostLinkKind, post[3], post[1].toLowerCase(), clean);

  return { ok: false, error: NOT_A_POST };
}

const squash = (value: string) => value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Whether the profile or page named in a /posts/ link is the connected account.
 * A /posts/ link carries the account's vanity name, so a confirmed vanity name
 * (platform_metadata.vanity_name) must match it exactly. Without one, LinkedIn
 * builds the handle from the name, often with a numeric or hex suffix, so the
 * name must be the whole of the start of the handle.
 */
export function handleBelongsTo(handle: string, account: { accountName: string | null | undefined; vanityName?: string | null }): boolean {
  const wanted = squash(handle);
  if (!wanted) return false;
  const vanity = account.vanityName ? squash(account.vanityName) : "";
  if (vanity) return wanted === vanity;
  const own = account.accountName ? squash(account.accountName) : "";
  return own.length >= 4 && wanted.startsWith(own);
}

const FIRST_LINKEDIN_YEAR = Date.UTC(2012, 0, 1);

/** LinkedIn post ids carry their creation time in the high bits (milliseconds since 1970, shifted 22 places). */
export function postedAtFromId(id: string, now: Date): string | null {
  let ms: number;
  try { ms = Number(BigInt(id) >> BigInt(22)); } catch { return null; }
  if (!Number.isFinite(ms) || ms < FIRST_LINKEDIN_YEAR || ms > now.getTime() + 24 * 60 * 60 * 1000) return null;
  return new Date(ms).toISOString();
}
