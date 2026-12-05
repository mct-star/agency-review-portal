// ============================================================
// Post figures (daily job)
// ============================================================

const API = "https://api.linkedin.com";
/** The LinkedIn API version every call here sends, and the version feed rows are stamped with. */
export const LINKEDIN_API_VERSION = "202603";
const VERSION_HEADERS = { "LinkedIn-Version": LINKEDIN_API_VERSION, "X-Restli-Protocol-Version": "2.0.0" };
const FIGURES_TIMEOUT_MS = 20_000;

/** A LinkedIn reply that is not success. 429 means the app's daily or per-minute allowance is used up. */
export class LinkedInApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "LinkedInApiError";
  }
  get rateLimited() { return this.status === 429; }
}

export type PostFigures = {
  impressions: number;
  reactions: number;
  comments: number;
  reshares: number;
  /** Link clicks. Null when LinkedIn does not report them for this post. */
  clicks: number | null;
};

export type ListedPost = { urn: string; publishedAt: string | null };

/** What a listing found: the posts inside the window, and the newest post of any age, so an empty window can be told from an empty page. */
export type PostListing = { posts: ListedPost[]; newestPublishedAt: string | null; reachedEnd: boolean };

/**
 * A refused call in words that can be read from a log: the status, the endpoint
 * without its query string (so no ids or tokens), and LinkedIn's own message and
 * serviceErrorCode, cut to 300 characters. A body that is not JSON is cut as is.
 */
export function describeFailure(path: string, status: number, body: string): string {
  let detail = body;
  try {
    const parsed = JSON.parse(body) as { message?: unknown; serviceErrorCode?: unknown; code?: unknown };
    const parts: string[] = [];
    if (typeof parsed.message === "string") parts.push(parsed.message);
    if (parsed.serviceErrorCode !== undefined && parsed.serviceErrorCode !== null) parts.push(`serviceErrorCode ${String(parsed.serviceErrorCode)}`);
    if (typeof parsed.code === "string") parts.push(`code ${parsed.code}`);
    if (parts.length) detail = parts.join(", ");
  } catch { /* not JSON: keep the raw text */ }
  return `LinkedIn request failed (${status}) for ${path.split("?")[0]}: ${detail.slice(0, 300)}`;
}

