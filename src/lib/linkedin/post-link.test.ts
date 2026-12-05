import { describe, it, expect } from "vitest";
import { parsePostLink, handleBelongsTo, postedAtFromId } from "./post-link";

const ID = "7203456789012345678";

describe("parsePostLink", () => {
  it("reads a share link from the posts URL", () => {
    const r = parsePostLink(`https://www.linkedin.com/posts/michael-colling-tuck_launch-week-share-${ID}-AbCd?utm_source=share&utm_medium=member_desktop`);
    expect(r).toMatchObject({ ok: true, urn: `urn:li:share:${ID}`, kind: "share", id: ID, handle: "michael-colling-tuck" });
  });

  it("reads a ugcPost link from the posts URL", () => {
    const r = parsePostLink(`https://www.linkedin.com/posts/agency-bristol_a-post-ugcPost-${ID}-x9Z_`);
    expect(r).toMatchObject({ ok: true, urn: `urn:li:ugcPost:${ID}`, kind: "ugcPost", handle: "agency-bristol" });
  });

  it("reads an activity link from the posts URL and records it as a ugcPost", () => {
    const r = parsePostLink(`https://uk.linkedin.com/posts/michael-colling-tuck_why-activity-in-the-title-activity-${ID}-QwEr/`);
    expect(r).toMatchObject({ ok: true, urn: `urn:li:ugcPost:${ID}`, kind: "activity", id: ID, handle: "michael-colling-tuck" });
  });

  it("reads feed update links for all three forms, plain and encoded, with no handle", () => {
    for (const [kind, urn] of [["share", `urn:li:share:${ID}`], ["ugcPost", `urn:li:ugcPost:${ID}`], ["activity", `urn:li:activity:${ID}`]] as const) {
      for (const path of [`/feed/update/${urn}/`, `/feed/update/${encodeURIComponent(urn)}`, `/embed/feed/update/${urn}`]) {
        const r = parsePostLink(`https://www.linkedin.com${path}`);
        expect(r).toMatchObject({ ok: true, kind, id: ID, handle: null });
        if (r.ok) expect(r.urn).toBe(kind === "activity" ? `urn:li:ugcPost:${ID}` : urn);
      }
    }
  });

  it("refuses anything that is not a LinkedIn post link", () => {
    for (const bad of [
      "", "not a url", "http://www.linkedin.com/feed/update/urn:li:share:" + ID,
      "https://example.com/feed/update/urn:li:share:" + ID,
      "https://linkedin.com.evil.example/posts/a_b-share-" + ID + "-AbCd",
      "https://www.linkedin.com/in/michael-colling-tuck/",
      "https://www.linkedin.com/company/agency-bristol/",
      "https://lnkd.in/abc123",
      "https://www.linkedin.com/feed/update/urn:li:comment:(activity:" + ID + ",1)",
      "https://www.linkedin.com/feed/update/urn:li:share:12",
    ]) {
      expect(parsePostLink(bad).ok, bad).toBe(false);
    }
  });
});

describe("handleBelongsTo", () => {
  it("accepts the connected profile, with or without LinkedIn's numeric suffix", () => {
    expect(handleBelongsTo("michael-colling-tuck", { accountName: "Michael Colling-Tuck" })).toBe(true);
    expect(handleBelongsTo("michael-colling-tuck-8a1b2c3", { accountName: "Michael Colling-Tuck" })).toBe(true);
  });
  it("accepts the stored vanity name exactly", () => {
    expect(handleBelongsTo("mct-star", { accountName: "Michael Colling-Tuck", vanityName: "mct-star" })).toBe(true);
  });
  it("matches a confirmed vanity name exactly, even when it differs from the display name", () => {
    expect(handleBelongsTo("mct", { accountName: "Michael Colling-Tuck", vanityName: "mct" })).toBe(true);
  });
  it("does not let the display name through once the vanity name is confirmed", () => {
    expect(handleBelongsTo("michael-colling-tuck-jr", { accountName: "Michael Colling-Tuck", vanityName: "mct" })).toBe(false);
  });
  it("refuses another profile or page", () => {
    expect(handleBelongsTo("jane-smith-123", { accountName: "Michael Colling-Tuck" })).toBe(false);
    expect(handleBelongsTo("rebus-medicolegal", { accountName: "AGENCY Bristol" })).toBe(false);
    expect(handleBelongsTo("michael", { accountName: "Michael Colling-Tuck" })).toBe(false);
  });
  it("refuses when the account has no name to compare", () => {
    expect(handleBelongsTo("anyone", { accountName: null })).toBe(false);
  });
});

describe("postedAtFromId", () => {
  it("reads the time LinkedIn encodes in the first 41 bits", () => {
    const ms = Date.UTC(2026, 11, 1, 9, 30, 0);
    const id = String((BigInt(ms) << BigInt(22)) + BigInt(12345));
    expect(postedAtFromId(id, new Date("2026-12-05T00:00:00Z"))).toBe(new Date(ms).toISOString());
  });
  it("returns null for an id that does not decode to a plausible date", () => {
    expect(postedAtFromId("123456", new Date("2026-12-05T00:00:00Z"))).toBeNull();
    const future = String(BigInt(Date.UTC(2030, 0, 1)) << BigInt(22));
    expect(postedAtFromId(future, new Date("2026-12-05T00:00:00Z"))).toBeNull();
  });
});
