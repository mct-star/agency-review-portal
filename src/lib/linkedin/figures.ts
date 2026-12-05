import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt } from "@/lib/crypto";
import { canListMemberPosts, canReadMemberAnalytics, canReadMemberProfile, canReadOrganisationFigures, canReadOrganisationStatistics } from "./app";
import { resolveDefaultPage } from "./default-page";
import {
  LinkedInApiError,
  fetchMemberDailySeries,
  fetchMemberFollowerTotal,
  fetchMemberPostFigures,
  fetchOrganisationFollowerGains,
  fetchOrganisationFollowerTotal,
  fetchOrganisationPageViews,
  fetchOrganisationPostFigures,
  listAuthorPosts,
  type DateParts,
  type DailyPoint,
  type MemberDailyMetric,
  type RequestHook,
  type PostFigures,
  LINKEDIN_API_VERSION,
} from "./analytics";

/**
 * The daily LinkedIn figures job: for each active LinkedIn connection, find the
 * recent posts, read each one's lifetime figures from LinkedIn and store them
 * in post_analytics, which the Ops "linkedin-metrics" export drains.
 *
 * Which posts can be found:
 * - Posts this portal published (publishing_jobs.external_id), always.
 * - Every post by a page (author = the page, r_organization_social), including
 *   those published elsewhere, such as through Metricool.
 * - Every post by a member only when the grant already carries r_member_social,
 *   which LinkedIn restricts to approved apps. Without it, a member's posts
 *   published outside the portal cannot be listed.
 *
 * Staying inside the Development tier allowance (LinkedIn publishes no fixed
 * figure; the app's daily usage shows in the developer portal):
 * - A member's post costs 5 calls (one per metric), a page's posts 1 call per 20.
 * - At most MAX_POSTS_PER_ACCOUNT posts per account per run, newest first.
 * - Posts up to FRESH_DAYS old are read every run; posts up to HORIZON_DAYS old
 *   only on Mondays. Older posts are not read.
 * - Calls run one at a time with a pause, and the first 429 ends the run.
 * - A row is written only when its figures changed, so the Ops export is not
 *   re-queued for posts that have gone quiet.
 */

export const MAX_POSTS_PER_ACCOUNT = 40;
export const FRESH_DAYS = 14;
export const HORIZON_DAYS = 90;
const CALL_PAUSE_MS = 250;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export type KnownPost = {
  urn: string;
  publishedAt: string | null;
  publishingJobId?: string;
  contentPieceId?: string | null;
  postType?: string | null;
};

/** One connection's run, so an empty listing can be told apart from a quiet page or a skipped account. */
export type AccountReport = {
  accountId: string;
  platform: string;
  name: string | null;
  /** read: figures were read (or none were due). skipped: nothing was read, see reason. */
  outcome: "read" | "skipped" | "error";
  /** Posts the portal itself published in the window. */
  portalPosts: number;
  /** Posts LinkedIn's listing returned inside the window (null: the connection cannot list posts). */
  listedPosts: number | null;
  /** Newest post the listing returned, whatever its age (null: none, or no listing). */
  newestListedPostAt: string | null;
  due: number;
  written: number;
  unchanged: number;
  errors: number;
  reason: string;
};

export type FiguresSummary = {
  accounts: number;
  /** LinkedIn connections that are switched off (is_active false) and so not read. */
  inactiveAccounts: number;
  perAccount: AccountReport[];
  posts: number;
  written: number;
  unchanged: number;
  errors: number;
  rateLimited: boolean;
  skipped: Array<{ accountId: string; reason: string }>;
};

/** Reactions, comments, reshares and clicks as a percentage of impressions, to the column's 2 places. */
export function engagementRate(f: PostFigures): number {
  if (f.impressions <= 0) return 0;
  const rate = ((f.reactions + f.comments + f.reshares + (f.clicks ?? 0)) / f.impressions) * 100;
  return Math.min(999.99, Math.round(rate * 100) / 100);
}