async function get(accessToken: string, path: string, finder = false): Promise<unknown> {
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${accessToken}`, ...VERSION_HEADERS, ...(finder ? { "X-RestLi-Method": "FINDER" } : {}) },
    signal: AbortSignal.timeout(FIGURES_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new LinkedInApiError(describeFailure(path, res.status, await res.text()), res.status);
  }
  return res.json();
}

/** The Rest.li entity key for a post URN: (share:urn%3Ali%3Ashare%3A1) or (ugc:urn%3Ali%3AugcPost%3A1). */
export function analyticsEntity(postUrn: string): string {
  const kind = postUrn.startsWith("urn:li:ugcPost:") ? "ugc" : "share";
  return `(${kind}:${encodeURIComponent(postUrn)})`;
}

/** The lifetime total in a memberCreatorPostAnalytics reply (one element for TOTAL); 0 when LinkedIn returns none. */
export function sumCounts(data: unknown): number {
  const elements = (data as { elements?: Array<{ count?: unknown }> } | null)?.elements;
  if (!Array.isArray(elements)) return 0;
  return elements.reduce((total, e) => total + (typeof e?.count === "number" && Number.isFinite(e.count) ? e.count : 0), 0);
}

async function memberMetric(accessToken: string, postUrn: string, queryType: string): Promise<number> {
  const path = `/rest/memberCreatorPostAnalytics?q=entity&entity=${analyticsEntity(postUrn)}&queryType=${queryType}&aggregation=TOTAL`;
  return sumCounts(await get(accessToken, path));
}

/**
 * Lifetime figures for one of the member's own posts through the Member Post
 * Analytics API (scope r_member_postAnalytics). The API answers one metric per
 * call, so this is five calls: IMPRESSION, REACTION, COMMENT, RESHARE and
 * LINK_CLICKS. A refusal of LINK_CLICKS alone leaves clicks null.
 */
export async function fetchMemberPostFigures(accessToken: string, postUrn: string): Promise<PostFigures> {
  const impressions = await memberMetric(accessToken, postUrn, "IMPRESSION");
  const reactions = await memberMetric(accessToken, postUrn, "REACTION");
  const comments = await memberMetric(accessToken, postUrn, "COMMENT");
  const reshares = await memberMetric(accessToken, postUrn, "RESHARE");
  let clicks: number | null = null;
  try {
    clicks = await memberMetric(accessToken, postUrn, "LINK_CLICKS");
  } catch (err) {
    if (!(err instanceof LinkedInApiError) || err.rateLimited || err.status === 401) throw err;
  }
  return { impressions, reactions, comments, reshares, clicks };
}

/** The statistics in an organizationalEntityShareStatistics reply, by post URN. Posts LinkedIn leaves out have no activity. */
export function parseOrganisationStatistics(data: unknown, requested: string[]): Map<string, PostFigures> {
  const out = new Map<string, PostFigures>();
  const elements = (data as { elements?: Array<Record<string, unknown>> } | null)?.elements;
  for (const element of Array.isArray(elements) ? elements : []) {
    const urn = (element.share || element.ugcPost) as string | undefined;
    const stats = element.totalShareStatistics as Record<string, unknown> | undefined;
    if (!urn || !stats) continue;
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    out.set(urn, { impressions: n(stats.impressionCount), reactions: n(stats.likeCount), comments: n(stats.commentCount), reshares: n(stats.shareCount), clicks: n(stats.clickCount) });
  }
  for (const urn of requested) {
    if (!out.has(urn)) out.set(urn, { impressions: 0, reactions: 0, comments: 0, reshares: 0, clicks: 0 });
  }
  return out;
}

export const ORGANISATION_STATS_BATCH = 20;

/** Lifetime figures for a page's posts, up to ORGANISATION_STATS_BATCH per call (rw_organization_admin). */
export async function fetchOrganisationPostFigures(accessToken: string, organisationUrn: string, postUrns: string[]): Promise<Map<string, PostFigures>> {
  const out = new Map<string, PostFigures>();
  for (let i = 0; i < postUrns.length; i += ORGANISATION_STATS_BATCH) {
    const batch = postUrns.slice(i, i + ORGANISATION_STATS_BATCH);
    const shares = batch.filter((u) => !u.startsWith("urn:li:ugcPost:"));
    const ugcPosts = batch.filter((u) => u.startsWith("urn:li:ugcPost:"));
    const params = [`q=organizationalEntity`, `organizationalEntity=${encodeURIComponent(organisationUrn)}`];
    if (shares.length) params.push(`shares=List(${shares.map(encodeURIComponent).join(",")})`);
    if (ugcPosts.length) params.push(`ugcPosts=List(${ugcPosts.map(encodeURIComponent).join(",")})`);
    const data = await get(accessToken, `/rest/organizationalEntityShareStatistics?${params.join("&")}`);
    for (const [urn, figures] of parseOrganisationStatistics(data, batch)) out.set(urn, figures);
  }
  return out;
}

// ============================================================
// Feed-level figures: a member's daily totals and followers, a page's followers and views
// ============================================================

export type DateParts = { year: number; month: number; day: number };
export type DailyPoint = { date: string; value: number };
export type MemberDailyMetric = "IMPRESSION" | "REACTION" | "COMMENT" | "RESHARE";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const pad = (n: number) => String(n).padStart(2, "0");
const elementsOf = (data: unknown): Array<Record<string, unknown>> => {
  const elements = (data as { elements?: unknown } | null)?.elements;
  return Array.isArray(elements) ? (elements as Array<Record<string, unknown>>) : [];
};

function datePartsToIso(parts: unknown): string | null {
  const p = parts as Partial<DateParts> | null | undefined;
  if (!p || num(p.year) === null || num(p.month) === null || num(p.day) === null) return null;
  return `${p.year}-${pad(p.month as number)}-${pad(p.day as number)}`;
}

function msToIsoDay(ms: unknown): string | null {
  const n = num(ms);
  return n === null ? null : new Date(n).toISOString().slice(0, 10);
}

/** A DateParts as the Rest.li form LinkedIn expects: (year:2026,month:11,day:7). */
const restliDate = (d: DateParts) => `(year:${d.year},month:${d.month},day:${d.day})`;

/**
 * A memberCreatorPostAnalytics q=me reply with DAILY aggregation, as one point
 * per day (the day the interval starts). A point with no count or no start date
 * is dropped: a missing day stays missing, it is never read as zero.
 */
export function parseMemberDailySeries(data: unknown): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (const e of elementsOf(data)) {
    const value = num(e.count);
    const date = datePartsToIso((e.dateRange as { start?: unknown } | undefined)?.start);
    if (value !== null && date) out.push({ date, value });
  }
  return out;
}

/** The lifetime follower count in a memberFollowersCount q=me reply; null when LinkedIn returns none. */
export function parseMemberFollowerTotal(data: unknown): number | null {
  return num(elementsOf(data)[0]?.memberFollowersCount);
}

/** Daily organic and paid follower gains (null when LinkedIn leaves one out) from organizationalEntityFollowerStatistics with timeIntervals. */
export function parseOrganisationFollowerGains(data: unknown): Array<{ date: string; organic: number | null; paid: number | null }> {
  const out: Array<{ date: string; organic: number | null; paid: number | null }> = [];
  for (const e of elementsOf(data)) {
    const date = msToIsoDay((e.timeRange as { start?: unknown } | undefined)?.start);
    const gains = e.followerGains as { organicFollowerGain?: unknown; paidFollowerGain?: unknown } | undefined;
    if (!date || !gains) continue;
    out.push({ date, organic: num(gains.organicFollowerGain), paid: num(gains.paidFollowerGain) });
  }
  return out;
}

/** Daily all-page views from organizationPageStatistics with timeIntervals. An interval with no allPageViews is dropped. */
export function parseOrganisationPageViews(data: unknown): Array<{ date: string; views: number }> {
  const out: Array<{ date: string; views: number }> = [];
  for (const e of elementsOf(data)) {
    const date = msToIsoDay((e.timeRange as { start?: unknown } | undefined)?.start);
    const views = num((e.totalPageStatistics as { views?: { allPageViews?: { pageViews?: unknown } } } | undefined)?.views?.allPageViews?.pageViews);
    if (date && views !== null) out.push({ date, views });
  }
  return out;
}

/** The follower total in a networkSizes reply. */
export function parseNetworkSize(data: unknown): number | null {
  return num((data as { firstDegreeSize?: unknown } | null)?.firstDegreeSize);
}

/** Most pages one list call may follow. 28 daily points are 3 pages at LinkedIn's sample size of 10. */
export const MAX_FEED_PAGES = 10;

/** Called before every HTTP request a feed fetcher makes, so the caller can count and pace them. followUp is true for pages after the first. */
export type RequestHook = (info: { followUp: boolean }) => void | Promise<void>;

const pageSummary = (pagings: unknown[]) => pagings.map((p) => JSON.stringify(p ?? null)).join(" ");
const pagingError = (path: string, why: string, elements: number, pagings: unknown[]) =>
  new Error(`paging not honoured for ${path.split("?")[0]}: ${why} (${elements} elements, ${pagings.length} page${pagings.length === 1 ? "" : "s"}, paging ${pageSummary(pagings)})`);

const pointKey = (e: Record<string, unknown>) =>
  JSON.stringify((e.dateRange as { start?: unknown } | undefined)?.start ?? (e.timeRange as { start?: unknown } | undefined)?.start ?? e);

/** Page size asked of the time-interval finders. LinkedIn defaults to 10, which is fewer than 28 days. */
export const INTERVAL_PAGE_SIZE = 100;

/**
 * A list reply with every page followed. The next page starts after the
 * elements already read and keeps the reply's own page size. It continues while
 * the reply's total says more exist, or, with no total, while a page comes back
 * full. LinkedIn's docs show paging only in the response, so the request is
 * checked, not trusted: a page that echoes a different start, or a series with
 * a repeated day, throws "paging not honoured" and nothing is kept.
 * With `pageSize`, the first request asks for start=0 and count=pageSize, and a
 * reply capped at its own smaller count throws "count not honoured" instead of
 * being taken for the whole series.
 * Past MAX_FEED_PAGES it throws, so a partial series is never stored as whole.
 */
async function getAllPages(accessToken: string, path: string, onRequest?: RequestHook, pageSize?: number): Promise<{ elements: Array<Record<string, unknown>> }> {
  const elements: Array<Record<string, unknown>> = [];
  const pagings: unknown[] = [];
  let query = pageSize ? `&start=0&count=${pageSize}` : "";
  let requestedStart = 0;
  for (let page = 0; page < MAX_FEED_PAGES; page++) {
    await onRequest?.({ followUp: page > 0 });
    const data = await get(accessToken, `${path}${query}`) as { elements?: unknown; paging?: { count?: unknown; start?: unknown; total?: unknown } } | null;
    pagings.push(data?.paging ?? null);
    const echoed = num(data?.paging?.start);
    if (echoed !== null && echoed !== requestedStart) throw pagingError(path, `asked for start ${requestedStart}, got ${echoed}`, elements.length, pagings);
    const got = elementsOf(data);
    elements.push(...got);
    const seen = new Set<string>();
    for (const e of elements) {
      const key = pointKey(e);
      if (seen.has(key)) throw pagingError(path, `a day came back more than once, first repeated key ${key}`, elements.length, pagings);
      seen.add(key);
    }
    const size = num(data?.paging?.count);
    const total = num(data?.paging?.total);
    if (pageSize && size !== null && size < pageSize && got.length >= size && (total === null || elements.length < total) && got.length > 0) {
      throw new Error(`count not honoured for ${path.split("?")[0]}: asked for ${pageSize}, LinkedIn capped the reply at ${size} (${elements.length} elements, ${pagings.length} page${pagings.length === 1 ? "" : "s"}, paging ${pageSummary(pagings)})`);
    }
    const step = pageSize ?? size;
    const more = got.length > 0 && (total !== null ? elements.length < total : step !== null && got.length >= step);
    if (!more) return { elements };
    requestedStart = elements.length;
    query = `&start=${requestedStart}&count=${step ?? got.length}`;
  }
  throw new Error(`LinkedIn paging did not end within ${MAX_FEED_PAGES} pages for ${path.split("?")[0]}`);
}

/** One metric of the member's daily totals across all their posts (r_member_postAnalytics). `end` is exclusive. */
export async function fetchMemberDailySeries(accessToken: string, metric: MemberDailyMetric, start: DateParts, end: DateParts, onRequest?: RequestHook): Promise<DailyPoint[]> {
  const path = `/rest/memberCreatorPostAnalytics?q=me&queryType=${metric}&aggregation=DAILY&dateRange=(start:${restliDate(start)},end:${restliDate(end)})`;
  return parseMemberDailySeries(await getAllPages(accessToken, path, onRequest));
}

/** The member's lifetime follower count (r_member_profileAnalytics). */
export async function fetchMemberFollowerTotal(accessToken: string, onRequest?: RequestHook): Promise<number | null> {
  await onRequest?.({ followUp: false });
  return parseMemberFollowerTotal(await get(accessToken, "/rest/memberFollowersCount?q=me"));
}

const timeIntervals = (startMs: number, endMs: number) => `timeIntervals=(timeRange:(start:${startMs},end:${endMs}),timeGranularityType:DAY)`;

/** A page's daily follower gains (rw_organization_admin). LinkedIn serves 12 months, up to 2 days before the request. */
export async function fetchOrganisationFollowerGains(accessToken: string, organisationUrn: string, startMs: number, endMs: number, onRequest?: RequestHook) {
  const path = `/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(organisationUrn)}&${timeIntervals(startMs, endMs)}`;
  return parseOrganisationFollowerGains(await getAllPages(accessToken, path, onRequest, INTERVAL_PAGE_SIZE));
}

/** A page's daily page views (rw_organization_admin). */
export async function fetchOrganisationPageViews(accessToken: string, organisationUrn: string, startMs: number, endMs: number, onRequest?: RequestHook) {
  const path = `/rest/organizationPageStatistics?q=organization&organization=${encodeURIComponent(organisationUrn)}&${timeIntervals(startMs, endMs)}`;
  return parseOrganisationPageViews(await getAllPages(accessToken, path, onRequest, INTERVAL_PAGE_SIZE));
}

/** A page's total followers today (networkSizes, rw_organization_admin). */
export async function fetchOrganisationFollowerTotal(accessToken: string, organisationUrn: string, onRequest?: RequestHook): Promise<number | null> {
  const query = "?edgeType=COMPANY_FOLLOWED_BY_MEMBER";
  // Rest.li 2.0 wants the URN percent-encoded in a path key; the sample in LinkedIn's docs shows it bare, so a 400 is retried once that way.
  await onRequest?.({ followUp: false });
  try {
    return parseNetworkSize(await get(accessToken, `/rest/networkSizes/${encodeURIComponent(organisationUrn)}${query}`));
  } catch (encodedErr) {
    if (!(encodedErr instanceof LinkedInApiError) || encodedErr.status !== 400) throw encodedErr;
    await onRequest?.({ followUp: true });
    try {
      return parseNetworkSize(await get(accessToken, `/rest/networkSizes/${organisationUrn}${query}`));
    } catch (bareErr) {
      if (!(bareErr instanceof LinkedInApiError) || bareErr.status !== 400) throw bareErr;
      throw new LinkedInApiError(`networkSizes: URN encoded gave HTTP 400 (${encodedErr.message}); URN unencoded gave HTTP 400 (${bareErr.message})`, 400);
    }
  }
}

/**
 * The author's published posts, newest first, from /rest/posts?q=author. A
 * member's posts need r_member_social; a page's posts need r_organization_social.
 * Stops at `maxPosts` or at the first post older than `since`; `newestPublishedAt`
 * is the newest published post LinkedIn returned, whatever its age.
 */
export async function listAuthorPosts(accessToken: string, authorUrn: string, { since, maxPosts = 50 }: { since: Date; maxPosts?: number }): Promise<PostListing> {
  const posts: ListedPost[] = [];
  let newest: number | null = null;
  for (let start = 0; start < 200; start += 50) {
    const data = await get(accessToken, `/rest/posts?author=${encodeURIComponent(authorUrn)}&q=author&count=50&start=${start}&sortBy=CREATED`, true) as { elements?: Array<Record<string, unknown>> };
    const elements = Array.isArray(data?.elements) ? data.elements : [];
    for (const e of elements) {
      const urn = typeof e.id === "string" ? e.id : "";
      if (!urn || e.lifecycleState !== "PUBLISHED") continue;
      const ms = typeof e.publishedAt === "number" ? e.publishedAt : typeof e.createdAt === "number" ? e.createdAt : null;
      if (ms !== null && (newest === null || ms > newest)) newest = ms;
      if (ms !== null && ms < since.getTime()) return { posts, newestPublishedAt: iso(newest), reachedEnd: false };
      posts.push({ urn, publishedAt: ms === null ? null : new Date(ms).toISOString() });
      if (posts.length >= maxPosts) return { posts, newestPublishedAt: iso(newest), reachedEnd: false };
    }
    if (elements.length < 50) return { posts, newestPublishedAt: iso(newest), reachedEnd: true };
  }
  return { posts, newestPublishedAt: iso(newest), reachedEnd: false };
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

/**
 * Whether a post URN still exists on LinkedIn, read with the account's own
 * token. "missing" only for a 404 or a post that is no longer published;
 * anything else (no permission, rate limit, a LinkedIn outage) is "unknown",
 * so a token that cannot read posts never raises a false alarm.
 */
export async function linkedInPostStatus(accessToken: string, postUrn: string): Promise<"live" | "missing" | "unknown"> {
  try {
    const data = (await get(accessToken, `/rest/posts/${encodeURIComponent(postUrn)}`)) as { lifecycleState?: string } | null;
    if (data?.lifecycleState && data.lifecycleState !== "PUBLISHED") return "missing";
    return "live";
  } catch (error) {
    return error instanceof LinkedInApiError && error.status === 404 ? "missing" : "unknown";
  }
}
