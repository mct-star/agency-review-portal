import { describe, it, expect } from "vitest";
import { handPostable, postedByPiece, weekGroups } from "./hand-posted";

const piece = (id: string, content_type: string, date?: string, title = id) => ({ id, title, content_type, week: date ? { date_start: date } : null });

describe("handPostable", () => {
  it("keeps LinkedIn-style pieces and drops articles", () => {
    expect(handPostable(piece("a", "social_post"))).toBe(true);
    expect(handPostable(piece("b", "video"))).toBe(true);
    expect(handPostable(piece("c", "linkedin_article"))).toBe(false);
    expect(handPostable(piece("d", "blog_article"))).toBe(false);
  });
});

describe("postedByPiece", () => {
  it("maps pieces that have a published LinkedIn job with a link", () => {
    const map = postedByPiece([
      { content_piece_id: "a", status: "published", target_platform: "linkedin_personal", external_url: "https://www.linkedin.com/x", published_at: "2026-12-01T00:00:00Z" },
      { content_piece_id: "b", status: "queued", target_platform: "linkedin_personal", external_url: null },
      { content_piece_id: "c", status: "published", target_platform: "linkedin_newsletter", external_url: null },
      { content_piece_id: "d", status: "published", target_platform: "bluesky", external_url: "https://bsky.app/x" },
    ]);
    expect([...map.keys()]).toEqual(["a"]);
    expect(map.get("a")).toEqual({ url: "https://www.linkedin.com/x", at: "2026-12-01T00:00:00Z" });
  });
});

describe("weekGroups", () => {
  it("groups by week, newest first, with the undated last", () => {
    const groups = weekGroups([piece("a", "social_post", "2026-11-23"), piece("b", "social_post", "2026-11-30"), piece("c", "social_post", "2026-11-30"), piece("d", "social_post")]);
    expect(groups.map((g) => [g.label, g.pieces.length])).toEqual([["Week of 30 Nov 2026", 2], ["Week of 23 Nov 2026", 1], ["No week set", 1]]);
  });
});
