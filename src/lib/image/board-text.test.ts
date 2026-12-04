import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { applyHomography, findBoardInPixels, homography, isCleanQuad, writeOnBoard, type BoardQuad } from "./board-text";
import { generateSceneQuote } from "./scene-quote";

const W = 256;

/** A grey wall with a white board inside a dark frame, the board given by its corners in pixels. */
function scene(corners: [number, number][], wall = 120): Uint8Array {
  const rgb = new Uint8Array(W * W * 3).fill(wall);
  const inside = (x: number, y: number, inset: number) => {
    // Point in convex polygon, shrunk by `inset` pixels from each edge.
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4];
      const len = Math.hypot(bx - ax, by - ay);
      if (((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / len < inset) return false;
    }
    return true;
  };
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      if (inside(x, y, 3)) rgb.fill(235, o, o + 3);
      else if (inside(x, y, 0)) rgb.fill(60, o, o + 3);
    }
  }
  return rgb;
}

describe("findBoardInPixels", () => {
  it("finds a straight-on board", () => {
    const q = findBoardInPixels(scene([[40, 50], [216, 50], [216, 200], [40, 200]]), W, W)!;
    expect(q).not.toBeNull();
    expect(q.tl.x).toBeCloseTo(43 / W, 1);
    expect(q.br.y).toBeCloseTo(197 / W, 1);
  });

  it("finds a board seen at an angle", () => {
    const q = findBoardInPixels(scene([[110, 60], [230, 20], [230, 230], [110, 190]]), W, W)!;
    expect(q).not.toBeNull();
    expect(q.tr.y).toBeLessThan(q.tl.y);
    expect(q.br.y).toBeGreaterThan(q.bl.y);
  });

  it("refuses a bright wall that runs off the frame", () => {
    expect(findBoardInPixels(new Uint8Array(W * W * 3).fill(230), W, W)).toBeNull();
  });

  it("prefers the board over a pale wall around it", () => {
    const q = findBoardInPixels(scene([[60, 60], [196, 60], [196, 190], [60, 190]], 190), W, W);
    expect(q).not.toBeNull();
  });

  it("refuses a dark scene", () => {
    expect(findBoardInPixels(new Uint8Array(W * W * 3).fill(40), W, W)).toBeNull();
  });
});

describe("isCleanQuad", () => {
  const square: BoardQuad = { tl: { x: 0.2, y: 0.2 }, tr: { x: 0.8, y: 0.2 }, br: { x: 0.8, y: 0.7 }, bl: { x: 0.2, y: 0.7 } };
  it("accepts a filled rectangle", () => expect(isCleanQuad(square, 0.3)).toBe(true));
  it("refuses a region that does not fill its corners", () => expect(isCleanQuad(square, 0.2)).toBe(false));
  it("refuses a sliver", () => expect(isCleanQuad({ ...square, bl: { x: 0.2, y: 0.3 }, br: { x: 0.8, y: 0.3 } }, 0.06)).toBe(false));
  it("refuses corners out of order", () => expect(isCleanQuad({ ...square, tr: square.bl, bl: square.tr }, 0.3)).toBe(false));
});

describe("homography", () => {
  it("maps each corner where it was asked to", () => {
    const src = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
    const dst = [{ x: 10, y: 20 }, { x: 90, y: 5 }, { x: 95, y: 80 }, { x: 12, y: 60 }];
    const h = homography(src, dst);
    src.forEach((p, i) => {
      const m = applyHomography(h, p);
      expect(m.x).toBeCloseTo(dst[i].x, 6);
      expect(m.y).toBeCloseTo(dst[i].y, 6);
    });
  });
});

