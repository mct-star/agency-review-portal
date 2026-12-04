import { describe, expect, it } from "vitest";
import { fakeSupabase } from "@/test/fake-supabase";
import { openQuestionCountsByWeek, questionCountLabel } from "./open-question-counts";

describe("openQuestionCountsByWeek", () => {
  it("adds up open questions and unblended answers per week", async () => {
    const db = fakeSupabase({
      content_pieces: {
        data: [
          { week_id: "w1", markdown_body: "A [MICHAEL: why?] B [MICHAEL: when?]" },
          { week_id: "w1", markdown_body: "[[Your words, to be blended: then]]" },
          { week_id: "w2", markdown_body: "A link [NICE: guide](https://x)" },
        ],
      },
    });
    const counts = await openQuestionCountsByWeek(db.client as never, ["w1", "w2"]);
    expect(counts.get("w1")).toBe(3);
    expect(counts.get("w2")).toBeUndefined();
    expect(db.calls).toContainEqual({ table: "content_pieces", method: "in", args: ["week_id", ["w1", "w2"]] });
  });

  it("asks nothing when there are no weeks", async () => {
    const db = fakeSupabase();
    expect((await openQuestionCountsByWeek(db.client as never, [])).size).toBe(0);
    expect(db.calls).toEqual([]);
  });
});

describe("questionCountLabel", () => {
  it("reads as a short badge", () => {
    expect(questionCountLabel(1)).toBe("1 open question");
    expect(questionCountLabel(3)).toBe("3 open questions");
  });
});
