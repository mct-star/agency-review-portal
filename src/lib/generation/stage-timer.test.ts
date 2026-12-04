import { describe, expect, it } from "vitest";
import { createStageTimer } from "./stage-timer";

describe("createStageTimer", () => {
  it("records laps as time since the previous lap", async () => {
    let t = 1000;
    const timer = createStageTimer(() => t);
    t = 1200; timer.lap("context");
    t = 5200; timer.lap("write", "openai/gpt-6.1-sol");
    const step = timer.time("image", async () => { t = 7200; return "ok"; });
    expect(await step).toBe("ok");
    t = 7300;
    expect(timer.summary()).toEqual({
      totalMs: 6300,
      stages: [
        { stage: "context", ms: 200 },
        { stage: "write", ms: 4000, detail: "openai/gpt-6.1-sol" },
        { stage: "image", ms: 2000 },
      ],
    });
  });
});
