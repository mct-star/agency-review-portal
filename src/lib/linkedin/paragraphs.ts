/**
 * LinkedIn (and Facebook) posts need a blank line between paragraphs: a
 * single newline renders as a line break inside one block of text, which is
 * what made Quick Post previews read as one wall. Writers sometimes return
 * single newlines even when asked for blank lines, so short-form bodies are
 * normalised once, where they are generated, and the stored text, the
 * preview, the copy button and the publish route all carry the same breaks.
 *
 * Consecutive list lines (-, *, •, 1., 1)) stay together as one block.
 */
const LIST_LINE = /^\s*(?:[-*•–→✅✔️❌]\s|\d+[.)]\s)/u;

export function ensureParagraphBreaks(text: string): string {
  if (!text) return text;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    out.push(line);
    const next = lines[i + 1];
    if (next === undefined) break;
    const bothText = line.trim() !== "" && next.trim() !== "";
    const listRun = LIST_LINE.test(line) && LIST_LINE.test(next);
    if (bothText && !listRun) out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
