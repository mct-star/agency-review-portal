import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LinkedInApiError, analyticsEntity, LINKEDIN_API_VERSION, MAX_FEED_PAGES, fetchMemberDailySeries, fetchMemberFollowerTotal, fetchMemberPostFigures,
  fetchOrganisationFollowerGains, fetchOrganisationFollowerTotal, fetchOrganisationPageViews, fetchOrganisationPostFigures,
  listAuthorPosts, parseMemberDailySeries, parseMemberFollowerTotal, parseNetworkSize, parseOrganisationFollowerGains,
  parseOrganisationPageViews, parseOrganisationStatistics, sumCounts,
} from "./analytics";

const SHARE = "urn:li:share:7325786486870552578";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const count = (n: number) => json({ elements: [{ count: n, metricType: "X", targetEntity: { share: SHARE } }] });

afterEach(() => { vi.unstubAllGlobals(); });

describe("Member Post Analytics", () => {
  it("names a share or a ugcPost the way the API expects", () => {
    expect(analyticsEntity(SHARE)).toBe("(share:urn%3Ali%3Ashare%3A7325786486870552578)");
    expect(analyticsEntity("urn:li:ugcPost:1")).toBe("(ugc:urn%3Ali%3AugcPost%3A1)");
  });

  it("reads the lifetime total and tolerates an empty reply", () => {
    expect(sumCounts({ elements: [{ count: 41 }] })).toBe(41);
    expect(sumCounts({ elements: [] })).toBe(0);
    expect(sumCounts(null)).toBe(0);
  });

  it("makes one TOTAL call per metric with the version headers and maps them to the figures", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const answers: Record<string, number> = { IMPRESSION: 1200, REACTION: 30, COMMENT: 4, RESHARE: 2, LINK_CLICKS: 9 };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return count(answers[url.match(/queryType=(\w+)/)![1]]);
    }));
    const figures = await fetchMemberPostFigures("tok", SHARE);
    expect(figures).toEqual({ impressions: 1200, reactions: 30, comments: 4, reshares: 2, clicks: 9 });
    expect(calls.map((c) => c.url.match(/queryType=(\w+)/)![1])).toEqual(["IMPRESSION", "REACTION", "COMMENT", "RESHARE", "LINK_CLICKS"]);
    expect(calls[0].url).toBe(`https://api.linkedin.com/rest/memberCreatorPostAnalytics?q=entity&entity=(share:urn%3Ali%3Ashare%3A7325786486870552578)&queryType=IMPRESSION&aggregation=TOTAL`);
    expect(calls[0].headers).toMatchObject({ Authorization: "Bearer tok", "LinkedIn-Version": "202603", "X-Restli-Protocol-Version": "2.0.0" });
  });

  it("leaves clicks null when only LINK_CLICKS is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("LINK_CLICKS") ? json({ message: "no" }, 403) : count(5)));
    expect((await fetchMemberPostFigures("tok", SHARE)).clicks).toBeNull();
  });

  it("raises a rate-limit error that the job can stop on", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "slow down" }, 429)));
    const err = await fetchMemberPostFigures("tok", SHARE).catch((e) => e);
    expect(err).toBeInstanceOf(LinkedInApiError);
    expect(err.rateLimited).toBe(true);
  });
});

describe("page post statistics", () => {
  it("maps totalShareStatistics and gives posts LinkedIn left out zero figures", () => {
    const data = { elements: [{ organizationalEntity: "urn:li:organization:9", share: "urn:li:share:1", totalShareStatistics: { clickCount: 78, commentCount: 24, impressionCount: 5287, likeCount: 14, shareCount: 5 } }] };
    const map = parseOrganisationStatistics(data, ["urn:li:share:1", "urn:li:share:2"]);
    expect(map.get("urn:li:share:1")).toEqual({ impressions: 5287, reactions: 14, comments: 24, reshares: 5, clicks: 78 });
    expect(map.get("urn:li:share:2")).toEqual({ impressions: 0, reactions: 0, comments: 0, reshares: 0, clicks: 0 });
  });

  it("asks for shares and ugcPosts as Rest.li lists, in batches of 20", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { urls.push(url); return json({ elements: [] }); }));
    const posts = Array.from({ length: 21 }, (_, i) => `urn:li:share:${i}`);
    posts.push("urn:li:ugcPost:7");
    const map = await fetchOrganisationPostFigures("tok", "urn:li:organization:9", posts);
    expect(map.size).toBe(22);
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A9&shares=List(urn%3Ali%3Ashare%3A0,");
    expect(urls[1]).toContain("shares=List(urn%3Ali%3Ashare%3A20)&ugcPosts=List(urn%3Ali%3AugcPost%3A7)");
  });
});

