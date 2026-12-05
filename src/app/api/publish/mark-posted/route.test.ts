import { describe, it, expect, vi, beforeEach } from "vitest";

let piece: Record<string, unknown> | null;
let accounts: Array<Record<string, unknown>>;
let jobs: Array<Record<string, unknown>>;
let user: Record<string, unknown> | null;
let insertError: { message: string; code?: string } | null;
let pieceUpdateError: { message: string } | null;
const inserted: Array<Record<string, unknown>> = [];
const updated: Array<Record<string, unknown>> = [];

const vanityLookup = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => v.replace(/^enc:/, "") }));
vi.mock("@/lib/linkedin/client", () => ({ getMemberVanityName: vanityLookup.read }));
const resolver = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("@/lib/linkedin/resolve-activity", () => ({ resolveActivityPost: resolver.resolve }));
vi.mock("@/lib/hospitality/pack-guard", () => ({ refuseHospitality: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({
  requireCompanyUser: vi.fn(async (companyId: string) => {
    if (!user) return null;
    return user.role === "admin" || user.company_id === companyId ? user : null;
  }),
  createAdminSupabaseClient: async () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "limit", "not", "order"]) chain[m] = () => chain;
      chain.maybeSingle = async () => ({ data: table === "content_pieces" ? piece : null, error: null });
      chain.then = (res: (v: unknown) => unknown) =>
        res({ data: table === "company_social_accounts" ? accounts : table === "publishing_jobs" ? jobs : [], error: null });
      chain.insert = (row: Record<string, unknown>) => {
        inserted.push({ table, ...row });
        return { select: () => ({ single: async () => (insertError ? { data: null, error: insertError } : { data: { id: "job1", ...row }, error: null }) }) };
      };
      chain.update = (row: Record<string, unknown>) => {
        updated.push({ table, ...row });
        return { eq: async () => ({ error: pieceUpdateError }) };
      };
      return chain;
    },
  }),
}));

import { POST } from "./route";

const ID = "7203456789012345678";
const SHARE = "urn:li:share:7203456789012345999";
const req = (body: unknown) => new Request("http://localhost/api/publish/mark-posted", { method: "POST", body: JSON.stringify(body) });
const me = { id: "acc-me", platform: "linkedin_personal", account_id: "abc", account_name: "Michael Colling-Tuck", is_active: true, platform_metadata: {}, access_token_encrypted: "enc:tok", token_expires_at: "2099-01-01T00:00:00Z" };
const page = { id: "acc-page", platform: "linkedin_company", account_id: "123", account_name: "AGENCY Bristol", is_active: true, platform_metadata: {} };
const mine = `https://www.linkedin.com/posts/michael-colling-tuck_launch-activity-${ID}-AbCd`;

beforeEach(() => {
  inserted.length = 0; updated.length = 0;
  piece = { id: "p1", company_id: "c1", content_type: "social_post", post_type: "problem_diagnosis", publish_status: "draft", title: "A post" };
  accounts = [me];
  jobs = [];
  insertError = null; pieceUpdateError = null;
  vanityLookup.read.mockReset().mockResolvedValue(null);
  resolver.resolve.mockReset().mockResolvedValue({ ok: true, urn: SHARE, authorHandle: null });
  user = { id: "u-michael", role: "admin", company_id: null };
});

