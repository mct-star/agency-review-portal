import { describe, expect, it } from "vitest";
import { ensureParagraphBreaks } from "./paragraphs";
import { toLinkedInText } from "./post-text";

describe("ensureParagraphBreaks", () => {
  it("turns single newlines between paragraphs into blank lines", () => {
    expect(ensureParagraphBreaks("Hook line.\nSecond paragraph.\nThird.")).toBe("Hook line.\n\nSecond paragraph.\n\nThird.");
  });
  it("leaves text that already has blank lines unchanged", () => {
    const body = "Hook.\n\nOne.\n\nTwo.";
    expect(ensureParagraphBreaks(body)).toBe(body);
  });
  it("keeps list items together and separates the list from prose", () => {
    expect(ensureParagraphBreaks("Three things:\n- one\n- two\n1. three\nEnd.")).toBe("Three things:\n\n- one\n- two\n1. three\n\nEnd.");
  });
  it("collapses extra blank lines and handles CRLF", () => {
    expect(ensureParagraphBreaks("A\r\n\r\n\r\nB\r\nC")).toBe("A\n\nB\n\nC");
  });
  it("survives the LinkedIn text conversion, so preview and publish keep the blank line", () => {
    expect(toLinkedInText(ensureParagraphBreaks("**Bold hook.**\nBody."))).toBe("Bold hook.\n\nBody.");
  });
});