export function dayOfWeek(publishedAt: string | null): string | null {
  if (!publishedAt) return null;
  const t = Date.parse(publishedAt);
  return Number.isFinite(t) ? DAYS[new Date(t).getUTCDay()] : null;
}

/** Fresh posts every run, older ones within the horizon on Mondays, nothing beyond. A post with no date is read. */
export function dueForReading(publishedAt: string | null, now: Date): boolean {
  if (!publishedAt) return true;
  const age = (now.getTime() - Date.parse(publishedAt)) / DAY_MS;
  if (!Number.isFinite(age)) return true;
  if (age <= FRESH_DAYS) return true;
  return age <= HORIZON_DAYS && now.getUTCDay() === 1;
}

/** The row to write for one post: only the columns it knows, so a re-read never blanks a link it has already stored. */
export function analyticsRow(companyId: string, post: KnownPost, f: PostFigures, now: Date, pollCount: number) {
  return {
    company_id: companyId,
    platform: "linkedin",
    external_post_id: post.urn,
    impressions: f.impressions,
    likes: f.reactions,
    comments: f.comments,
    shares: f.reshares,
    clicks: f.clicks ?? 0,
    engagement_rate: engagementRate(f),
    day_of_week: dayOfWeek(post.publishedAt),
    posted_at: post.publishedAt,
    last_polled_at: now.toISOString(),
    poll_count: pollCount,
    ...(post.publishingJobId ? { publishing_job_id: post.publishingJobId } : {}),
    ...(post.contentPieceId ? { content_piece_id: post.contentPieceId } : {}),
    ...(post.postType ? { post_type: post.postType } : {}),
  };
}

type StoredRow = { external_post_id: string; impressions: number | null; likes: number | null; comments: number | null; shares: number | null; clicks: number | null; poll_count: number | null; publishing_job_id: string | null; content_piece_id: string | null };

function unchanged(row: StoredRow | undefined, f: PostFigures, post: KnownPost): boolean {
  if (!row) return false;
  const sameFigures = row.impressions === f.impressions && row.likes === f.reactions && row.comments === f.comments
    && row.shares === f.reshares && row.clicks === (f.clicks ?? 0);
  const learnsLink = (!!post.publishingJobId && !row.publishing_job_id) || (!!post.contentPieceId && !row.content_piece_id);
  return sameFigures && !learnsLink;
}

/** Why nothing was due for an account, in words that tell a quiet page from a listing that cannot see its posts. */
function emptyReason(canList: boolean, isPage: boolean, report: AccountReport, portalPosts: number): string {
  if (!canList) return portalPosts === 0
    ? "no posts due: LinkedIn will not list a member's own posts for this connection (r_member_social), and the portal published none in the last 90 days"
    : `no posts due: the ${portalPosts} portal post${portalPosts === 1 ? "" : "s"} are outside the reading window`;
  if (report.newestListedPostAt) return `listing worked and the ${isPage ? "page" : "member"} has no posts in the last ${HORIZON_DAYS} days (newest is ${report.newestListedPostAt.slice(0, 10)})`;
  return `listing worked but LinkedIn returned no published posts for this ${isPage ? "page" : "member"}`;
}

type Account = { id: string; company_id: string; platform: string; account_id: string; account_name?: string | null; access_token_encrypted: string | null; token_expires_at: string | null; platform_metadata: Record<string, unknown> | null };

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function knownPosts(supabase: SupabaseClient, account: Account, since: Date): Promise<Map<string, KnownPost>> {
  const posts = new Map<string, KnownPost>();
  const { data: jobs } = await supabase
    .from("publishing_jobs")
    .select("id, content_piece_id, external_id, published_at, content_pieces(post_type, content_type)")
    .eq("company_id", account.company_id)
    .eq("social_account_id", account.id)
    .eq("status", "published")
    .gte("published_at", since.toISOString())
    .not("external_id", "is", null);
  for (const job of (jobs || []) as unknown as Array<{ id: string; content_piece_id: string | null; external_id: string; published_at: string | null; content_pieces: { post_type?: string; content_type?: string } | null }>) {
    if (!job.external_id.startsWith("urn:li:")) continue;
    posts.set(job.external_id, {
      urn: job.external_id,
      publishedAt: job.published_at,
      publishingJobId: job.id,
      contentPieceId: job.content_piece_id,
      postType: job.content_pieces?.post_type || job.content_pieces?.content_type || null,
    });
  }
  return posts;
}