describe("listing an author's posts", () => {
  it("returns published posts newest first and stops at the first one older than the cut-off", async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(url);
      return json({ elements: [
        { id: "urn:li:share:1", lifecycleState: "PUBLISHED", publishedAt: now - day },
        { id: "urn:li:share:2", lifecycleState: "DRAFT", publishedAt: now - 2 * day },
        { id: "urn:li:ugcPost:3", lifecycleState: "PUBLISHED", publishedAt: now - 3 * day },
        { id: "urn:li:share:4", lifecycleState: "PUBLISHED", publishedAt: now - 200 * day },
        { id: "urn:li:share:5", lifecycleState: "PUBLISHED", publishedAt: now - 1 },
      ] });
    }));
    const { posts, newestPublishedAt } = await listAuthorPosts("tok", "urn:li:organization:9", { since: new Date(now - 90 * day) });
    expect(newestPublishedAt).toBe(new Date(now - day).toISOString());
    expect(posts.map((p) => p.urn)).toEqual(["urn:li:share:1", "urn:li:ugcPost:3"]);
    expect(posts[0].publishedAt).toBe(new Date(now - day).toISOString());
    expect(urls[0]).toBe("https://api.linkedin.com/rest/posts?author=urn%3Ali%3Aorganization%3A9&q=author&count=50&start=0&sortBy=CREATED");
  });

  it("reports the newest post of any age when everything is outside the window", async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    vi.stubGlobal("fetch", vi.fn(async () => json({ elements: [{ id: "urn:li:share:9", lifecycleState: "PUBLISHED", publishedAt: now - 120 * day }] })));
    const listing = await listAuthorPosts("tok", "urn:li:organization:9", { since: new Date(now - 90 * day) });
    expect(listing.posts).toEqual([]);
    expect(listing.newestPublishedAt).toBe(new Date(now - 120 * day).toISOString());
  });

  it("tells an empty page from a page whose posts are all old", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ elements: [] })));
    const listing = await listAuthorPosts("tok", "urn:li:organization:9", { since: new Date(0) });
    expect(listing).toEqual({ posts: [], newestPublishedAt: null, reachedEnd: true });
  });
});

describe("feed-level figures: parsing", () => {
  it("reads a daily member series by the day each point starts, skipping malformed points", () => {
    const data = { elements: [
      { count: 120, metricType: "IMPRESSION", dateRange: { start: { year: 2026, month: 11, day: 7 }, end: { year: 2026, month: 11, day: 8 } } },
      { count: 0, metricType: "IMPRESSION", dateRange: { start: { year: 2026, month: 12, day: 1 }, end: { year: 2026, month: 12, day: 2 } } },
      { count: "x", dateRange: { start: { year: 2026, month: 11, day: 9 } } },
      { count: 5 },
    ] };
    expect(parseMemberDailySeries(data)).toEqual([{ date: "2026-11-07", value: 120 }, { date: "2026-12-01", value: 0 }]);
    expect(parseMemberDailySeries(null)).toEqual([]);
  });

  it("reads the member's lifetime follower count, and refuses to guess when it is absent", () => {
    expect(parseMemberFollowerTotal({ elements: [{ memberFollowersCount: 4210 }] })).toBe(4210);
    expect(parseMemberFollowerTotal({ elements: [] })).toBeNull();
    expect(parseMemberFollowerTotal({})).toBeNull();
  });

  it("reads the page's daily follower gains by the UTC day each interval starts", () => {
    const start = Date.UTC(2026, 10, 7);
    const data = { elements: [{ timeRange: { start, end: start + 86_400_000 }, followerGains: { organicFollowerGain: 3, paidFollowerGain: 1 } }, { followerGains: { organicFollowerGain: 9 } }] };
    expect(parseOrganisationFollowerGains(data)).toEqual([{ date: "2026-11-07", organic: 3, paid: 1 }]);
  });

  it("leaves an absent gain as null, never zero", () => {
    const start = Date.UTC(2026, 10, 7);
    const data = { elements: [{ timeRange: { start }, followerGains: { organicFollowerGain: 3 } }, { timeRange: { start: start + 86_400_000 }, followerGains: { paidFollowerGain: 2 } }, { timeRange: { start: start + 2 * 86_400_000 }, followerGains: { organicFollowerGain: 0, paidFollowerGain: 0 } }] };
    expect(parseOrganisationFollowerGains(data)).toEqual([
      { date: "2026-11-07", organic: 3, paid: null },
      { date: "2026-11-08", organic: null, paid: 2 },
      { date: "2026-11-09", organic: 0, paid: 0 },
    ]);
  });

  it("reads the page's daily views from allPageViews", () => {
    const start = Date.UTC(2026, 10, 8);
    const data = { elements: [
      { timeRange: { start, end: start + 86_400_000 }, totalPageStatistics: { views: { allPageViews: { pageViews: 14 } } } },
      { timeRange: { start: start + 86_400_000 }, totalPageStatistics: { views: {} } },
    ] };
    expect(parseOrganisationPageViews(data)).toEqual([{ date: "2026-11-08", views: 14 }]);
  });

  it("reads the page's follower total from networkSizes", () => {
    expect(parseNetworkSize({ firstDegreeSize: 3100 })).toBe(3100);
    expect(parseNetworkSize({})).toBeNull();
  });
});

