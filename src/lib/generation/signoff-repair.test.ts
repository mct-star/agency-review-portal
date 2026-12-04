import { describe, expect, it } from "vitest";
import { restoreExactSignoff } from "./signoff-repair";

const SIGNOFF = "Enjoy this? ♻️ Repost it to your network and follow Michael Colling-Tuck for more.";

describe("restoreExactSignoff", () => {
  it("puts back the emoji the writer dropped", () => {
    const body = "Hook.\n\nBody.\n\nEnjoy this? Repost it to your network and follow Michael Colling-Tuck for more.";
    expect(restoreExactSignoff(body, SIGNOFF)).toBe(`Hook.\n\nBody.\n\n${SIGNOFF}`);
  });
  it("leaves an exact sign-off alone", () => {
    const body = `Hook.\n\n${SIGNOFF}`;
    expect(restoreExactSignoff(body, SIGNOFF)).toBe(body);
  });
  it("does not invent a sign-off that is not there", () => {
    expect(restoreExactSignoff("Hook.\n\nBody.", SIGNOFF)).toBe("Hook.\n\nBody.");
  });
  it("does nothing without a configured sign-off", () => {
    expect(restoreExactSignoff("Hook.", null)).toBe("Hook.");
  });
});
