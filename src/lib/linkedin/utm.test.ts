import { describe, it, expect } from "vitest";
import { isoWeekLabel, utmMediumFor, utmContextFor, platformForPostType, tagWebsiteLinks, toTaggedLinkedInText } from "./utm";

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
