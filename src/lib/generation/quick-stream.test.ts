import { describe, expect, it } from "vitest";
import { quickStageText, readQuickStream, type QuickStage } from "./quick-stream";

function streamed(lines: string[], split = 7): Response {
  const text = lines.join("\n") + "\n";
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream({
    start(c) { for (let i = 0; i < bytes.length; i += split) c.enqueue(bytes.slice(i, i + split)); c.close(); },
  });
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
}

describe("readQuickStream", () => {
  it("reports each stage in order and returns the final body, across chunk boundaries", async () => {
    const seen: QuickStage[] = [];
    const out = await readQuickStream(streamed([
      JSON.stringify({ type: "stage", stage: "context" }),
      JSON.stringify({ type: "stage", stage: "writing" }),
      JSON.stringify({ type: "stage", stage: "image" }),
      JSON.stringify({ type: "done", status: 200, body: { postText: "Hook.\n\nBody." } }),
    ]), (s) => seen.push(s));
    expect(seen).toEqual(["context", "writing", "image"]);
    expect(out).toEqual({ status: 200, body: { postText: "Hook.\n\nBody." } });
  });
  it("reads a plain JSON error that came back before streaming", async () => {
    const res = new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { "Content-Type": "application/json" } });
    expect(await readQuickStream(res, () => {})).toEqual({ status: 401, body: { error: "Unauthorized" } });
  });
  it("says so when the stream ends without a result", async () => {
    const out = await readQuickStream(streamed([JSON.stringify({ type: "stage", stage: "writing" })]), () => {});
    expect(out.status).toBe(502);
  });
  it("labels steps for people", () => {
    expect(quickStageText("writing")).toBe("Writing the post (step 2 of 4)");
  });
});
