/** Reads the NDJSON stream from /api/generate/quick ({ stream: true }). */
export type QuickStage = "context" | "writing" | "checking" | "fixing" | "image";

export const QUICK_STAGE_LABELS: Record<QuickStage, { step: number; label: string }> = {
  context: { step: 1, label: "Reading your voice and company context" },
  writing: { step: 2, label: "Writing the post" },
  checking: { step: 3, label: "Checking it against your rules" },
  fixing: { step: 3, label: "Fixing what the check found" },
  image: { step: 4, label: "Finishing the image" },
};
export const QUICK_STAGE_COUNT = 4;

export function quickStageText(stage: QuickStage): string {
  const s = QUICK_STAGE_LABELS[stage];
  return `${s.label} (step ${s.step} of ${QUICK_STAGE_COUNT})`;
}

/**
 * Calls onStage for each stage line and resolves with the final status and
 * body. A response that is not a stream (an error before streaming began,
 * such as 401 or 400) is read as plain JSON.
 */
export async function readQuickStream(res: Response, onStage: (stage: QuickStage) => void): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!res.body || !(res.headers.get("content-type") || "").includes("ndjson")) {
    return { status: res.status, body: await res.json().catch(() => ({ error: "Generation failed" })) };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done: { status: number; body: Record<string, unknown> } | null = null;
  const handle = (line: string) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line) as { type: string; stage?: QuickStage; status?: number; body?: Record<string, unknown> };
    if (msg.type === "stage" && msg.stage && msg.stage in QUICK_STAGE_LABELS) onStage(msg.stage);
    if (msg.type === "done") done = { status: msg.status ?? 500, body: msg.body ?? {} };
  };
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      handle(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  handle(buffer);
  return done ?? { status: 502, body: { error: "The connection closed before the post was ready. Please try again." } };
}
