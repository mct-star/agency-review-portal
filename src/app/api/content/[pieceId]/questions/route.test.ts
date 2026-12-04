import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "@/test/fake-supabase";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const BODY = "Intro paragraph.\n\nIn 2019 we said yes. [MICHAEL: what did you get wrong?]\n\nClose.";

const state: {
  user: Record<string, unknown> | null;
  supabase: ReturnType<typeof fakeSupabase>;
  blend: string | Error;
} = { user: null, supabase: fakeSupabase(), blend: "" };

vi.mock("@/lib/supabase/admin", () => ({
  getSignedInProfile: async () => state.user,
  createAdminSupabaseClient: async () => state.supabase.client,
}));

vi.mock("@/lib/providers/content-generation/generate-text", () => ({
  generateText: vi.fn(async () => {
    if (state.blend instanceof Error) throw state.blend;
    return { text: state.blend, provider: "claude", model: "claude-sonnet-5-5" };
  }),
}));

import { GET, POST } from "./route";
import { PATCH } from "./[questionId]/route";

const params = { params: Promise.resolve({ pieceId: "p1" }) };
const post = (body: Record<string, unknown>) =>
  new Request("http://x/api/content/p1/questions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const piece = (over: Record<string, unknown> = {}) => ({
  data: { id: "p1", company_id: A, markdown_body: BODY, approval_status: "pending", updated_at: "2026-12-04T10:00:00Z", ...over },
});
const KEY = "MICHAEL:what did you get wrong?#0";

beforeEach(() => {
  state.user = { id: "u-a", role: "client", company_id: A };
  state.blend = "In 2019 we said yes, and I got it wrong by not waiting.";
});