/** Finds, reads and stores the figures for every active LinkedIn connection. */
export async function runLinkedInFigures(supabase: SupabaseClient, now = new Date()): Promise<FiguresSummary> {
  const summary: FiguresSummary = { accounts: 0, inactiveAccounts: 0, perAccount: [], posts: 0, written: 0, unchanged: 0, errors: 0, rateLimited: false, skipped: [] };
  const since = new Date(now.getTime() - HORIZON_DAYS * DAY_MS);

  const { data: accountRows } = await supabase
    .from("company_social_accounts")
    .select("id, company_id, platform, account_id, account_name, access_token_encrypted, token_expires_at, platform_metadata")
    .in("platform", ["linkedin_personal", "linkedin_company"])
    .eq("is_active", true)
    .not("access_token_encrypted", "is", null)
    .order("platform", { ascending: false });
  const accounts = (accountRows || []) as Account[];
  const { data: inactiveRows } = await supabase
    .from("company_social_accounts")
    .select("id")
    .in("platform", ["linkedin_personal", "linkedin_company"])
    .eq("is_active", false)
    .not("access_token_encrypted", "is", null);
  summary.inactiveAccounts = Array.isArray(inactiveRows) ? inactiveRows.length : 0;
  if (!accounts.length) return summary;

  const { data: companyRows } = await supabase.from("companies").select("id, post_pack").in("id", [...new Set(accounts.map((a) => a.company_id))]);
  const hospitality = new Set(((companyRows || []) as Array<{ id: string; post_pack: string | null }>).filter((c) => c.post_pack === "hospitality").map((c) => c.id));

  for (const account of accounts) {
    const report: AccountReport = {
      accountId: account.id, platform: account.platform, name: account.account_name ?? null, outcome: "skipped",
      portalPosts: 0, listedPosts: null, newestListedPostAt: null, due: 0, written: 0, unchanged: 0, errors: 0, reason: "",
    };
    summary.perAccount.push(report);
    if (summary.rateLimited) { report.reason = "not reached, an earlier account hit LinkedIn's rate limit"; continue; }
    if (hospitality.has(account.company_id)) { report.reason = "hospitality company, LinkedIn figures not read"; continue; }
    const scope = typeof account.platform_metadata?.scope === "string" ? account.platform_metadata.scope : "";
    const isPage = account.platform === "linkedin_company";
    const expiry = account.token_expires_at ? Date.parse(account.token_expires_at) : Number.NaN;
    if (!Number.isFinite(expiry) || expiry <= now.getTime()) { report.reason = "token expired, reconnect"; summary.skipped.push({ accountId: account.id, reason: report.reason }); continue; }
    if (isPage ? !canReadOrganisationFigures(scope) : !canReadMemberAnalytics(scope)) { report.reason = "connection lacks the figures scopes, reconnect"; summary.skipped.push({ accountId: account.id, reason: report.reason }); continue; }
    summary.accounts++;
    report.outcome = "read";

    try {
      const accessToken = decrypt(account.access_token_encrypted!);
      const owner = isPage ? `urn:li:organization:${account.account_id}` : `urn:li:person:${account.account_id}`;
      const posts = await knownPosts(supabase, account, since);
      report.portalPosts = posts.size;
      const canList = isPage || canListMemberPosts(scope);
      if (canList) {
        const listing = await listAuthorPosts(accessToken, owner, { since, maxPosts: MAX_POSTS_PER_ACCOUNT });
        report.listedPosts = listing.posts.length;
        report.newestListedPostAt = listing.newestPublishedAt;
        for (const listed of listing.posts) {
          if (!posts.has(listed.urn)) posts.set(listed.urn, { urn: listed.urn, publishedAt: listed.publishedAt });
        }
      }
      const due = [...posts.values()]
        .filter((p) => dueForReading(p.publishedAt, now))
        .sort((a, b) => (Date.parse(b.publishedAt || "") || 0) - (Date.parse(a.publishedAt || "") || 0))
        .slice(0, MAX_POSTS_PER_ACCOUNT);
      report.due = due.length;
      if (!due.length) {
        report.reason = emptyReason(canList, isPage, report, posts.size);
        continue;
      }
      summary.posts += due.length;

      const { data: stored } = await supabase.from("post_analytics").select("external_post_id, impressions, likes, comments, shares, clicks, poll_count, publishing_job_id, content_piece_id")
        .eq("company_id", account.company_id).eq("platform", "linkedin").in("external_post_id", due.map((p) => p.urn));
      const rows = new Map(((stored || []) as StoredRow[]).map((r) => [r.external_post_id, r]));

      const figures = new Map<string, PostFigures>();
      if (isPage) {
        for (const [urn, f] of await fetchOrganisationPostFigures(accessToken, owner, due.map((p) => p.urn))) figures.set(urn, f);
      }

      for (const post of due) {
        try {
          let f = figures.get(post.urn);
          if (!f) {
            f = await fetchMemberPostFigures(accessToken, post.urn);
            await pause(CALL_PAUSE_MS);
          }
          const existing = rows.get(post.urn);
          if (unchanged(existing, f, post)) { summary.unchanged++; report.unchanged++; continue; }
          const { error } = await supabase.from("post_analytics")
            .upsert(analyticsRow(account.company_id, post, f, now, (existing?.poll_count || 0) + 1), { onConflict: "platform,external_post_id" });
          if (error) throw new Error(error.message);
          summary.written++; report.written++;
        } catch (err) {
          if (err instanceof LinkedInApiError && err.rateLimited) { summary.rateLimited = true; report.reason = "LinkedIn rate limit reached, run stopped"; break; }
          summary.errors++; report.errors++;
          console.error(`[LinkedIn figures] post ${post.urn} failed:`, err instanceof Error ? err.message : err);
        }
      }
      if (!report.reason) report.reason = `read ${report.due} post${report.due === 1 ? "" : "s"}: ${report.written} written, ${report.unchanged} unchanged${report.errors ? `, ${report.errors} failed` : ""}`;
    } catch (err) {
      if (err instanceof LinkedInApiError && err.rateLimited) { summary.rateLimited = true; report.reason = "LinkedIn rate limit reached, run stopped"; break; }
      summary.errors++; report.errors++; report.outcome = "error";
      report.reason = err instanceof LinkedInApiError ? `LinkedIn refused the request (HTTP ${err.status})` : "the run failed for this account";
      console.error(`[LinkedIn figures] account ${account.id} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return summary;
}


// ============================================================
// Feed-level figures (analytics job A2)
// ============================================================
//
// Where the post-level job above reads figures post by post, this reads the
// two feeds as a whole, so Michael's hand-posted posts (which LinkedIn will
// not list to this app) still show up in the totals:
// - Michael's profile: daily impressions, reactions, comments and reshares
//   across all his posts (memberCreatorPostAnalytics, q=me, DAILY), and his
//   follower count (memberFollowersCount, r_member_profileAnalytics).
// - The AGENCY page: follower total (networkSizes), daily follower gains
//   (organizationalEntityFollowerStatistics) and daily page views
//   (organizationPageStatistics), all rw_organization_admin.
//
// Only those two accounts are counted. The company's other page, Rebus
// MedicoLegal, is excluded by name and is never called.
//
// Every stored row names the API call that produced it. A day LinkedIn does
// not return is left out, never stored as zero.
//
// Development tier budget: eight calls a run (four daily member metrics, one
// member follower count, three page calls), one run a day. The 28 day window
// costs the same as one day because each call returns the whole range.

export const FEED_WINDOW_DAYS = 28;
/** Name fragments of pages that belong to a different business, matched after dropping case, spaces, hyphens and punctuation. */
export const EXCLUDED_PAGE_NAME_PARTS = ["rebus"];
const squash = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

export type FeedAccount = Account & { is_active?: boolean | null };

export function isExcludedPage(name: string | null | undefined): boolean {
  const squashed = squash(name || "");
  return EXCLUDED_PAGE_NAME_PARTS.some((part) => squashed.includes(part));
}

/**
 * The two accounts the feed figures count, from the platform company's LinkedIn
 * connections. The page is the company's default page after the excluded pages
 * are set aside (so an active Rebus MedicoLegal row can never be chosen, and
 * two remaining pages with no clear default count none). The member is the
 * company's one active personal connection; more than one counts none.
 */
export function pickFeedAccounts(rows: FeedAccount[]): { member: FeedAccount | null; page: FeedAccount | null; memberReason: string; pageReason: string } {
  const members = rows.filter((r) => r.platform === "linkedin_personal" && r.is_active === true && r.access_token_encrypted);
  const pages = rows.filter((r) => r.platform === "linkedin_company" && !isExcludedPage(r.account_name));
  // A positive match: the company's flagged default page, or a page that is itself called AGENCY. A lone unflagged page of another name is not assumed.
  const candidate = resolveDefaultPage(pages) as FeedAccount | null;
  const page = candidate && (candidate.platform_metadata?.default_page === true || squash(candidate.account_name || "").includes("agency")) ? candidate : null;
  return {
    member: members.length === 1 ? members[0] : null,
    memberReason: members.length === 0 ? "no active personal LinkedIn connection" : members.length > 1 ? "more than one active personal connection, so none is counted" : "",
    page: page && page.access_token_encrypted ? page : null,
    pageReason: page ? (page.access_token_encrypted ? "" : "the page connection has no token") : "no AGENCY page found: none is the flagged default or named AGENCY once excluded pages are set aside",
  };
}

const utcDay = (d: Date) => ({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() });

/** The 28 whole UTC days before today. LinkedIn treats the end date as exclusive. */
export function feedWindow(now: Date): { start: DateParts; end: DateParts; startMs: number; endMs: number; followerEndMs: number; pageStartMs: number; pageEndMs: number; today: string } {
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const startMs = todayMs - FEED_WINDOW_DAYS * DAY_MS;
  // Follower gains are served up to two days before the request and the end is exclusive, so they end at yesterday. Page statistics take an exclusive
  // start and an inclusive end, so both move back 1 ms: the oldest day is in and today's partial day is out.
  return { start: utcDay(new Date(startMs)), end: utcDay(new Date(todayMs)), startMs, endMs: todayMs, followerEndMs: todayMs - DAY_MS, pageStartMs: startMs - 1, pageEndMs: todayMs - 1, today: new Date(todayMs).toISOString().slice(0, 10) };
}

export type FeedRow = {
  company_id: string;
  social_account_id: string;
  feed: "member" | "page";
  account_urn: string;
  metric_date: string;
  metric: string;
  value: number;
  api_call: string;
  api_version: string;
  read_at: string;
};

export type FeedAccountReport = { outcome: "read" | "skipped"; reason: string; rows: number };

export type FeedSummary = {
  calls: number;
  rows: number;
  rateLimited: boolean;
  errors: string[];
  member: FeedAccountReport;
  page: FeedAccountReport;
};

const MEMBER_METRICS: Array<{ queryType: MemberDailyMetric; metric: string }> = [
  { queryType: "IMPRESSION", metric: "impressions" },
  { queryType: "REACTION", metric: "reactions" },
  { queryType: "COMMENT", metric: "comments" },
  { queryType: "RESHARE", metric: "reshares" },
];

type Gate = { ok: true } | { ok: false; reason: string };

function connectionGate(account: FeedAccount, now: Date, scopeOk: (scope: string) => boolean): Gate {
  const scope = typeof account.platform_metadata?.scope === "string" ? account.platform_metadata.scope : "";
  const expiry = account.token_expires_at ? Date.parse(account.token_expires_at) : Number.NaN;
  if (!Number.isFinite(expiry) || expiry <= now.getTime()) return { ok: false, reason: "token expired, reconnect" };
  if (!scopeOk(scope)) return { ok: false, reason: "connection lacks the figures scope, reconnect" };
  return { ok: true };
}

const STORE_CHUNK = 200;

/**
 * Reads the member's and the AGENCY page's feed-level figures for the last 28
 * days and stores them in linkedin_feed_daily, one row per account, day and
 * metric, each naming its API call. A refused call is reported and the run goes
 * on; the first rate limit ends it, keeping what was already read.
 */
export async function runFeedFigures(supabase: SupabaseClient, now = new Date(), chunkSize = STORE_CHUNK): Promise<FeedSummary> {
  const summary: FeedSummary = { calls: 0, rows: 0, rateLimited: false, errors: [], member: { outcome: "skipped", reason: "", rows: 0 }, page: { outcome: "skipped", reason: "", rows: 0 } };

  const slug = process.env.PLATFORM_COMPANY_SLUG || "agency-bristol";
  const { data: company } = await supabase.from("companies").select("id").eq("slug", slug).maybeSingle();
  const companyId = (company as { id?: string } | null)?.id;
  if (!companyId) { summary.errors.push(`platform company "${slug}" not found`); return summary; }

  const { data: accountRows } = await supabase
    .from("company_social_accounts")
    .select("id, company_id, platform, account_id, account_name, is_active, access_token_encrypted, token_expires_at, platform_metadata")
    .eq("company_id", companyId)
    .in("platform", ["linkedin_personal", "linkedin_company"]);
  const picked = pickFeedAccounts((accountRows || []) as FeedAccount[]);
  summary.member.reason = picked.memberReason;
  summary.page.reason = picked.pageReason;

  const window = feedWindow(now);
  const readAt = now.toISOString();
  const collected: FeedRow[] = [];
  const makeRow = (account: FeedAccount, feed: "member" | "page", urn: string, date: string, metric: string, value: number, apiCall: string): FeedRow => ({
    company_id: companyId, social_account_id: account.id, feed, account_urn: urn, metric_date: date, metric, value, api_call: apiCall, api_version: LINKEDIN_API_VERSION, read_at: readAt,
  });

  /** Counts one HTTP request, and pauses before a follow-up page (the pause after each call is in attempt). */
  const onRequest: RequestHook = async ({ followUp }) => { summary.calls++; if (followUp) await pause(CALL_PAUSE_MS); };

  /** One LinkedIn call. Returns null when it failed or the run is stopped. */
  async function attempt<T>(label: string, report: FeedAccountReport, fn: () => Promise<T>): Promise<T | null> {
    if (summary.rateLimited) return null;
    try {
      const result = await fn();
      await pause(CALL_PAUSE_MS);
      return result;
    } catch (err) {
      if (err instanceof LinkedInApiError && err.rateLimited) { summary.rateLimited = true; report.reason = "LinkedIn rate limit reached, run stopped"; return null; }
      summary.errors.push(`${label}: ${err instanceof LinkedInApiError ? `HTTP ${err.status}` : err instanceof Error ? err.message : "failed"}`);
      return null;
    }
  }

  const member = picked.member;
  if (member) {
    const gate = connectionGate(member, now, (scope) => canReadMemberAnalytics(scope) || canReadMemberProfile(scope));
    if (!gate.ok) summary.member.reason = gate.reason;
    else {
      summary.member.outcome = "read";
      const urn = `urn:li:person:${member.account_id}`;
      const token = decrypt(member.access_token_encrypted!);
      const scope = String(member.platform_metadata?.scope || "");
      if (canReadMemberAnalytics(scope)) {
        for (const { queryType, metric } of MEMBER_METRICS) {
          const points = await attempt<DailyPoint[]>(`memberCreatorPostAnalytics ${queryType}`, summary.member, () => fetchMemberDailySeries(token, queryType, window.start, window.end, onRequest));
          for (const p of points || []) collected.push(makeRow(member, "member", urn, p.date, metric, p.value, `memberCreatorPostAnalytics q=me queryType=${queryType} aggregation=DAILY`));
        }
      }
      if (canReadMemberProfile(scope)) {
        const total = await attempt("memberFollowersCount", summary.member, () => fetchMemberFollowerTotal(token, onRequest));
        if (total !== null) collected.push(makeRow(member, "member", urn, window.today, "followers_total", total, "memberFollowersCount q=me"));
      }
    }
  }

  const page = picked.page;
  if (page) {
    const gate = connectionGate(page, now, canReadOrganisationStatistics);
    if (!gate.ok) summary.page.reason = gate.reason;
    else {
      summary.page.outcome = "read";
      const urn = `urn:li:organization:${page.account_id}`;
      const token = decrypt(page.access_token_encrypted!);
      const total = await attempt("networkSizes", summary.page, () => fetchOrganisationFollowerTotal(token, urn, onRequest));
      if (total !== null) collected.push(makeRow(page, "page", urn, window.today, "followers_total", total, "networkSizes edgeType=COMPANY_FOLLOWED_BY_MEMBER"));
      const gains = await attempt("organizationalEntityFollowerStatistics", summary.page, () => fetchOrganisationFollowerGains(token, urn, window.startMs, window.followerEndMs, onRequest));
      const gainCall = "organizationalEntityFollowerStatistics q=organizationalEntity timeGranularityType=DAY";
      for (const g of gains || []) {
        if (g.organic !== null) collected.push(makeRow(page, "page", urn, g.date, "follower_gain_organic", g.organic, gainCall));
        if (g.paid !== null) collected.push(makeRow(page, "page", urn, g.date, "follower_gain_paid", g.paid, gainCall));
      }
      const views = await attempt("organizationPageStatistics", summary.page, () => fetchOrganisationPageViews(token, urn, window.pageStartMs, window.pageEndMs, onRequest));
      for (const v of views || []) collected.push(makeRow(page, "page", urn, v.date, "page_views", v.views, "organizationPageStatistics q=organization timeGranularityType=DAY"));
    }
  }

  // One row per conflict key, the last read winning, so a repeated day cannot make a whole upsert fail.
  const byKey = new Map<string, FeedRow>();
  for (const row of collected) byKey.set(`${row.company_id}|${row.account_urn}|${row.metric_date}|${row.metric}`, row);
  const unique = [...byKey.values()];
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const { error } = await supabase.from("linkedin_feed_daily").upsert(chunk, { onConflict: "company_id,account_urn,metric_date,metric" });
    if (error) { summary.errors.push(`storing ${chunk.length} rows failed: ${error.message}`); continue; }
    summary.rows += chunk.length;
    for (const row of chunk) (row.feed === "member" ? summary.member : summary.page).rows++;
  }
  if (summary.member.outcome === "read" && !summary.member.reason) summary.member.reason = `${summary.member.rows} rows stored`;
  if (summary.page.outcome === "read" && !summary.page.reason) summary.page.reason = `${summary.page.rows} rows stored`;
  return summary;
}