describe("POST /api/publish/mark-posted", () => {
  it("records a published manual job the figures job can find, and marks the piece published", async () => {
    const res = await POST(req({ pieceId: "p1", url: mine }));
    expect(res.status).toBe(200);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      table: "publishing_jobs", company_id: "c1", content_piece_id: "p1", social_account_id: "acc-me",
      target_platform: "linkedin_personal", status: "published", external_id: SHARE,
      triggered_by: "u-michael",
      publish_payload: { manual: true, source: "manual", link_kind: "activity", activity_urn: `urn:li:activity:${ID}` },
      response_payload: { source: "manual" },
    });
    expect(String(inserted[0].external_url)).toContain(`activity-${ID}`);
    expect(String(inserted[0].external_url)).not.toContain("?");
    expect(Date.parse(String(inserted[0].published_at))).toBeGreaterThan(Date.UTC(2020, 0, 1));
    expect(updated).toEqual([{ table: "content_pieces", publish_status: "published" }]);
  });

  it("refuses a link from another profile", async () => {
    accounts = [{ ...me, platform_metadata: { vanity_name: "michael-colling-tuck" } }];
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/posts/jane-smith-9f2_hello-share-${ID}-AbCd` }));
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatch(/another profile or page/i);
    expect(inserted).toHaveLength(0);
    expect(updated).toHaveLength(0);
  });

  it("refuses a link from another page for a company page piece", async () => {
    piece = { ...(piece as object), post_type: "agency_problem_diagnosis" };
    accounts = [page];
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/posts/rebus-medicolegal_news-share-${ID}-AbCd` }));
    expect(res.status).toBe(422);
    expect(inserted).toHaveLength(0);
  });

  it("uses the company page for a company page piece when the link names it", async () => {
    piece = { ...(piece as object), post_type: "agency_problem_diagnosis" };
    accounts = [page];
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/posts/agency-bristol_news-share-${ID}-AbCd` }));
    expect(res.status).toBe(200);
    expect(inserted[0]).toMatchObject({ target_platform: "linkedin_company", social_account_id: "acc-page", external_id: `urn:li:share:${ID}` });
  });

  it("accepts a feed link with no handle, and says the author could not be checked", async () => {
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/feed/update/urn:li:share:${ID}/` }));
    expect(res.status).toBe(200);
    expect(inserted[0]).toMatchObject({ publish_payload: { author_checked: false } });
    expect((await res.json()).authorChecked).toBe(false);
  });

  it("refuses a feed link when several profiles could own it", async () => {
    accounts = [me, { ...me, id: "acc-2", account_name: "Someone Else" }];
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/feed/update/urn:li:share:${ID}/` }));
    expect(res.status).toBe(422);
    expect(inserted).toHaveLength(0);
  });

  it("refuses something that is not a post link", async () => {
    const res = await POST(req({ pieceId: "p1", url: "https://www.linkedin.com/in/michael-colling-tuck/" }));
    expect(res.status).toBe(422);
    expect(inserted).toHaveLength(0);
  });

  it("refuses when no LinkedIn account is connected", async () => {
    accounts = [];
    const res = await POST(req({ pieceId: "p1", url: mine }));
    expect(res.status).toBe(422);
    expect(inserted).toHaveLength(0);
  });

  it("refuses the same post on a different piece", async () => {
    jobs = [{ id: "j0", content_piece_id: "p9", external_id: SHARE, external_url: "x", published_at: "2026-12-01T00:00:00Z" }];
    const res = await POST(req({ pieceId: "p1", url: mine }));
    expect(res.status).toBe(409);
    expect(inserted).toHaveLength(0);
  });

  it("is safe to repeat: the same post on the same piece records nothing new and repairs the status", async () => {
    jobs = [{ id: "j0", content_piece_id: "p1", external_id: SHARE, external_url: "x", published_at: "2026-12-01T00:00:00Z" }];
    const res = await POST(req({ pieceId: "p1", url: mine }));
    expect(res.status).toBe(200);
    expect(inserted).toHaveLength(0);
    expect(updated).toEqual([{ table: "content_pieces", publish_status: "published" }]);
  });

  it("refuses a piece already marked with a different post", async () => {
    jobs = [{ id: "j0", content_piece_id: "p1", external_id: "urn:li:ugcPost:7100000000000000000", external_url: "https://www.linkedin.com/x", published_at: "2026-12-01T00:00:00Z" }];
    const res = await POST(req({ pieceId: "p1", url: mine }));
    expect(res.status).toBe(409);
    expect(inserted).toHaveLength(0);
  });

  it("refuses a newsletter article, which has its own control", async () => {
    piece = { ...(piece as object), content_type: "linkedin_article" };
    expect((await POST(req({ pieceId: "p1", url: mine }))).status).toBe(422);
  });

  it("needs the publish right and a signed-in user", async () => {
    user = null;
    expect((await POST(req({ pieceId: "p1", url: mine }))).status).toBe(401);
    user = { id: "u2", role: "client", company_id: "c1", can_publish: false };
    expect((await POST(req({ pieceId: "p1", url: mine }))).status).toBe(403);
    expect(inserted).toHaveLength(0);
  });

  it("reports a failed save without claiming success", async () => {
    insertError = { message: "boom" };
    expect((await POST(req({ pieceId: "p1", url: mine }))).status).toBe(500);
    expect(updated).toHaveLength(0);
  });

  it("tells the caller if the post was recorded but the status could not be set", async () => {
    pieceUpdateError = { message: "boom" };
    const res = await POST(req({ pieceId: "p1", url: mine }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/try again/i);
  });
});

describe("a personal profile whose vanity name differs from its display name", () => {
  const own = `https://www.linkedin.com/posts/mct_launch-share-${ID}-AbCd`;

  it("accepts a link matching the stored vanity name, as checked", async () => {
    accounts = [{ ...me, platform_metadata: { vanity_name: "mct" } }];
    const res = await POST(req({ pieceId: "p1", url: own }));
    expect(res.status).toBe(200);
    expect((await res.json()).authorChecked).toBe(true);
    expect(vanityLookup.read).not.toHaveBeenCalled();
  });

  it("reads the vanity name with the account's own token when it is not stored, stores it, and accepts", async () => {
    vanityLookup.read.mockResolvedValue("mct");
    const res = await POST(req({ pieceId: "p1", url: own }));
    expect(vanityLookup.read).toHaveBeenCalledWith("tok");
    expect(res.status).toBe(200);
    expect((await res.json()).authorChecked).toBe(true);
    expect(updated.find((u) => u.table === "company_social_accounts")).toMatchObject({ platform_metadata: { vanity_name: "mct" } });
  });

  it("refuses when the token's own vanity name shows the link is from another profile, and still stores it", async () => {
    vanityLookup.read.mockResolvedValue("mct");
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/posts/someone-else_hi-share-${ID}-AbCd` }));
    expect(res.status).toBe(422);
    expect(inserted).toHaveLength(0);
    expect(updated.find((u) => u.table === "company_social_accounts")).toMatchObject({ platform_metadata: { vanity_name: "mct" } });
  });

  it("accepts as not checked, instead of refusing, when the vanity name cannot be confirmed", async () => {
    vanityLookup.read.mockResolvedValue(null);
    const res = await POST(req({ pieceId: "p1", url: own }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.authorChecked).toBe(false);
    expect(inserted[0]).toMatchObject({ publish_payload: { author_checked: false } });
  });

  it("accepts as not checked when the token cannot be read at all", async () => {
    accounts = [{ ...me, access_token_encrypted: null }];
    const res = await POST(req({ pieceId: "p1", url: own }));
    expect(res.status).toBe(200);
    expect((await res.json()).authorChecked).toBe(false);
    expect(vanityLookup.read).not.toHaveBeenCalled();
  });

  it("does not tell the person to paste a link containing their profile name when it refuses", async () => {
    accounts = [{ ...me, platform_metadata: { vanity_name: "mct" } }];
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/posts/jane-smith_hi-share-${ID}-AbCd` }));
    expect(res.status).toBe(422);
    expect((await res.json()).error).not.toMatch(/profile name/i);
  });
});

