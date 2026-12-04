import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const generate = vi.fn();
const findBoard = vi.fn();
vi.mock("@/lib/providers", () => ({ getImageProvider: async () => ({ provider: { generate }, providerName: "fal" }) }));
vi.mock("./board-text", () => ({ findBoard: (...a: unknown[]) => findBoard(...a) }));

const { generateSceneBackground } = await import("./scene-quote-image");

const QUAD = { tl: { x: 0.2, y: 0.2 }, tr: { x: 0.8, y: 0.2 }, br: { x: 0.8, y: 0.7 }, bl: { x: 0.2, y: 0.7 } };
async function dataUrl(shade: number) {
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: shade, g: shade, b: shade } } }).png().toBuffer();
  return { images: [{ url: `data:image/png;base64,${png.toString("base64")}` }] };
}
const shadeOf = async (img: Buffer) => (await sharp(img).raw().toBuffer())[0];

beforeEach(() => { generate.mockReset(); findBoard.mockReset(); });

describe("generateSceneBackground", () => {
  it("keeps the first scene when its board is found", async () => {
    generate.mockResolvedValueOnce(await dataUrl(10));
    findBoard.mockResolvedValueOnce(QUAD);
    const bg = await generateSceneBackground("c", "prompt");
    expect(bg.tries).toBe(1);
    expect(bg.board).toEqual(QUAD);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("regenerates once and uses the second scene when that one has a board", async () => {
    generate.mockResolvedValueOnce(await dataUrl(10)).mockResolvedValueOnce(await dataUrl(200));
    findBoard.mockResolvedValueOnce(null).mockResolvedValueOnce(QUAD);
    const bg = await generateSceneBackground("c", "prompt");
    expect(bg.tries).toBe(2);
    expect(bg.board).toEqual(QUAD);
    expect(await shadeOf(bg.image)).toBe(200);
    expect(generate.mock.calls[1][0].prompt).toBe(generate.mock.calls[0][0].prompt);
  });

  it("never tries a third time, and falls back to the first scene without a board", async () => {
    generate.mockResolvedValueOnce(await dataUrl(10)).mockResolvedValueOnce(await dataUrl(200)).mockResolvedValue(await dataUrl(90));
    findBoard.mockResolvedValue(null);
    const bg = await generateSceneBackground("c", "prompt");
    expect(generate).toHaveBeenCalledTimes(2);
    expect(bg.tries).toBe(2);
    expect(bg.board).toBeNull();
    expect(await shadeOf(bg.image)).toBe(10);
  });

  it("keeps the first scene when the second generation fails", async () => {
    generate.mockResolvedValueOnce(await dataUrl(10)).mockRejectedValueOnce(new Error("provider down"));
    findBoard.mockResolvedValue(null);
    const bg = await generateSceneBackground("c", "prompt");
    expect(bg.tries).toBe(2);
    expect(bg.board).toBeNull();
    expect(await shadeOf(bg.image)).toBe(10);
  });
});
