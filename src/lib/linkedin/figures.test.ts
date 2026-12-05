import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "@/test/fake-supabase";
import { PUBLISHER_SCOPES } from "./app";

vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => v.replace(/^enc:/, "") }));

import { FEED_WINDOW_DAYS, FRESH_DAYS, HORIZON_DAYS, analyticsRow, dayOfWeek, dueForReading, engagementRate, feedWindow, isExcludedPage, pickFeedAccounts, runFeedFigures, runLinkedInFigures } from "./figures";

const COMPANY = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-11-27T04:00:00Z"); // a Friday
const MONDAY = new Date("2026-11-30T04:00:00Z");
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const daysAgo = (n: number, from = NOW) => new Date(from.getTime() - n * 86_400_000).toISOString();

afterEach(() => { vi.unstubAllGlobals(); });

describe("figures rules", () => {
  it("works out the engagement rate from the figures, capped to the column", () => {
    expect(engagementRate({ impressions: 1000, reactions: 30, comments: 5, reshares: 3, clicks: 12 })).toBe(5);
    expect(engagementRate({ impressions: 0, reactions: 3, comments: 0, reshares: 0, clicks: null })).toBe(0);
    expect(engagementRate({ impressions: 1, reactions: 50000, comments: 0, reshares: 0, clicks: 0 })).toBe(999.99);
  });

  it("names the weekday a post went out", () => {
    expect(dayOfWeek("2026-11-27T10:00:00Z")).toBe("Friday");
    expect(dayOfWeek(null)).toBeNull();
  });

  it("reads fresh posts every run and older ones only on Mondays, nothing past the horizon", () => {
    expect(dueForReading(daysAgo(FRESH_DAYS - 1), NOW)).toBe(true);
    expect(dueForReading(daysAgo(30), NOW)).toBe(false);
    expect(dueForReading(daysAgo(30, MONDAY), MONDAY)).toBe(true);
    expect(dueForReading(daysAgo(HORIZON_DAYS + 5, MONDAY), MONDAY)).toBe(false);
    expect(dueForReading(null, NOW)).toBe(true);
  });

  it("builds a row that stores a post with no portal job or piece, and keeps links it knows", () => {
    const f = { impressions: 100, reactions: 4, comments: 1, reshares: 0, clicks: null };
    const outside = analyticsRow(COMPANY, { urn: "urn:li:share:1", publishedAt: "2026-11-24T09:00:00Z" }, f, NOW, 1);
    expect(outside).toMatchObject({ company_id: COMPANY, platform: "linkedin", external_post_id: "urn:li:share:1", impressions: 100, likes: 4, comments: 1, shares: 0, clicks: 0, day_of_week: "Tuesday", posted_at: "2026-11-24T09:00:00Z", poll_count: 1 });
    expect(outside).not.toHaveProperty("publishing_job_id");
    expect(outside).not.toHaveProperty("content_piece_id");
    const portal = analyticsRow(COMPANY, { urn: "urn:li:share:2", publishedAt: null, publishingJobId: "job-1", contentPieceId: "piece-1", postType: "story" }, f, NOW, 2);
    expect(portal).toMatchObject({ publishing_job_id: "job-1", content_piece_id: "piece-1", post_type: "story", poll_count: 2 });
  });

  // Ops reads these columns of post_analytics for its linkedin-metrics source
  // (current_items in the portal's ops_connector_export). A row that carries
  // them all is what makes Ops report examined and updated counts above zero.
  it("fills every column the Ops linkedin-metrics export reads", () => {
    const row = analyticsRow(COMPANY, { urn: "urn:li:share:3", publishedAt: "2026-11-24T09:00:00Z" }, { impressions: 9, reactions: 1, comments: 0, reshares: 0, clicks: 2 }, NOW, 1);
    for (const column of ["company_id", "platform", "external_post_id", "impressions", "likes", "comments", "shares", "clicks", "engagement_rate", "day_of_week", "posted_at", "last_polled_at", "poll_count"]) {
      expect(row, column).toHaveProperty(column);
    }
  });
});