describe("several company pages", () => {
  const pageA = { ...page, id: "pg-a", account_name: "AGENCY Bristol", platform_metadata: { default_page: true } };
  const pageB = { ...page, id: "pg-b", account_name: "AGENCY Bristol Events", platform_metadata: {} };
  const pageC = { ...page, id: "pg-c", account_name: "Rebus MedicoLegal", platform_metadata: { default_page: true } };
  const pagePiece = () => { piece = { ...(piece as object), post_type: "agency_problem_diagnosis" }; };

  it("picks the default page among the pages that match the link, when one of them is the default", async () => {
    pagePiece(); accounts = [pageA, pageB];
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/posts/agency-bristol-events_hi-share-${ID}-AbCd` }));
    expect(res.status).toBe(200);
    expect(inserted[0]).toMatchObject({ social_account_id: "pg-a" });
  });

  it("never uses a default page that does not match the link", async () => {
    pagePiece();
    accounts = [{ ...pageA, platform_metadata: {} }, pageB, pageC];
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/posts/agency-bristol-events_hi-share-${ID}-AbCd` }));
    expect(res.status).toBe(422);
    expect(inserted).toHaveLength(0);
  });

  it("for a feed link, takes the default page and no other", async () => {
    pagePiece(); accounts = [{ ...pageA, platform_metadata: {} }, pageB, pageC];
    const res = await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/feed/update/urn:li:share:${ID}/` }));
    expect(res.status).toBe(200);
    expect(inserted[0]).toMatchObject({ social_account_id: "pg-c" });
  });
});

describe("an activity link", () => {
  const feed = `https://www.linkedin.com/feed/update/urn:li:activity:${ID}/`;

  it("resolves the real post id by the exact activity and stores it, keeping the activity URN", async () => {
    const res = await POST(req({ pieceId: "p1", url: feed }));
    expect(res.status).toBe(200);
    expect(resolver.resolve).toHaveBeenCalledWith(ID);
    expect(inserted[0]).toMatchObject({ external_id: SHARE, publish_payload: { link_kind: "activity", activity_urn: `urn:li:activity:${ID}` } });
    expect(inserted[0].external_id).not.toContain(ID);
  });

  it("keeps a ugcPost URN as the page gives it", async () => {
    resolver.resolve.mockResolvedValue({ ok: true, urn: "urn:li:ugcPost:7203456789012345998", authorHandle: null });
    await POST(req({ pieceId: "p1", url: feed }));
    expect(inserted[0]).toMatchObject({ external_id: "urn:li:ugcPost:7203456789012345998" });
  });

  it("refuses without storing anything when the post id cannot be read, and never guesses", async () => {
    resolver.resolve.mockResolvedValue({ ok: false, reason: "no pair" });
    const res = await POST(req({ pieceId: "p1", url: feed }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/could not read the post id.*again later/i);
    expect(inserted).toHaveLength(0);
    expect(updated).toHaveLength(0);
  });

  it("uses the author the page shows to check a feed link, as a checked link", async () => {
    resolver.resolve.mockResolvedValue({ ok: true, urn: SHARE, authorHandle: "mct" });
    accounts = [{ ...me, platform_metadata: { vanity_name: "mct" } }];
    const res = await POST(req({ pieceId: "p1", url: feed }));
    expect(res.status).toBe(200);
    expect((await res.json()).authorChecked).toBe(true);
    expect(inserted[0]).toMatchObject({ publish_payload: { author_checked: true } });
  });

  it("refuses a feed activity link whose page author is another profile", async () => {
    resolver.resolve.mockResolvedValue({ ok: true, urn: SHARE, authorHandle: "jane-smith-1" });
    accounts = [{ ...me, platform_metadata: { vanity_name: "mct" } }];
    const res = await POST(req({ pieceId: "p1", url: feed }));
    expect(res.status).toBe(422);
    expect(inserted).toHaveLength(0);
  });

  it("does not read the page for a share or ugcPost link", async () => {
    await POST(req({ pieceId: "p1", url: `https://www.linkedin.com/feed/update/urn:li:share:${ID}/` }));
    expect(resolver.resolve).not.toHaveBeenCalled();
    expect(inserted[0]).toMatchObject({ external_id: `urn:li:share:${ID}` });
  });
});
