import { describe, expect, it } from "vitest";
import { sceneHook } from "./scene-quote-image";

describe("sceneHook", () => {
  it("strips markdown and quotes from the hook line", () => {
    expect(sceneHook("**\"Your launch did not fail. Your demand did.\"**")).toBe("Your launch did not fail. Your demand did.");
  });
  it("keeps at most twelve words", () => {
    expect(sceneHook("one two three four five six seven eight nine ten eleven twelve thirteen")).toBe("one two three four five six seven eight nine ten eleven twelve");
  });
});