describe("feed-level figures: requests", () => {
  const from = { year: 2026, month: 11, day: 7 };
  const to = { year: 2026, month: 12, day: 5 };
  const stub = (body: unknown, status = 200) => {
    const mock = vi.fn(async (..._args: unknown[]) => json(body, status));
    vi.stubGlobal("fetch", mock);
    return mock;
  };

  it("asks for the member's daily series with q=me, DAILY and the date range", async () => {
    const mock = stub({ elements: [{ count: 8, dateRange: { start: from } }] });
    expect(await fetchMemberDailySeries("tok", "IMPRESSION", from, to)).toEqual([{ date: "2026-11-07", value: 8 }]);
    const [url, init] = mock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.linkedin.com/rest/memberCreatorPostAnalytics?q=me&queryType=IMPRESSION&aggregation=DAILY&dateRange=(start:(year:2026,month:11,day:7),end:(year:2026,month:12,day:5))");
    expect(init.headers).toMatchObject({ Authorization: "Bearer tok", "LinkedIn-Version": "202603", "X-Restli-Protocol-Version": "2.0.0" });
  });

  it("asks for the member's lifetime follower count with q=me", async () => {
    const mock = stub({ elements: [{ memberFollowersCount: 12 }] });
    expect(await fetchMemberFollowerTotal("tok")).toBe(12);
    expect(mock.mock.calls[0][0]).toBe("https://api.linkedin.com/rest/memberFollowersCount?q=me");
  });

  it("asks for a page's daily follower gains and page views with timeIntervals in milliseconds", async () => {
    const mock = stub({ elements: [] });
    await fetchOrganisationFollowerGains("tok", "urn:li:organization:42", 1000, 2000);
    await fetchOrganisationPageViews("tok", "urn:li:organization:42", 1000, 2000);
    expect(mock.mock.calls[0][0]).toBe("https://api.linkedin.com/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=urn%3Ali%3Aorganization%3A42&timeIntervals=(timeRange:(start:1000,end:2000),timeGranularityType:DAY)&start=0&count=100");
    expect(mock.mock.calls[1][0]).toBe("https://api.linkedin.com/rest/organizationPageStatistics?q=organization&organization=urn%3Ali%3Aorganization%3A42&timeIntervals=(timeRange:(start:1000,end:2000),timeGranularityType:DAY)&start=0&count=100");
  });

  it("asks networkSizes for a page's followers", async () => {
    const mock = stub({ firstDegreeSize: 77 });
    expect(await fetchOrganisationFollowerTotal("tok", "urn:li:organization:42")).toBe(77);
    expect(mock.mock.calls[0][0]).toBe("https://api.linkedin.com/rest/networkSizes/urn%3Ali%3Aorganization%3A42?edgeType=COMPANY_FOLLOWED_BY_MEMBER");
  });

  it("sends the same version in the header as the one rows are stamped with", async () => {
    const mock = stub({ elements: [] });
    await fetchMemberFollowerTotal("tok");
    expect((mock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ "LinkedIn-Version": LINKEDIN_API_VERSION });
  });

  it("follows paging when LinkedIn splits a daily series, using the reply's own total", async () => {
    const day = (d: number) => ({ count: d, dateRange: { start: { year: 2026, month: 11, day: d } } });
    const mock = vi.fn(async (url: string) => {
      if (url.includes("start=")) return json({ elements: [day(9)], paging: { count: 2, start: 2, total: 3 } });
      return json({ elements: [day(7), day(8)], paging: { count: 2, start: 0, total: 3 } });
    });
    vi.stubGlobal("fetch", mock);
    expect(await fetchMemberDailySeries("tok", "IMPRESSION", from, to)).toEqual([{ date: "2026-11-07", value: 7 }, { date: "2026-11-08", value: 8 }, { date: "2026-11-09", value: 9 }]);
    expect(mock.mock.calls).toHaveLength(2);
    expect(String(mock.mock.calls[1][0])).toContain("&start=2&count=2");
  });

  it("follows paging with no total while a page comes back full, and stops on a short page", async () => {
    const day = (d: number) => ({ count: d, dateRange: { start: { year: 2026, month: 11, day: d } } });
    const mock = vi.fn(async (url: string) => (url.includes("start=2") ? json({ elements: [day(9)], paging: { count: 2, start: 2 } }) : json({ elements: [day(7), day(8)], paging: { count: 2, start: 0 } })));
    vi.stubGlobal("fetch", mock);
    expect((await fetchMemberDailySeries("tok", "IMPRESSION", from, to)).map((v) => v.date)).toEqual(["2026-11-07", "2026-11-08", "2026-11-09"]);
    expect(mock.mock.calls).toHaveLength(2);
  });

  it("throws 'paging not honoured' when start is ignored and the first page comes back again, with a total", async () => {
    const day = (d: number) => ({ count: d, dateRange: { start: { year: 2026, month: 11, day: d } } });
    const mock = vi.fn(async () => json({ elements: [day(7), day(8)], paging: { count: 2, start: 0, total: 4 } }));
    vi.stubGlobal("fetch", mock);
    await expect(fetchMemberDailySeries("tok", "IMPRESSION", from, to)).rejects.toThrow(/paging not honoured/);
  });

  it("throws 'paging not honoured' when start is ignored and there is no total", async () => {
    const day = (d: number) => ({ count: d, dateRange: { start: { year: 2026, month: 11, day: d } } });
    vi.stubGlobal("fetch", vi.fn(async () => json({ elements: [day(7), day(8)], paging: { count: 2 } })));
    await expect(fetchMemberDailySeries("tok", "IMPRESSION", from, to)).rejects.toThrow(/paging not honoured/);
  });

  it("throws 'paging not honoured' when a page echoes a start other than the one requested", async () => {
    const day = (d: number) => ({ count: d, dateRange: { start: { year: 2026, month: 11, day: d } } });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("start=") ? json({ elements: [day(9)], paging: { count: 2, start: 0, total: 3 } }) : json({ elements: [day(7), day(8)], paging: { count: 2, start: 0, total: 3 } }))));
    await expect(fetchMemberDailySeries("tok", "IMPRESSION", from, to)).rejects.toThrow(/paging not honoured/);
  });

  it("tells the caller before every HTTP request, marking the follow-up pages", async () => {
    const day = (d: number) => ({ count: d, dateRange: { start: { year: 2026, month: 11, day: d } } });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("start=") ? json({ elements: [day(9)], paging: { count: 2, start: 2, total: 3 } }) : json({ elements: [day(7), day(8)], paging: { count: 2, start: 0, total: 3 } }))));
    const seen: boolean[] = [];
    await fetchMemberDailySeries("tok", "IMPRESSION", from, to, ({ followUp }) => { seen.push(followUp); });
    expect(seen).toEqual([false, true]);
    const single: boolean[] = [];
    vi.stubGlobal("fetch", vi.fn(async () => json({ elements: [{ memberFollowersCount: 1 }] })));
    await fetchMemberFollowerTotal("tok", ({ followUp }) => { single.push(followUp); });
    expect(single).toEqual([false]);
  });

  it("fails loudly rather than storing a partial series when paging never ends", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ elements: [{ count: 1, dateRange: { start: from } }, { count: 1, dateRange: { start: from } }], paging: { count: 2, start: 0 } })));
    await expect(fetchMemberDailySeries("tok", "IMPRESSION", from, to)).rejects.toThrow(/paging/i);
    expect(MAX_FEED_PAGES).toBeGreaterThan(1);
  });

  it("retries networkSizes once with the URN unencoded when the encoded path is a 400, and gives up after that", async () => {
    const mock = vi.fn(async (url: string) => (url.includes("%3A") ? json({ message: "bad key" }, 400) : json({ firstDegreeSize: 9 })));
    vi.stubGlobal("fetch", mock);
    expect(await fetchOrganisationFollowerTotal("tok", "urn:li:organization:42")).toBe(9);
    expect(mock.mock.calls.map((c) => String(c[0]))).toEqual([
      "https://api.linkedin.com/rest/networkSizes/urn%3Ali%3Aorganization%3A42?edgeType=COMPANY_FOLLOWED_BY_MEMBER",
      "https://api.linkedin.com/rest/networkSizes/urn:li:organization:42?edgeType=COMPANY_FOLLOWED_BY_MEMBER",
    ]);
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "still bad", serviceErrorCode: 100 }, 400)));
    await expect(fetchOrganisationFollowerTotal("tok", "urn:li:organization:42")).rejects.toThrow(/encoded[\s\S]*400[\s\S]*still bad[\s\S]*unencoded[\s\S]*400/);
  });

  it("does not retry networkSizes on any other status", async () => {
    const mock = vi.fn(async () => json({ message: "no" }, 403));
    vi.stubGlobal("fetch", mock);
    await expect(fetchOrganisationFollowerTotal("tok", "urn:li:organization:42")).rejects.toMatchObject({ status: 403 });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("raises a rate limit as a LinkedInApiError the run can stop on", async () => {
    stub({ message: "limit" }, 429);
    await expect(fetchMemberFollowerTotal("tok")).rejects.toMatchObject({ rateLimited: true });
  });
});