function account(over: Record<string, unknown> = {}) {
  return { id: "acc-1", company_id: COMPANY, platform: "linkedin_personal", account_id: "abc123", access_token_encrypted: "enc:tok", token_expires_at: "2027-01-01T00:00:00Z", platform_metadata: { scope: PUBLISHER_SCOPES }, ...over };
}

describe("runLinkedInFigures", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async (url: string) => json({ elements: [{ count: url.includes("IMPRESSION") ? 500 : 7 }] }));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => { vi.useRealTimers(); });

  it("reads a member's portal post, stores it linked to its job, and counts it written", async () => {
    const db = fakeSupabase({
      company_social_accounts: { data: [account()] },
      companies: { data: [{ id: COMPANY, post_pack: "b2b" }] },
      publishing_jobs: { data: [{ id: "job-1", content_piece_id: "piece-1", external_id: "urn:li:share:99", published_at: daysAgo(2), content_pieces: { post_type: "story", content_type: "post" } }] },
      post_analytics: { data: [] },
    });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary).toMatchObject({ accounts: 1, posts: 1, written: 1, unchanged: 0, errors: 0, rateLimited: false });
    const upsert = db.calls.find((c) => c.table === "post_analytics" && c.method === "upsert")!;
    expect(upsert.args[0]).toMatchObject({ external_post_id: "urn:li:share:99", publishing_job_id: "job-1", content_piece_id: "piece-1", post_type: "story", impressions: 500, likes: 7, poll_count: 1 });
    expect(upsert.args[1]).toEqual({ onConflict: "platform,external_post_id" });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("does not rewrite a post whose figures have not moved", async () => {
    const db = fakeSupabase({
      company_social_accounts: { data: [account()] },
      companies: { data: [{ id: COMPANY, post_pack: "b2b" }] },
      publishing_jobs: { data: [{ id: "job-1", content_piece_id: "piece-1", external_id: "urn:li:share:99", published_at: daysAgo(2), content_pieces: null }] },
      post_analytics: { data: [{ external_post_id: "urn:li:share:99", impressions: 500, likes: 7, comments: 7, shares: 7, clicks: 7, poll_count: 3, publishing_job_id: "job-1", content_piece_id: "piece-1" }] },
    });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary).toMatchObject({ written: 0, unchanged: 1 });
    expect(db.calls.some((c) => c.method === "upsert")).toBe(false);
  });

  it("finds a page's posts published outside the portal and reads them in one statistics call", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/rest/posts?")) return json({ elements: [{ id: "urn:li:share:555", lifecycleState: "PUBLISHED", publishedAt: Date.parse(daysAgo(1)) }] });
      return json({ elements: [{ share: "urn:li:share:555", totalShareStatistics: { impressionCount: 900, likeCount: 12, commentCount: 2, shareCount: 1, clickCount: 30 } }] });
    });
    const db = fakeSupabase({
      company_social_accounts: { data: [account({ id: "page-1", platform: "linkedin_company", account_id: "2414183" })] },
      companies: { data: [{ id: COMPANY, post_pack: "b2b" }] },
      publishing_jobs: { data: [] },
      post_analytics: { data: [] },
    });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary).toMatchObject({ accounts: 1, posts: 1, written: 1 });
    const upsert = db.calls.find((c) => c.method === "upsert")!;
    expect(upsert.args[0]).toMatchObject({ external_post_id: "urn:li:share:555", impressions: 900, likes: 12, clicks: 30 });
    expect(upsert.args[0]).not.toHaveProperty("publishing_job_id");
    expect(String(fetchMock.mock.calls[0][0])).toContain("author=urn%3Ali%3Aorganization%3A2414183");
  });

  it("says why a page returned nothing: the listing worked and the newest post is old", async () => {
    fetchMock.mockImplementation(async () => json({ elements: [{ id: "urn:li:share:1", lifecycleState: "PUBLISHED", publishedAt: Date.parse("2026-08-07T12:00:00Z") }] }));
    const db = fakeSupabase({
      company_social_accounts: (calls) => ({ data: calls.some((c) => c.method === "eq" && c.args[0] === "is_active" && c.args[1] === false) ? [{ id: "rebus" }] : [account({ id: "page-1", platform: "linkedin_company", account_id: "2414183", account_name: "AGENCY" })] }),
      companies: { data: [{ id: COMPANY, post_pack: "b2b" }] },
      publishing_jobs: { data: [] },
    });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary).toMatchObject({ accounts: 1, posts: 0, inactiveAccounts: 1 });
    expect(summary.perAccount).toEqual([expect.objectContaining({ name: "AGENCY", outcome: "read", listedPosts: 0, newestListedPostAt: "2026-08-07T12:00:00.000Z", due: 0 })]);
    expect(summary.perAccount[0].reason).toMatch(/listing worked .* no posts in the last 90 days \(newest is 2026-08-07\)/);
  });

  it("says a member whose posts cannot be listed read only the portal's own", async () => {
    const db = fakeSupabase({
      company_social_accounts: { data: [account()] },
      companies: { data: [{ id: COMPANY, post_pack: "b2b" }] },
      publishing_jobs: { data: [] },
    });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary.perAccount[0]).toMatchObject({ listedPosts: null, portalPosts: 0 });
    expect(summary.perAccount[0].reason).toMatch(/r_member_social/);
  });

  it("reports a per-account count for a read account", async () => {
    const db = fakeSupabase({
      company_social_accounts: { data: [account({ account_name: "Michael" })] },
      companies: { data: [{ id: COMPANY, post_pack: "b2b" }] },
      publishing_jobs: { data: [{ id: "job-1", content_piece_id: null, external_id: "urn:li:share:99", published_at: daysAgo(2), content_pieces: null }] },
      post_analytics: { data: [] },
    });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary.perAccount[0]).toMatchObject({ name: "Michael", outcome: "read", portalPosts: 1, due: 1, written: 1, unchanged: 0, errors: 0 });
  });

  it("skips a connection that has expired or lacks the figures scopes, and says so", async () => {
    const db = fakeSupabase({
      company_social_accounts: { data: [
        account({ id: "old", token_expires_at: "2026-01-01T00:00:00Z" }),
        account({ id: "narrow", platform_metadata: { scope: "openid profile w_member_social" } }),
      ] },
      companies: { data: [{ id: COMPANY, post_pack: "b2b" }] },
    });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary.accounts).toBe(0);
    expect(summary.skipped.map((s) => s.accountId)).toEqual(["old", "narrow"]);
    expect(summary.perAccount.map((a) => [a.accountId, a.outcome])).toEqual([["old", "skipped"], ["narrow", "skipped"]]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops the whole run at the first rate limit", async () => {
    fetchMock.mockImplementation(async () => json({ message: "limit" }, 429));
    const db = fakeSupabase({
      company_social_accounts: { data: [account(), account({ id: "acc-2", account_id: "zzz" })] },
      companies: { data: [{ id: COMPANY, post_pack: "b2b" }] },
      publishing_jobs: { data: [{ id: "job-1", content_piece_id: null, external_id: "urn:li:share:1", published_at: daysAgo(1), content_pieces: null }] },
      post_analytics: { data: [] },
    });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary.rateLimited).toBe(true);
    expect(summary.errors).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves hospitality companies alone", async () => {
    const db = fakeSupabase({ company_social_accounts: { data: [account()] }, companies: { data: [{ id: COMPANY, post_pack: "hospitality" }] } });
    const summary = await runLinkedInFigures(db.client as never, NOW);
    expect(summary.accounts).toBe(0);
    expect(summary.perAccount[0].reason).toMatch(/hospitality/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("feed-level figures: which accounts count", () => {
  const row = (over: Record<string, unknown> = {}) => ({ id: "r", company_id: COMPANY, platform: "linkedin_company", account_id: "1", account_name: "AGENCY", is_active: true, access_token_encrypted: "enc:t", token_expires_at: "2027-01-01T00:00:00Z", platform_metadata: {}, ...over });

  it("excludes Rebus MedicoLegal whatever its case or spacing", () => {
    expect(isExcludedPage("Rebus MedicoLegal")).toBe(true);
    expect(isExcludedPage("  rebus medicolegal ")).toBe(true);
    expect(isExcludedPage("Rebus Medico-Legal")).toBe(true);
    expect(isExcludedPage("Rebus MedicoLegal Ltd")).toBe(true);
    expect(isExcludedPage("REBUS (Medico Legal)")).toBe(true);
    expect(isExcludedPage("AGENCY")).toBe(false);
    expect(isExcludedPage(null)).toBe(false);
  });

  it("picks AGENCY even when the Rebus row is active and is the only other page", () => {
    const agency = row({ id: "agency", account_id: "1" });
    const rebus = row({ id: "rebus", account_id: "2", account_name: "Rebus MedicoLegal" });
    expect(pickFeedAccounts([rebus, agency, row({ id: "me", platform: "linkedin_personal", account_id: "p", account_name: "Michael" })]).page?.id).toBe("agency");
    expect(pickFeedAccounts([rebus]).page).toBeNull();
  });

  it("still picks AGENCY when Rebus is the row flagged as the default page", () => {
    const rebus = row({ id: "rebus", account_id: "2", account_name: "Rebus MedicoLegal", platform_metadata: { default_page: true } });
    expect(pickFeedAccounts([rebus, row({ id: "agency" })]).page?.id).toBe("agency");
  });

  it("will not count a lone page that is neither flagged nor AGENCY", () => {
    expect(pickFeedAccounts([row({ id: "x", account_name: "Star Linen UK" })]).page).toBeNull();
    expect(pickFeedAccounts([row({ id: "x", account_name: "Star Linen UK", platform_metadata: { default_page: true } })]).page?.id).toBe("x");
    expect(pickFeedAccounts([row({ id: "x", account_name: "AGENCY Bristol" })]).page?.id).toBe("x");
  });

  it("counts no page when two non-excluded pages leave the default unclear", () => {
    const picked = pickFeedAccounts([row({ id: "a" }), row({ id: "b", account_id: "9", account_name: "Another" })]);
    expect(picked.page).toBeNull();
    expect(picked.pageReason).toMatch(/default/i);
  });

  it("counts a member only when the company has exactly one active personal connection", () => {
    const me = row({ id: "me", platform: "linkedin_personal", account_id: "p", account_name: "Michael" });
    expect(pickFeedAccounts([me]).member?.id).toBe("me");
    const two = pickFeedAccounts([me, { ...me, id: "other", account_id: "q" }]);
    expect(two.member).toBeNull();
    expect(two.memberReason).toMatch(/more than one/i);
    expect(pickFeedAccounts([{ ...me, is_active: false }]).member).toBeNull();
  });
});

describe("feed-level figures: the window", () => {
  it("covers the 28 whole UTC days before today, today excluded", () => {
    const w = feedWindow(new Date("2026-12-05T03:30:00Z"));
    expect(FEED_WINDOW_DAYS).toBe(28);
    expect(w.start).toEqual({ year: 2026, month: 11, day: 7 });
    expect(w.end).toEqual({ year: 2026, month: 12, day: 5 });
    expect(w.startMs).toBe(Date.UTC(2026, 10, 7));
    expect(w.endMs).toBe(Date.UTC(2026, 11, 5));
    expect(w.today).toBe("2026-12-05");
    expect(w.followerEndMs).toBe(Date.UTC(2026, 11, 4));
    expect(w.pageStartMs).toBe(Date.UTC(2026, 10, 7) - 1);
    expect(w.pageEndMs).toBe(Date.UTC(2026, 11, 5) - 1);
  });
});

describe("runFeedFigures", () => {
  const FEED_NOW = new Date("2026-12-05T03:30:00Z");
  const point = (day: number, count: number) => ({ count, dateRange: { start: { year: 2026, month: 11, day }, end: { year: 2026, month: 11, day: day + 1 } } });
  const gain = (day: number) => ({ timeRange: { start: Date.UTC(2026, 10, day), end: Date.UTC(2026, 10, day + 1) }, followerGains: { organicFollowerGain: day, paidFollowerGain: 0 } });
  const view = (day: number) => ({ timeRange: { start: Date.UTC(2026, 10, day), end: Date.UTC(2026, 10, day + 1) }, totalPageStatistics: { views: { allPageViews: { pageViews: day * 2 } } } });
  const me = (over: Record<string, unknown> = {}) => account({ id: "me", account_id: "p1", account_name: "Michael", is_active: true, ...over });
  const page = (over: Record<string, unknown> = {}) => account({ id: "agency", platform: "linkedin_company", account_id: "2414183", account_name: "AGENCY", is_active: true, ...over });
  const rebus = () => account({ id: "rebus", platform: "linkedin_company", account_id: "999", account_name: "Rebus MedicoLegal", is_active: true });

  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock = vi.fn(async (url: string) => {
      if (url.includes("memberCreatorPostAnalytics")) return json({ elements: [point(7, 100), point(8, 90)] });
      if (url.includes("memberFollowersCount")) return json({ elements: [{ memberFollowersCount: 4210 }] });
      if (url.includes("networkSizes")) return json({ firstDegreeSize: 3100 });
      if (url.includes("organizationalEntityFollowerStatistics")) return json({ elements: [gain(7), gain(8)] });
      if (url.includes("organizationPageStatistics")) return json({ elements: [view(7), view(8)] });
      return json({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { vi.useRealTimers(); });

  const dbWith = (accounts: unknown[], extra: Record<string, unknown> = {}) => fakeSupabase({
    companies: { data: { id: COMPANY } },
    company_social_accounts: { data: accounts },
    linkedin_feed_daily: { data: null },
    ...extra,
  });

  it("reads Michael and the AGENCY page in eight calls and stores each row with the API call that produced it", async () => {
    const db = dbWith([me(), page(), rebus()]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(fetchMock).toHaveBeenCalledTimes(8);
    expect(summary).toMatchObject({ calls: 8, rateLimited: false, errors: [] });
    const rows = db.calls.filter((c) => c.table === "linkedin_feed_daily" && c.method === "upsert").flatMap((c) => c.args[0] as Array<Record<string, unknown>>);
    expect(rows.every((r) => typeof r.api_call === "string" && (r.api_call as string).length > 0)).toBe(true);
    expect(rows.every((r) => r.company_id === COMPANY)).toBe(true);
    const find = (feed: string, metric: string, date: string) => rows.find((r) => r.feed === feed && r.metric === metric && r.metric_date === date);
    expect(find("member", "impressions", "2026-11-07")).toMatchObject({ value: 100, account_urn: "urn:li:person:p1", api_call: "memberCreatorPostAnalytics q=me queryType=IMPRESSION aggregation=DAILY", social_account_id: "me" });
    expect(find("member", "reactions", "2026-11-08")).toMatchObject({ value: 90, api_call: "memberCreatorPostAnalytics q=me queryType=REACTION aggregation=DAILY" });
    expect(find("member", "followers_total", "2026-12-05")).toMatchObject({ value: 4210, api_call: "memberFollowersCount q=me" });
    expect(find("page", "followers_total", "2026-12-05")).toMatchObject({ value: 3100, account_urn: "urn:li:organization:2414183", api_call: "networkSizes edgeType=COMPANY_FOLLOWED_BY_MEMBER" });
    expect(find("page", "follower_gain_organic", "2026-11-08")).toMatchObject({ value: 8, api_call: "organizationalEntityFollowerStatistics q=organizationalEntity timeGranularityType=DAY" });
    expect(find("page", "page_views", "2026-11-07")).toMatchObject({ value: 14, api_call: "organizationPageStatistics q=organization timeGranularityType=DAY" });
    expect(rows.every((r) => r.account_urn !== "urn:li:organization:999")).toBe(true);
    const upsert = db.calls.find((c) => c.table === "linkedin_feed_daily" && c.method === "upsert")!;
    expect(upsert.args[1]).toEqual({ onConflict: "company_id,account_urn,metric_date,metric" });
  });

  it("never calls LinkedIn for the Rebus MedicoLegal page, even when it is the only page", async () => {
    const db = dbWith([me(), rebus()]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("999"))).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(summary.page).toMatchObject({ outcome: "skipped" });
  });

  it("stores no zero for a day LinkedIn left out", async () => {
    fetchMock.mockImplementation(async (url: string) => (String(url).includes("memberCreatorPostAnalytics") ? json({ elements: [point(7, 100)] }) : json({ elements: [] })));
    const db = dbWith([me()]);
    await runFeedFigures(db.client as never, FEED_NOW);
    const rows = db.calls.filter((c) => c.method === "upsert").flatMap((c) => c.args[0] as Array<Record<string, unknown>>);
    expect(rows.filter((r) => r.metric === "impressions")).toHaveLength(1);
  });

  it("keeps going when one call is refused, and says which", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("memberFollowersCount")) return json({ message: "no" }, 403);
      return json({ elements: [point(7, 5)] });
    });
    const db = dbWith([me()]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(summary.errors).toEqual([expect.stringMatching(/memberFollowersCount.*403/)]);
    expect(summary.rows).toBeGreaterThan(0);
  });

  it("stops at the first rate limit and keeps what it has", async () => {
    let n = 0;
    fetchMock.mockImplementation(async () => (++n === 3 ? json({ message: "limit" }, 429) : json({ elements: [point(7, 5)] })));
    const db = dbWith([me(), page()]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(summary.rateLimited).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("skips an expired or too-narrow connection without calling LinkedIn", async () => {
    const db = dbWith([me({ token_expires_at: "2026-01-01T00:00:00Z" }), page({ platform_metadata: { scope: "w_member_social" } })]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(summary.member.reason).toMatch(/expired/);
    expect(summary.page.reason).toMatch(/scope/);
  });

  it("reports a database failure instead of claiming rows were stored", async () => {
    const db = dbWith([me()], { linkedin_feed_daily: { error: { message: "relation does not exist" } } });
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(summary.rows).toBe(0);
    expect(summary.errors.join(" ")).toMatch(/relation does not exist/);
  });

  it("does nothing when the platform company cannot be found", async () => {
    const db = fakeSupabase({ companies: { data: null } });
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(summary.errors.join(" ")).toMatch(/company/i);
  });

  it("asks for page follower gains up to the last available day, two days before today, and page views with an inclusive end", async () => {
    const db = dbWith([page()]);
    await runFeedFigures(db.client as never, FEED_NOW);
    const gains = String(fetchMock.mock.calls.find(([u]) => String(u).includes("organizationalEntityFollowerStatistics"))![0]);
    expect(gains).toContain(`timeRange:(start:${Date.UTC(2026, 10, 7)},end:${Date.UTC(2026, 11, 4)})`);
    const views = String(fetchMock.mock.calls.find(([u]) => String(u).includes("organizationPageStatistics"))![0]);
    expect(views).toContain(`timeRange:(start:${Date.UTC(2026, 10, 7) - 1},end:${Date.UTC(2026, 11, 5) - 1})`);
  });

  it("puts the failing call's own message in feed.errors", async () => {
    fetchMock.mockImplementation(async (url: string) => (String(url).includes("networkSizes") ? json({ message: "bad edge", serviceErrorCode: 100 }, 400) : json({ elements: [] })));
    const db = dbWith([page()]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(summary.errors.join(" ")).toMatch(/networkSizes[\s\S]*400[\s\S]*bad edge[\s\S]*serviceErrorCode 100/);
  });

  it("stores no row for a follower gain LinkedIn left out", async () => {
    fetchMock.mockImplementation(async (url: string) => (String(url).includes("organizationalEntityFollowerStatistics")
      ? json({ elements: [{ timeRange: { start: Date.UTC(2026, 10, 7) }, followerGains: { organicFollowerGain: 4 } }] })
      : json({ elements: [] })));
    const db = dbWith([page()]);
    await runFeedFigures(db.client as never, FEED_NOW);
    const rows = db.calls.filter((c) => c.method === "upsert").flatMap((c) => c.args[0] as Array<Record<string, unknown>>);
    expect(rows.filter((r) => r.metric === "follower_gain_organic")).toHaveLength(1);
    expect(rows.filter((r) => r.metric === "follower_gain_paid")).toHaveLength(0);
  });

  it("never calls a Rebus page whatever its spelling, even when it is flagged the default", async () => {
    for (const name of ["Rebus Medico-Legal", "Rebus MedicoLegal Ltd"]) {
      fetchMock.mockClear();
      const db = dbWith([page({ id: "reb", account_id: "999", account_name: name, platform_metadata: { default_page: true } })]);
      await runFeedFigures(db.client as never, FEED_NOW);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("stores nothing for a series that repeats a day, rather than letting de-duplication hide it", async () => {
    fetchMock.mockImplementation(async (url: string) => (String(url).includes("queryType=IMPRESSION") ? json({ elements: [point(7, 1), point(7, 2)] }) : json({ elements: [] })));
    const db = dbWith([me()]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    const rows = db.calls.filter((c) => c.method === "upsert").flatMap((c) => c.args[0] as Array<Record<string, unknown>>);
    expect(rows.filter((r) => r.metric === "impressions")).toHaveLength(0);
    expect(summary.errors.join(" ")).toMatch(/paging not honoured/);
  });

  it("keeps storing later chunks when one chunk fails, and reports the failure", async () => {
    const many = Array.from({ length: 28 }, (_, i) => ({ count: i, dateRange: { start: { year: 2026, month: 11, day: i + 1 } } }));
    fetchMock.mockImplementation(async (url: string) => (String(url).includes("memberCreatorPostAnalytics") ? json({ elements: many }) : json({ elements: [] })));
    let n = 0;
    const db = dbWith([me()], { linkedin_feed_daily: () => (++n === 1 ? { error: { message: "chunk failed" } } : { data: null }) });
    const summary = await runFeedFigures(db.client as never, FEED_NOW, 50);
    expect(db.calls.filter((c) => c.method === "upsert").length).toBeGreaterThan(1);
    expect(summary.errors.join(" ")).toMatch(/chunk failed/);
    expect(summary.rows).toBe(112 - 50);
  });

  it("counts every HTTP request, pages included, and pauses between pages", async () => {
    const day = (d: number) => ({ count: d, dateRange: { start: { year: 2026, month: 11, day: d } } });
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("memberCreatorPostAnalytics") && String(url).includes("queryType=IMPRESSION")) {
        return String(url).includes("start=") ? json({ elements: [day(9)], paging: { count: 2, start: 2, total: 3 } }) : json({ elements: [day(7), day(8)], paging: { count: 2, start: 0, total: 3 } });
      }
      return json({ elements: [] });
    });
    const timers = vi.spyOn(globalThis, "setTimeout");
    const db = dbWith([me()]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    const pauses = timers.mock.calls.filter(([, ms]) => ms === 250).length;
    timers.mockRestore();
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(summary.calls).toBe(6);
    expect(pauses).toBe(6);
    const rows = db.calls.filter((c) => c.method === "upsert").flatMap((c) => c.args[0] as Array<Record<string, unknown>>);
    expect(rows.filter((r) => r.metric === "impressions")).toHaveLength(3);
  });

  it("stores nothing for a series whose paging is not honoured, and names the failure", async () => {
    const day = (d: number) => ({ count: d, dateRange: { start: { year: 2026, month: 11, day: d } } });
    fetchMock.mockImplementation(async (url: string) => (String(url).includes("queryType=IMPRESSION") ? json({ elements: [day(7), day(8)], paging: { count: 2, start: 0, total: 4 } }) : json({ elements: [day(7)] })));
    const db = dbWith([me()]);
    const summary = await runFeedFigures(db.client as never, FEED_NOW);
    expect(summary.errors.join(" ")).toMatch(/paging not honoured/);
    const rows = db.calls.filter((c) => c.method === "upsert").flatMap((c) => c.args[0] as Array<Record<string, unknown>>);
    expect(rows.filter((r) => r.metric === "impressions")).toHaveLength(0);
    expect(rows.filter((r) => r.metric === "reactions")).toHaveLength(1);
  });
});
