import { describe, it, expect } from "vitest";
import { isoWeekLabel, utmMediumFor, utmContextFor, platformForPostType, campaignWeekFor, tagWebsiteLinks, toTaggedLinkedInText } from "./utm";

const ctx = { pieceId: "11111111-2222-3333-4444-555555555555", campaign: "2026-W49", medium: "social-personal" as const };

describe("isoWeekLabel", () => {
  it("labels the ISO week with a zero-padded number", () => {
    expect(isoWeekLabel(new Date("2026-12-05T10:00:00Z"))).toBe("2026-W49");
    expect(isoWeekLabel(new Date("2026-01-05T10:00:00Z"))).toBe("2026-W02");
  });
  it("uses the ISO year at the year boundary", () => {
    expect(isoWeekLabel(new Date("2026-12-31T10:00:00Z"))).toBe("2026-W53");
    expect(isoWeekLabel(new Date("2027-01-01T10:00:00Z"))).toBe("2026-W53");
    expect(isoWeekLabel(new Date("2024-12-30T10:00:00Z"))).toBe("2025-W01");
  });
});

describe("isoWeekLabel in London time", () => {
  it("puts 00:30 BST on a Monday in that Monday's week, not the previous one", () => {
    // 2026-06-07 23:30Z is 00:30 BST on Monday 8 June (ISO week 24); UTC says Sunday, week 23.
    expect(isoWeekLabel(new Date("2026-06-07T23:30:00Z"))).toBe("2026-W24");
  });
  it("keeps a winter Monday morning in its own week", () => {
    expect(isoWeekLabel(new Date("2026-12-07T00:30:00Z"))).toBe("2026-W50");
    expect(isoWeekLabel(new Date("2026-12-06T23:30:00Z"))).toBe("2026-W49");
  });
});

describe("campaignWeekFor", () => {
  const now = new Date("2026-12-05T10:00:00Z");
  it("uses the piece's scheduled date, not today", () => {
    expect(campaignWeekFor("2026-12-14", now)).toBe("2026-W51");
    expect(campaignWeekFor("2026-12-14T09:00:00+00:00", now)).toBe("2026-W51");
  });
  it("falls back to now only when there is no usable date", () => {
    expect(campaignWeekFor(null, now)).toBe("2026-W49");
    expect(campaignWeekFor("", now)).toBe("2026-W49");
    expect(campaignWeekFor("Monday", now)).toBe("2026-W49");
  });
});

describe("utmMediumFor", () => {
  it("separates the personal feed from the company page", () => {
    expect(utmMediumFor("linkedin_personal")).toBe("social-personal");
    expect(utmMediumFor("linkedin_company")).toBe("social-company");
  });
});

describe("platformForPostType", () => {
  it("sends agency_ types to the company page and everything else to the personal feed", () => {
    expect(platformForPostType("agency_product_story")).toBe("linkedin_company");
    expect(platformForPostType("tactical")).toBe("linkedin_personal");
    expect(platformForPostType(null)).toBe("linkedin_personal");
  });
});

describe("utmContextFor", () => {
  it("builds the context from the piece, the feed and the recorded week", () => {
    expect(utmContextFor("p1", "linkedin_company", "2026-W49")).toEqual({ pieceId: "p1", campaign: "2026-W49", medium: "social-company" });
  });
  it("is null when no week was recorded, so older queued jobs are not altered", () => {
    expect(utmContextFor("p1", "linkedin_personal", undefined)).toBeNull();
    expect(utmContextFor("p1", "linkedin_personal", "")).toBeNull();
  });
});

