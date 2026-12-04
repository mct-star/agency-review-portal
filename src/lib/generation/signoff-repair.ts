/**
 * Writers often return the company sign-off almost verbatim but with its
 * emoji dropped ("Enjoy this? Repost it..." for "Enjoy this? ♻️ Repost
 * it..."). The exact-sign-off test is critical, so before this repair every
 * such post went to a full rewrite: on 4 Dec 2026 that rewrite timed out
 * after 60 s on every Quick Post and its result was thrown away.
 *
 * If a line matches the sign-off once emoji, spacing and case are ignored,
 * it is replaced with the exact sign-off. Nothing else is touched, and a
 * body with no near match is returned unchanged for the normal checks.
 */
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu;

function loose(text: string): string {
  return text.replace(EMOJI, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function restoreExactSignoff(body: string, signoff: string | null | undefined): string {
  const exact = signoff?.trim();
  if (!body || !exact || body.includes(exact)) return body;
  const target = loose(exact);
  if (!target) return body;
  const lines = body.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (loose(lines[i]) === target) {
      lines[i] = exact;
      return lines.join("\n");
    }
  }
  return body;
}