describe("questions route", () => {
  it("refuses another company's piece and a signed-out caller", async () => {
    state.supabase = fakeSupabase({ content_pieces: piece({ company_id: B }) });
    expect((await GET(new Request("http://x"), params)).status).toBe(404);
    expect((await POST(post({ key: KEY, answer: "x" }), params)).status).toBe(404);
    state.user = null;
    expect((await GET(new Request("http://x"), params)).status).toBe(401);
  });

  it("lists the open questions from the body", async () => {
    state.supabase = fakeSupabase({ content_pieces: piece(), content_questions: { data: [] } });
    const json = await (await GET(new Request("http://x"), params)).json();
    expect(json.open).toEqual([expect.objectContaining({ key: KEY, question: "what did you get wrong?" })]);
  });

  it("rejects an empty answer and a question that is no longer there", async () => {
    state.supabase = fakeSupabase({ content_pieces: piece() });
    expect((await POST(post({ key: KEY, answer: "  " }), params)).status).toBe(400);
    expect((await POST(post({ key: "MICHAEL:gone#0", answer: "x" }), params)).status).toBe(409);
  });

  it("refuses to change an approved piece", async () => {
    state.supabase = fakeSupabase({ content_pieces: piece({ approval_status: "approved" }) });
    expect((await POST(post({ key: KEY, answer: "x" }), params)).status).toBe(409);
  });

  it("stores the answer, blends it into the paragraph and keeps before and after", async () => {
    state.supabase = fakeSupabase({
      content_pieces: piece(),
      content_questions: { data: { id: "q1" } },
      company_voice_profiles: { data: null },
    });
    const res = await POST(post({ key: KEY, answer: "I got it wrong by not waiting." }), params);
    expect(res.status).toBe(201);
    const update = state.supabase.calls.find((c) => c.table === "content_pieces" && c.method === "update");
    expect((update?.args[0] as { markdown_body: string }).markdown_body)
      .toBe("Intro paragraph.\n\nIn 2019 we said yes, and I got it wrong by not waiting.\n\nClose.");
    const eqs = state.supabase.calls.filter((c) => c.table === "content_pieces" && c.method === "eq").map((c) => c.args);
    expect(eqs).toContainEqual(["company_id", A]);
    expect(eqs).toContainEqual(["updated_at", "2026-12-04T10:00:00Z"]);
    const insert = state.supabase.calls.find((c) => c.table === "content_questions" && c.method === "insert");
    expect(insert?.args[0]).toMatchObject({
      content_piece_id: "p1", company_id: A, answered_by: "u-a", status: "blended",
      question: "what did you get wrong?", answer: "I got it wrong by not waiting.",
      body_before: BODY,
      paragraph_before: "In 2019 we said yes. [MICHAEL: what did you get wrong?]",
      paragraph_after: "In 2019 we said yes, and I got it wrong by not waiting.",
      blend_provider: "claude", blend_model: "claude-sonnet-5-5",
    });
  });

  it("keeps the verbatim answer, marked, when the blend changes a fact", async () => {
    state.blend = "In 2021 we said yes and got it wrong.";
    state.supabase = fakeSupabase({ content_pieces: piece(), content_questions: { data: { id: "q1" } } });
    const res = await POST(post({ key: KEY, answer: "I got it wrong by not waiting." }), params);
    expect(res.status).toBe(201);
    const update = state.supabase.calls.find((c) => c.table === "content_pieces" && c.method === "update");
    expect((update?.args[0] as { markdown_body: string }).markdown_body)
      .toContain("[[Your words, to be blended: I got it wrong by not waiting.]]");
    const insert = state.supabase.calls.find((c) => c.table === "content_questions" && c.method === "insert");
    expect(insert?.args[0]).toMatchObject({ status: "answered" });
    expect((insert?.args[0] as { blend_error: string }).blend_error).toBeTruthy();
  });

  it("keeps the verbatim answer when the writer fails", async () => {
    state.blend = new Error("provider down");
    state.supabase = fakeSupabase({ content_pieces: piece(), content_questions: { data: { id: "q1" } } });
    expect((await POST(post({ key: KEY, answer: "Not waiting." }), params)).status).toBe(201);
    const insert = state.supabase.calls.find((c) => c.table === "content_questions" && c.method === "insert");
    expect(insert?.args[0]).toMatchObject({ status: "answered" });
  });

  it("puts the text back, using the stored timestamp, when the answer cannot be recorded", async () => {
    const stored = "2026-12-04T10:00:07.123456+00:00";
    state.supabase = fakeSupabase({
      content_pieces: (calls) => calls.some((c) => c.method === "update") ? { data: { id: "p1", updated_at: stored } } : piece(),
      content_questions: { data: null, error: { message: "insert failed" } },
    });
    const res = await POST(post({ key: KEY, answer: "Not waiting." }), params);
    expect(res.status).toBe(500);
    const updates = state.supabase.calls.filter((c) => c.table === "content_pieces" && c.method === "update");
    expect(updates).toHaveLength(2);
    expect((updates[1].args[0] as { markdown_body: string }).markdown_body).toBe(BODY);
    const eqs = state.supabase.calls.filter((c) => c.table === "content_pieces" && c.method === "eq").map((c) => c.args);
    expect(eqs).toContainEqual(["updated_at", stored]);
  });

  it("does not record the answer when the piece changed underneath", async () => {
    state.supabase = fakeSupabase({
      content_pieces: (calls) => calls.some((c) => c.method === "update") ? { data: null } : piece(),
    });
    expect((await POST(post({ key: KEY, answer: "Not waiting." }), params)).status).toBe(409);
    expect(state.supabase.calls.some((c) => c.table === "content_questions" && c.method === "insert")).toBe(false);
  });
});

describe("undo", () => {
  const qParams = { params: Promise.resolve({ pieceId: "p1", questionId: "q1" }) };
  const patch = (body: Record<string, unknown>) =>
    new Request("http://x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const AFTER = "Intro paragraph.\n\nBlended.\n\nClose.";

  it("puts the question back when the text is unchanged since the answer", async () => {
    state.supabase = fakeSupabase({
      content_pieces: piece({ markdown_body: AFTER }),
      content_questions: { data: { id: "q1", status: "blended", body_before: BODY, body_after: AFTER, company_id: A } },
    });
    const res = await PATCH(patch({ action: "undo" }), qParams);
    expect(res.status).toBe(200);
    const update = state.supabase.calls.find((c) => c.table === "content_pieces" && c.method === "update");
    expect((update?.args[0] as { markdown_body: string }).markdown_body).toBe(BODY);
    const qUpdate = state.supabase.calls.find((c) => c.table === "content_questions" && c.method === "update");
    expect(qUpdate?.args[0]).toMatchObject({ status: "undone", undone_by: "u-a" });
  });

  it("refuses to undo once the text has been edited since", async () => {
    state.supabase = fakeSupabase({
      content_pieces: piece({ markdown_body: AFTER + " Edited." }),
      content_questions: { data: { id: "q1", status: "blended", body_before: BODY, body_after: AFTER, company_id: A } },
    });
    expect((await PATCH(patch({ action: "undo" }), qParams)).status).toBe(409);
  });
});
