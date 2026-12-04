import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { fakeSupabase } from "@/test/fake-supabase";

const state = vi.hoisted(() => ({ body: "", status: "pending" }));

vi.mock("@/lib/supabase/server", () => ({
  getUserProfile: async () => ({ id: "user-a", role: "client", company_id: "company-a" }),
  createServerSupabaseClient: async () => fakeSupabase({
    content_pieces: { data: {
      id: "piece-a", company_id: "company-a", week_id: null, content_type: "social_post",
      approval_status: state.status, title: "Not Yet Is an Answer", markdown_body: state.body,
    } },
    companies: { data: null }, content_images: { data: [] }, content_assets: { data: [] }, comments: { data: [] },
  }).client,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabaseClient: async () => fakeSupabase().client }));
vi.mock("@/components/content/ContentViewTabs", () => ({ default: () => null }));
vi.mock("@/components/content/ApprovalButtons", () => ({
  default: (props: { lockReason: string | null }) => createElement("div", { "data-lock": props.lockReason ?? "none" }),
}));
vi.mock("@/components/content/QuestionsPanel", () => ({
  default: (props: { open: { question: string }[] }) => createElement("ol", { "data-questions": props.open.length }, props.open.map((q) => q.question).join("|")),
}));
vi.mock("@/components/content/ContentAssets", () => ({ default: () => null }));
vi.mock("@/components/content/BankPicker", () => ({ default: () => null }));
vi.mock("@/components/content/PlatformVariants", () => ({ default: () => null }));
vi.mock("@/components/content/GenerateActions", () => ({ default: () => null }));
vi.mock("@/components/content/WebsitePublishPanel", () => ({ default: () => null }));
vi.mock("@/components/content/BlogImageRecordPanel", () => ({ default: () => null }));
vi.mock("@/components/content/DeletePieceButton", () => ({ default: () => null }));
vi.mock("@/components/comments/CommentThread", () => ({ default: () => null }));
vi.mock("@/components/comments/CommentForm", () => ({ default: () => null }));

import ContentPiecePage from "./page";
const render = async () => renderToStaticMarkup(await ContentPiecePage({ params: Promise.resolve({ pieceId: "piece-a" }) }));

beforeEach(() => {
  state.body = "Story.\n\n[MICHAEL: what did you get wrong in this story?]";
  state.status = "pending";
});

describe("questions for you on the piece page", () => {
  it("hands the open question to the panel and locks approval with the reason", async () => {
    const html = await render();
    expect(html).toContain('data-questions="1"');
    expect(html).toContain("what did you get wrong in this story?");
    expect(html).toContain('data-lock="Answer the 1 open question before approving."');
  });

  it("leaves approval open when nothing is waiting", async () => {
    state.body = "Story, finished.";
    const html = await render();
    expect(html).toContain('data-questions="0"');
    expect(html).toContain('data-lock="none"');
  });
});