describe("feed-level figures: time-interval finders and diagnostics", () => {
  const day = (d: number) => ({ timeRange: { start: Date.UTC(2026, 10, d), end: Date.UTC(2026, 10, d + 1) }, followerGains: { organicFollowerGain: d, paidFollowerGain: 0 }, organizationalEntity: "urn:li:organization:42" });
  const fullDay = (d: number) => ({ organization: "urn:li:organization:42", timeRange: { start: Date.UTC(2026, 10, d), end: Date.UTC(2026, 10, d + 1) }, totalPageStatistics: { clicks: { desktopCustomButtonClickCounts: [], mobileCustomButtonClickCounts: [] }, views: { careersPageViews: { uniquePageViews: 0, pageViews: 0 }, overviewPageViews: { uniquePageViews: 1, pageViews: d }, allPageViews: { pageViews: d * 2 } } } });

  it("asks for a whole range in one request and reads every day of the documented multi-field reply", async () => {
    const mock = vi.fn(async () => json({ paging: { count: 100, start: 0 }, elements: Array.from({ length: 28 }, (_, i) => fullDay(i + 1)) }));
    vi.stubGlobal("fetch", mock);
    const views = await fetchOrganisationPageViews("tok", "urn:li:organization:42", 1, 2);
    expect(views).toHaveLength(28);
    expect(views[0]).toEqual({ date: "2026-11-01", views: 2 });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("throws 'count not honoured' with the paging objects when LinkedIn caps the reply at its own count of 10", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ paging: { count: 10, start: 0 }, elements: Array.from({ length: 10 }, (_, i) => day(i + 1)) })));
    const err = await fetchOrganisationFollowerGains("tok", "urn:li:organization:42", 1, 2).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/count not honoured/);
    expect((err as Error).message).toContain('{"count":10,"start":0}');
  });

  it("describes a repeated day with the element count, page count, each paging object and the first repeated key", async () => {
    const reply = { paging: { count: 100, start: 0 }, elements: [day(1), day(2), day(2)] };
    vi.stubGlobal("fetch", vi.fn(async () => json(reply)));
    const err = (await fetchOrganisationFollowerGains("tok", "urn:li:organization:42", 1, 2).catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/paging not honoured/);
    expect(err.message).toContain("3 elements");
    expect(err.message).toContain("1 page");
    expect(err.message).toContain('{"count":100,"start":0}');
    expect(err.message).toContain(String(Date.UTC(2026, 10, 2)));
  });

  it("puts LinkedIn's status, message and serviceErrorCode in a refused call, without the query string or the token", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ status: 400, serviceErrorCode: 100, code: "INVALID", message: "Unpermitted fields present in QUERY_PARAMETER: Data Processing Exception while processing fields [/edgeType]" }, 400)));
    const err = (await fetchMemberFollowerTotal("secret-token").catch((e: Error) => e)) as Error;
    expect(err.message).toContain("400");
    expect(err.message).toContain("memberFollowersCount");
    expect(err.message).toContain("serviceErrorCode 100");
    expect(err.message).toContain("Unpermitted fields");
    expect(err.message).not.toContain("secret-token");
    expect(err.message).not.toContain("?q=");
    expect(err.message.length).toBeLessThan(500);
  });

  it("truncates a long or non-JSON error body to 300 characters", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x".repeat(2000), { status: 500 })));
    const err = (await fetchMemberFollowerTotal("tok").catch((e: Error) => e)) as Error;
    expect(err.message.length).toBeLessThan(500);
    expect(err.message).toContain("500");
  });
});
