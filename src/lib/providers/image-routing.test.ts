import { describe, expect, it } from "vitest";
import { getEffectiveProvider, routeImageStyle } from "./image-routing";

describe("getEffectiveProvider", () => {
  it("sends photography styles to fal.ai, since the Imagen 3 route returns no images", () => {
    expect(getEffectiveProvider(routeImageStyle("editorial_photo", false).provider)).toBe("fal_flux");
  });
  it("leaves other providers alone", () => {
    expect(getEffectiveProvider("openai_gpt_image")).toBe("openai_gpt_image");
    expect(getEffectiveProvider("fal_flux")).toBe("fal_flux");
  });
});
