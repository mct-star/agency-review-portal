import { describe, it, expect, vi, beforeEach } from "vitest";

let piece: Record<string, unknown> | null;
let accounts: Array<Record<string, unknown>>;
let jobs: Array<Record<string, unknown>>;
let user: Record<string, unknown> | null;
let insertError: { message: string; code?: string } | null;
let pieceUpdateError: { message: string } | null;
const inserted: Array<Record<string, unknown>> = [];
const updated: Array<Record<string, unknown>> = [];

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
const req = (body: unknown) => new Request("http://localhost/api/publish/mark-posted", { method: "POST", body: JSON.stringify(body) });
const me = { id: "acc-me", platform: "linkedin_personal", account_id: "abc", account_name: "Michael Colling-Tuck", is_active: true, platform_metadata: {} };
const page = { id: "acc-page", platform: "linkedin_company", account_id: "123", account_name: "AGENCY Bristol", is_active: true, platform_metadata: {} };
const mine = `https://www.linkedin.com/posts/michael-colling-tuck_launch-activity-${ID}-AbCd`;

beforeEach(() => {
  inserted.length = 0; updated.length = 0;
  piece = { id: "p1", company_id: "c1", content_type: "social_post", post_type: "problem_diagnosis", publish_status: "draft", title: "A post" };
  accounts = [me];
  jobs = [];
  insertError = null; pieceUpdateError = null;
  user = { id: "u-michael", role: "admin", company_id: null };
});

describe("POST /api/publish/mark-posted", () => {
  it("records a published manual job the figures job can find, and marks the piece published", async () => {
    const res = await POST(req({ pieceId: "p1", url: mine }));
    expect(res.status).toBe(200);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      table: "publishing_jobs", company_id: "c1", content_piece_id: "p1", social_account_id: "acc-me",
      target_platform: "linkedin_personal", status: "published", external_id: `urn:li:ugcPost:${ID}`,
      triggered_by: "u-michael",
      publish_payload: { manual: true, source: "manual" },
      response_payload: { source: "manual" },
    });
    expect(String(inserted[0].external_url)).toContain(`activity-${ID}`);
    expect(String(inserted[0].external_url)).not.toContain("?");
    expect(Date.parse(String(inserted[0].published_at))).toBeGreaterThan(Date.UTC(2020, 0, 1));
    expect(updated).toEqual([{ table: "content_pieces", publish_status: "published" }]);
  });

  it("refuses a link from another profile", async () => {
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
    jobs = [{ id: "j0", content_piece_id: "p9", external_id: `urn:li:ugcPost:${ID}`, external_url: "x", published_at: "2026-12-01T00:00:00Z" }];
    const res = await POST(req({ pieceId: "p1", url: mine }));
    expect(res.status).toBe(409);
    expect(inserted).toHaveLength(0);
  });

  it("is safe to repeat: the same post on the same piece records nothing new and repairs the status", async () => {
    jobs = [{ id: "j0", content_piece_id: "p1", external_id: `urn:li:ugcPost:${ID}`, external_url: "x", published_at: "2026-12-01T00:00:00Z" }];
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