describe("tagWebsiteLinks", () => {
  it("tags a bare website link with the four parameters in order", () => {
    expect(tagWebsiteLinks("Read https://agencymedicalmarketing.com/book now", ctx)).toBe(
      "Read https://agencymedicalmarketing.com/book?utm_source=linkedin&utm_medium=social-personal&utm_campaign=2026-W49&utm_content=11111111-2222-3333-4444-555555555555 now",
    );
  });
  it("tags www links and keeps trailing punctuation outside the link", () => {
    const out = tagWebsiteLinks("See (https://www.agencymedicalmarketing.com/blog). Then https://agencymedicalmarketing.com/book.", ctx);
    expect(out).toContain("blog?utm_source=linkedin");
    expect(out).toMatch(/utm_content=11111111-2222-3333-4444-555555555555\)\. Then/);
    expect(out).toMatch(/utm_content=11111111-2222-3333-4444-555555555555\.$/);
  });
  it("keeps existing query parameters and the fragment, and overwrites old utm values", () => {
    const out = tagWebsiteLinks("https://agencymedicalmarketing.com/a?x=1&utm_source=other#top", ctx);
    expect(out).toBe("https://agencymedicalmarketing.com/a?x=1&utm_source=linkedin&utm_medium=social-personal&utm_campaign=2026-W49&utm_content=11111111-2222-3333-4444-555555555555#top");
  });
  it("leaves other sites and look-alike hosts untouched", () => {
    const text = "https://example.com/a https://notagencymedicalmarketing.com/a https://agencymedicalmarketing.com.evil.io/a";
    expect(tagWebsiteLinks(text, ctx)).toBe(text);
  });
  const T = "?utm_source=linkedin&utm_medium=social-personal&utm_campaign=2026-W49&utm_content=11111111-2222-3333-4444-555555555555";
  it("ends the link at a curly quote, an ellipsis, a dash or a full stop that touches it", () => {
    const u = "https://agencymedicalmarketing.com/guide";
    expect(tagWebsiteLinks(`Read ${u}\u201D`, ctx)).toBe(`Read ${u}${T}\u201D`);
    expect(tagWebsiteLinks(`Read ${u}\u2026`, ctx)).toBe(`Read ${u}${T}\u2026`);
    expect(tagWebsiteLinks(`Read ${u}\u2013 now`, ctx)).toBe(`Read ${u}${T}\u2013 now`);
    expect(tagWebsiteLinks(`Read ${u}\u2014now`, ctx)).toBe(`Read ${u}${T}\u2014now`);
    expect(tagWebsiteLinks(`\u201CSee ${u}.\u201D`, ctx)).toBe(`\u201CSee ${u}${T}.\u201D`);
    expect(tagWebsiteLinks(`\u201C${u}\u201D.`, ctx)).toBe(`\u201C${u}${T}\u201D.`);
  });
  it("strips curly trailing punctuation too", () => {
    expect(tagWebsiteLinks("See https://agencymedicalmarketing.com/guide\u2019.", ctx)).toBe(`See https://agencymedicalmarketing.com/guide${T}\u2019.`);
  });
  it("leaves a link untouched when the URL parser would change its host or path as written", () => {
    const odd = "https://agencymedicalmarketing.com/a\\b";
    expect(tagWebsiteLinks(odd, ctx)).toBe(odd);
    const dots = "https://agencymedicalmarketing.com/a/../book";
    expect(tagWebsiteLinks(dots, ctx)).toBe(dots);
    const upper = "https://AgencyMedicalMarketing.com/book";
    expect(tagWebsiteLinks(upper, ctx)).toBe(upper);
  });
  it("leaves a link with accented letters in its path exactly as written", () => {
    for (const u of ["https://agencymedicalmarketing.com/café", "https://agencymedicalmarketing.com/blog/café/post", "https://agencymedicalmarketing.com/blog/xété"]) {
      expect(tagWebsiteLinks(`See ${u}`, ctx)).toBe(`See ${u}`);
    }
  });
  it("keeps punctuation after an untouched accented link", () => {
    expect(tagWebsiteLinks("See https://agencymedicalmarketing.com/café\u2026", ctx)).toBe("See https://agencymedicalmarketing.com/café\u2026");
    expect(tagWebsiteLinks("\u201CSee https://agencymedicalmarketing.com/café\u201D.", ctx)).toBe("\u201CSee https://agencymedicalmarketing.com/café\u201D.");
  });
  it("tags a plain link followed by an emoji", () => {
    expect(tagWebsiteLinks("Go https://agencymedicalmarketing.com/book\u{1F680}", ctx)).toBe(`Go https://agencymedicalmarketing.com/book${T}\u{1F680}`);
  });
  it("is idempotent", () => {
    const once = tagWebsiteLinks("https://agencymedicalmarketing.com/book", ctx);
    expect(tagWebsiteLinks(once, ctx)).toBe(once);
  });
  it("tags every link in a text and leaves text without links alone", () => {
    expect(tagWebsiteLinks("No link here.", ctx)).toBe("No link here.");
    const two = tagWebsiteLinks("https://agencymedicalmarketing.com/a\nhttps://agencymedicalmarketing.com/b", ctx);
    expect(two.match(/utm_content=/g)).toHaveLength(2);
  });
  it("refuses a missing piece id or campaign rather than tagging blank", () => {
    expect(() => tagWebsiteLinks("https://agencymedicalmarketing.com/a", { ...ctx, pieceId: "" })).toThrow();
    expect(() => tagWebsiteLinks("https://agencymedicalmarketing.com/a", { ...ctx, campaign: "" })).toThrow();
  });
});

describe("toTaggedLinkedInText", () => {
  it("strips markdown first, then tags the links the reader sees", () => {
    const out = toTaggedLinkedInText("**Bold** line\n\n[the book](https://agencymedicalmarketing.com/book)", ctx);
    expect(out.startsWith("Bold line\n\nthe book (https://agencymedicalmarketing.com/book?utm_source=linkedin")).toBe(true);
    expect(out.endsWith("utm_content=11111111-2222-3333-4444-555555555555)")).toBe(true);
  });
  it("returns untagged text when no context is given", () => {
    expect(toTaggedLinkedInText("See https://agencymedicalmarketing.com/book", null)).toBe("See https://agencymedicalmarketing.com/book");
  });
});