describe("writing the hook", () => {
  const board: BoardQuad = { tl: { x: 0.2, y: 0.2 }, tr: { x: 0.8, y: 0.2 }, br: { x: 0.8, y: 0.7 }, bl: { x: 0.2, y: 0.7 } };
  const white = () => sharp({ create: { width: 540, height: 540, channels: 3, background: "#F2F2F2" } }).png().toBuffer();

  it("puts dark ink inside the board and nowhere else", async () => {
    const out = await writeOnBoard(await white(), board, "Ten hospital accounts can hide a medtech launch problem.");
    const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let inside = 0, outside = 0;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const o = (y * info.width + x) * 3;
        if (data[o] > 150) continue;
        const fx = x / info.width, fy = y / info.height;
        if (fx > 0.2 && fx < 0.8 && fy > 0.2 && fy < 0.7) inside++; else outside++;
      }
    }
    expect(inside).toBeGreaterThan(1000);
    expect(outside).toBe(0);
  });

  it("writes on the board when one was found, and says so", async () => {
    const result = await generateSceneQuote({ text: "Your best rep is not the problem.", backgroundImage: await white(), board, width: 540, height: 540 });
    expect(result.textPlacement).toBe("board");
  });

  it("uses the framed caption when no board was found", async () => {
    const result = await generateSceneQuote({ text: "Your best rep is not the problem.", backgroundImage: await white(), board: null, width: 540, height: 540 });
    expect(result.textPlacement).toBe("caption");
    const meta = await sharp(result.buffer).metadata();
    expect(meta.width).toBe(540);
    expect(meta.height).toBe(540);
  });
});

describe("empty hooks", () => {
  it("refuses to make a scene image with no hook", async () => {
    const bg = await sharp({ create: { width: 200, height: 200, channels: 3, background: "#EEE" } }).png().toBuffer();
    await expect(generateSceneQuote({ text: "  ", backgroundImage: bg, board: null })).rejects.toThrow();
  });
});

describe("someone standing in front of the board", () => {
  it("keeps the ink off them and on the visible board", async () => {
    // A white board over the middle, with a dark figure covering its right third.
    const size = 256, px = new Uint8Array(size * size * 3).fill(110);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 3;
      if (x >= 40 && x < 216 && y >= 50 && y < 200) px.fill(x >= 160 && y >= 90 ? 30 : 235, o, o + 3);
    }
    const image = await sharp(Buffer.from(px), { raw: { width: size, height: size, channels: 3 } }).resize(540, 540).png().toBuffer();
    const { data } = await sharp(image).resize(size, size, { fit: "fill" }).blur(1).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const board = findBoardInPixels(data, size, size);
    expect(board?.visible).toBeDefined();
    // Write across the whole board, as if the corners had been found, so the figure sits under the text.
    const quad: BoardQuad = { tl: { x: 40 / size, y: 50 / size }, tr: { x: 216 / size, y: 50 / size }, br: { x: 216 / size, y: 200 / size }, bl: { x: 40 / size, y: 200 / size }, visible: board!.visible };
    const out = await writeOnBoard(image, quad, "Ten hospital accounts can hide a medtech launch problem.");
    const before = await sharp(image).removeAlpha().raw().toBuffer();
    const after = await sharp(out).removeAlpha().raw().toBuffer();
    // Inside the figure nothing changes; on the open board, ink appears.
    let figureChanged = 0, boardInked = 0;
    for (let y = 0; y < 540; y++) for (let x = 0; x < 540; x++) {
      const gx = (x / 540) * size, gy = (y / 540) * size, o = (y * 540 + x) * 3;
      const diff = Math.abs(after[o] - before[o]);
      if (gx > 168 && gx < 210 && gy > 100 && gy < 195 && diff > 12) figureChanged++;
      if (gx > 50 && gx < 150 && gy > 60 && gy < 190 && after[o] < 120) boardInked++;
    }
    expect(boardInked).toBeGreaterThan(500);
    expect(figureChanged).toBe(0);
  });
});

describe("fillHoles", () => {
  it("fills glare inside the board but keeps out what reaches the frame edge", async () => {
    const { fillHoles } = await import("./board-text");
    const w = 20, h = 20, r = new Uint8Array(w * h);
    for (let y = 4; y < 16; y++) for (let x = 4; x < 16; x++) r[y * w + x] = 1;
    r[8 * w + 8] = 0; r[8 * w + 9] = 0; // glare spot inside the board
    for (let y = 10; y < 16; y++) r[y * w + 14] = 0; // a figure entering from below
    for (let y = 16; y < 20; y++) r[y * w + 14] = 0;
    const f = fillHoles(r, w, h);
    expect(f[8 * w + 8]).toBe(1);
    expect(f[8 * w + 9]).toBe(1);
    expect(f[12 * w + 14]).toBe(0);
    expect(f[2 * w + 2]).toBe(0);
  });
});
