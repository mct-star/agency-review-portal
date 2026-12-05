import { describe, it, expect, vi } from "vitest";
import { parseActivityPair, resolveActivityPost } from "./resolve-activity";
import { PAGE_WITH_SEVERAL_POSTS, PAGE_WITH_UGCPOST, PAGE_WITHOUT_THE_PAIR, TARGET_ACTIVITY, TARGET_SHARE } from "./__fixtures__/public-post-page";

describe("parseActivityPair", () => {
  it("takes the post URN from the element whose activity URN is the requested one, not the first on the page", () => {
    const pair = parseActivityPair(PAGE_WITH_SEVERAL_POSTS, TARGET_ACTIVITY);
    expect(pair).toEqual({ urn: TARGET_SHARE, authorHandle: "michael-colling-tuck-48529020" });
  });

  it("keeps a ugcPost URN as the page gives it, and reads a page author from /company/", () => {
    expect(parseActivityPair(PAGE_WITH_UGCPOST, "7600000000000000005")).toEqual({ urn: "urn:li:ugcPost:7600000000000000006", authorHandle: "agency-bristol" });
  });

  it("returns null when no element pairs that activity, even if the activity appears elsewhere", () => {
    expect(parseActivityPair(PAGE_WITHOUT_THE_PAIR, TARGET_ACTIVITY)).toBeNull();
    expect(parseActivityPair("<html></html>", TARGET_ACTIVITY)).toBeNull();
  });

  it("does not match an activity id that only shares a prefix or suffix with another", () => {
    expect(parseActivityPair(PAGE_WITH_SEVERAL_POSTS, "752475543140825907")).toBeNull();
    expect(parseActivityPair(PAGE_WITH_SEVERAL_POSTS, "17524755431408259072")).toBeNull();
  });

  it("gives no author when the article shows none", () => {
    const html = `<article data-activity-urn="urn:li:activity:7700000000000000007" data-attributed-urn="urn:li:share:7700000000000000008"></article>`;
    expect(parseActivityPair(html, "7700000000000000007")).toEqual({ urn: "urn:li:share:7700000000000000008", authorHandle: null });
  });
});

const ok = (html: string) => vi.fn(async () => new Response(html, { status: 200 }));

describe("resolveActivityPost", () => {
  it("requests the public activity page with a browser user agent and resolves the pair", async () => {
    const fetchImpl = ok(PAGE_WITH_SEVERAL_POSTS);
    const r = await resolveActivityPost(TARGET_ACTIVITY, { fetchImpl });
    expect(r).toEqual({ ok: true, urn: TARGET_SHARE, authorHandle: "michael-colling-tuck-48529020" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://www.linkedin.com/feed/update/urn:li:activity:${TARGET_ACTIVITY}/`);
    expect(String((init.headers as Record<string, string>)["User-Agent"])).toMatch(/Mozilla/);
    expect(init.signal).toBeDefined();
  });

  it("fails, never guesses, on no match", async () => {
    expect(await resolveActivityPost(TARGET_ACTIVITY, { fetchImpl: ok(PAGE_WITHOUT_THE_PAIR) })).toMatchObject({ ok: false });
  });

  it("fails on a non-200 answer", async () => {
    expect(await resolveActivityPost(TARGET_ACTIVITY, { fetchImpl: vi.fn(async () => new Response("x", { status: 999 })) })).toMatchObject({ ok: false });
    expect(await resolveActivityPost(TARGET_ACTIVITY, { fetchImpl: vi.fn(async () => new Response("gone", { status: 404 })) })).toMatchObject({ ok: false });
  });

  it("fails when the request throws or times out", async () => {
    expect(await resolveActivityPost(TARGET_ACTIVITY, { fetchImpl: vi.fn(async () => { throw new DOMException("timed out", "TimeoutError"); }) })).toMatchObject({ ok: false });
  });

  it("refuses an id that is not a plain number, so nothing odd reaches the URL", async () => {
    const fetchImpl = ok(PAGE_WITH_SEVERAL_POSTS);
    expect(await resolveActivityPost("123/../x", { fetchImpl })).toMatchObject({ ok: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
