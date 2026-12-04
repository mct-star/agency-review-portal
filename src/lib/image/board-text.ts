/**
 * Writes a hook ON a whiteboard in a generated scene, as dark marker
 * handwriting that follows the board's angle, instead of laying a grey box
 * over the photo (Michael's feedback on the Scene Provocation image, 4 Dec 2026).
 *
 * The image model never spells the words. The scene is generated with a blank
 * board; this module finds the board's four corners, renders the hook in a
 * marker font with exact spelling, and warps it onto the board. When the board
 * cannot be found with confidence, the caller uses the framed caption instead.
 *
 * Font: Permanent Marker (Font Diner, Apache License 2.0, see
 * fonts/PermanentMarker-LICENSE.txt), free for commercial use.
 */

import sharp from "sharp";
import satori from "satori";
import React from "react";
import { readFileSync } from "fs";
import { join } from "path";

export interface Point { x: number; y: number }
/** Board corners as fractions (0 to 1) of the image width and height. */
export interface BoardQuad {
  tl: Point; tr: Point; br: Point; bl: Point;
  /**
   * The board's own pixels as found (a grid, 1 = board), so ink is
   * only drawn where the board is visible: a person or object standing in
   * front of it hides the writing, as it would in life.
   */
  visible?: { width: number; height: number; data: Uint8Array };
}

// ============================================================
// Finding the board
// ============================================================

const GRID = 256;

/**
 * Finds a large, bright, flat, near-white surface near the centre of the
 * image and returns its corners, or null when there is no such surface or
 * the shape found is not a clean four-sided board.
 */
export async function findBoard(image: Buffer): Promise<BoardQuad | null> {
  const { data } = await sharp(image)
    .resize(GRID, GRID, { fit: "fill" })
    .blur(1)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return findBoardInPixels(data, GRID, GRID);
}

/** Pure part of findBoard, on raw RGB pixels, so it can be tested without images. */
export function findBoardInPixels(rgb: Uint8Array | Buffer, width: number, height: number): BoardQuad | null {
  const n = width * height;
  const lum = new Float32Array(n);
  const sat = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    sat[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }

  // Seeds on a grid over the middle of the frame; the board is asked for there.
  // Every region found is tested, and the largest clean board wins: the
  // largest region alone is often a pale wall around the board.
  let best: BoardQuad | null = null;
  let bestArea = 0;
  const visited = new Uint8Array(n);
  for (let sy = 0.3; sy <= 0.71; sy += 0.1) {
    for (let sx = 0.3; sx <= 0.71; sx += 0.1) {
      const seed = Math.floor(sy * height) * width + Math.floor(sx * width);
      if (visited[seed] || lum[seed] < 150 || sat[seed] > 40) continue;
      const region = floodFill(lum, sat, width, height, seed);
      let area = 0;
      for (let i = 0; i < n; i++) if (region[i]) { area++; visited[i] = 1; }
      if (area <= bestArea) continue;
      const found = quadOf(region, width, height, area / n);
      const quad = found && trimAtFrameLines(lum, width, height, found, region, { x: (seed % width + 0.5) / width, y: (Math.floor(seed / width) + 0.5) / height });
      if (!quad) continue;
      // Compare boards by what is left after trimming, not by the raw region.
      const kept = regionInside(region, width, height, quad);
      if (kept <= bestArea) continue;
      best = { ...quad, visible: { width, height, data: visibleBoard(region, lum, sat, width, height) } };
      bestArea = kept;
    }
  }
  return best;
}

/** The corners of a region, or null when it is not a clean board. */
function quadOf(region: Uint8Array, width: number, height: number, fraction: number): BoardQuad | null {
  if (fraction < 0.1 || fraction > 0.8) return null;
  // A region that runs off the edge of the frame is a wall, not a board.
  const margin = 2;
  let tl = { x: 0, y: 0, s: Infinity }, br = { x: 0, y: 0, s: -Infinity };
  let tr = { x: 0, y: 0, s: -Infinity }, bl = { x: 0, y: 0, s: Infinity };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!region[y * width + x]) continue;
      if (x < margin || y < margin || x >= width - margin || y >= height - margin) return null;
      const sum = x + y, diff = x - y;
      if (sum < tl.s) tl = { x, y, s: sum };
      if (sum > br.s) br = { x, y, s: sum };
      if (diff > tr.s) tr = { x, y, s: diff };
      if (diff < bl.s) bl = { x, y, s: diff };
    }
  }
  const quad: BoardQuad = {
    tl: { x: tl.x / width, y: tl.y / height },
    tr: { x: (tr.x + 1) / width, y: tr.y / height },
    br: { x: (br.x + 1) / width, y: (br.y + 1) / height },
    bl: { x: bl.x / width, y: (bl.y + 1) / height },
  };
  return isCleanQuad(quad, fraction) ? quad : null;
}

/**
 * The region with its enclosed holes filled. Glare, a smudge or a lighting
 * step inside the board leaves holes the ink must still cover; anything that
 * really stands in front of the board (a person, a monitor) reaches the edge
 * of the frame, so it is connected to the outside and stays out.
 */
export function fillHoles(region: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(width * height);
  const stack: number[] = [];
  const push = (i: number) => { if (!region[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
  for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { push(y * width); push(y * width + width - 1); }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width, y = (i / width) | 0;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (y > 0) push(i - width);
    if (y < height - 1) push(i + width);
  }
  const filled = new Uint8Array(width * height);
  for (let i = 0; i < filled.length; i++) filled[i] = outside[i] ? 0 : 1;
  return filled;
}

/**
 * The pixels the ink may cover: the board region with its holes filled, plus
 * any pixel that still looks like board (pale, unsaturated, within reach of
 * the board's own brightness). A lighting gradient or a smudge can stop the
 * region growing early, and the ink must not vanish there; a person, a
 * monitor or scrubs are dark or coloured, so they stay out.
 */
export function visibleBoard(region: Uint8Array, lum: Float32Array, sat: Float32Array, width: number, height: number): Uint8Array {
  const visible = fillHoles(region, width, height);
  let sum = 0, count = 0;
  for (let i = 0; i < region.length; i++) if (region[i]) { sum += lum[i]; count++; }
  const floor = (count ? sum / count : 255) - 70;
  // Grow out from the board through smooth, board-like pixels only: an
  // outline (a white coat's edge, a monitor's frame) stops it, so a pale
  // person in front is not reached.
  const stack: number[] = [];
  for (let i = 0; i < visible.length; i++) if (visible[i]) stack.push(i);
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width, y = (i / width) | 0;
    for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]) {
      if (j < 0 || visible[j]) continue;
      if (lum[j] < floor || sat[j] > 45 || Math.abs(lum[j] - lum[i]) > 4) continue; // the same edge test as floodFill
      visible[j] = 1;
      stack.push(j);
    }
  }
  return visible;
}

/**
 * A blank board has no straight line across it. When the region leaked over
 * a pale frame into the wall or a tray beyond (live run, 4 Dec 2026: the last
 * line of the hook was written below the board), the frame shows as a line
 * running across the quad as a dark line or a step. The quad is cut back to the band
 * between such lines that holds the seed (the board is asked for in the
 * middle of the frame); null when what is left is not a clean board. A frame
 * fainter than about 6 levels, or a leak thinner than about 6% of the quad
 * at its edge, is not caught; the 5% inset in writeOnBoard covers the latter.
 */
export function trimAtFrameLines(lum: Float32Array, width: number, height: number, quad: BoardQuad, region: Uint8Array, seed: Point): BoardQuad | null {
  // Each cut straightens the view of the board, which can show a line the
  // first view smeared (a leak along one edge after another was cut), so cut
  // again until nothing changes, at most three times.
  let current: BoardQuad | null = quad;
  for (let pass = 0; pass < 3 && current; pass++) {
    const next = trimOnce(lum, width, height, current, region, seed, quad);
    if (next === current) break;
    current = next;
  }
  return current;
}

function trimOnce(lum: Float32Array, width: number, height: number, quad: BoardQuad, region: Uint8Array, seed: Point, original: BoardQuad): BoardQuad | null {
  const R = 96;
  const toPx = (p: Point) => ({ x: p.x * width, y: p.y * height });
  const h = homography(UNIT, [quad.tl, quad.tr, quad.br, quad.bl].map(toPx));
  const at = (x: number, y: number) => {
    const cx = Math.min(width - 1, Math.max(0, x)), cy = Math.min(height - 1, Math.max(0, y));
    const x0 = Math.min(width - 2, Math.floor(cx)), y0 = Math.min(height - 2, Math.floor(cy));
    const fx = cx - x0, fy = cy - y0, i = y0 * width + x0;
    return (lum[i] * (1 - fx) + lum[i + 1] * fx) * (1 - fy) + (lum[i + width] * (1 - fx) + lum[i + width + 1] * fx) * fy;
  };
  const flat = new Float32Array(R * R);
  for (let v = 0; v < R; v++) for (let u = 0; u < R; u++) {
    const p = applyHomography(h, { x: (u + 0.5) / R, y: (v + 0.5) / R });
    flat[v * R + u] = at(p.x, p.y);
  }
  // Where the seed sits on the flat board: the band that holds it is the board.
  const s = applyHomography(homography([quad.tl, quad.tr, quad.br, quad.bl].map(toPx), UNIT), toPx(seed));
  // A row (or column) is a frame line when a dark valley runs across most of
  // it, on average as well as pixel by pixel. Glare is a bright ridge, and
  // noise averages out, so neither cuts the board.
  // Where a row or column of this view falls on the ORIGINAL quad, so the
  // soft-step allowance stays within the original's outer quarter however
  // many passes run (repeated soft cuts must not eat into the middle).
  const fromOriginal = homography([original.tl, original.tr, original.br, original.bl].map(toPx), UNIT);
  const onOriginal = (x: number, y: number) => applyHomography(fromOriginal, applyHomography(h, { x, y }));
  const outerRow = (c: number) => { const v = onOriginal(0.5, (c + 0.5) / R).y; return v < 0.25 || v > 0.75; };
  const outerCol = (c: number) => { const u = onOriginal((c + 0.5) / R, 0.5).x; return u < 0.25 || u > 0.75; };
  const lineAt = (along: (k: number, t: number) => number, at: number, isOuter: (c: number) => boolean) => {
    // A frame is a dark line (darker than both sides; the shoulders of a
    // bright streak do not count) or a lasting step in brightness: the change
    // over rows 3 to 5, 6 to 10 and 11 to 16 each side must each hold, which
    // glare and the shadow of an arm (they come back to the board's level)
    // fail. Away from the quad's edge the step must also be sharp, most of it
    // within two rows, since lighting changes slowly; near the edge a soft step
    // counts, as that is where a leak past a blurred frame shows and a cut
    // costs little board. Steps are only measured where the near rows lie
    // inside the quad, so its own border never counts.
    const valley = (c: number, t: number) => Math.min(along(c - 2, t), along(c + 2, t)) - along(c, t);
    const span = (c: number, t: number, from: number, to: number) => {
      let d = 0;
      for (let o = from; o <= to; o++) d += along(Math.min(R - 1, c + o), t) - along(Math.max(0, c - o), t);
      return d / (to - from + 1);
    };
    const isLine = new Uint8Array(R);
    for (let c = 4; c < R - 4; c++) {
      let hits = 0, sum = 0, ups = 0, downs = 0;
      const outer = isOuter(c);
      for (let t = 0; t < R; t++) {
        const v = valley(c, t); sum += v; if (v > 4) hits++;
        if (c < 7 || c > R - 8) continue;
        const d = span(c, t, 3, 8);
        if (Math.abs(d) <= 12) continue;
        // It must hold near, middle and far, each on its own: a fading tail of
        // glare passes on average but fails the near rows.
        if (![span(c, t, 3, 5), span(c, t, 6, 10), span(c, t, 11, 16)].every((x) => Math.sign(x) === Math.sign(d) && Math.abs(x) > 12)) continue;
        if (!outer && Math.abs(along(c + 2, t) - along(c - 2, t)) < 0.6 * Math.abs(d)) continue;
        if (d > 0) ups++; else downs++;
      }
      if ((hits >= 0.6 * R && sum / R > 3) || ups >= 0.6 * R || downs >= 0.6 * R) isLine[c] = 1;
    }
    const line = new Uint8Array(R);
    for (let k = 6; k < R - 6; k++) line[k] = isLine[k - 1] | isLine[k] | isLine[k + 1];
    // The run of line-free rows holding the seed, or nearest to it when the
    // seed sits on a line.
    let k0 = Math.min(R - 1, Math.max(0, Math.floor(at * R)));
    for (let o = 0; o < R && line[k0]; o++) {
      if (k0 - o >= 0 && !line[k0 - o]) k0 -= o;
      else if (k0 + o < R && !line[k0 + o]) k0 += o;
    }
    if (line[k0]) return [0, 1];
    let a = k0, b = k0;
    while (a > 0 && !line[a - 1]) a--;
    while (b < R && !line[b]) b++;
    return [a / R, b / R];
  };
  const [v0, v1] = lineAt((k, t) => flat[Math.min(R - 1, Math.max(0, k)) * R + t], s.y, outerRow);
  const [u0, u1] = lineAt((k, t) => flat[t * R + Math.min(R - 1, Math.max(0, k))], s.x, outerCol);
  if (v0 === 0 && v1 === 1 && u0 === 0 && u1 === 1) return quad;
  const back = (x: number, y: number) => { const p = applyHomography(h, { x, y }); return { x: p.x / width, y: p.y / height }; };
  const trimmed: BoardQuad = { tl: back(u0, v0), tr: back(u1, v0), br: back(u1, v1), bl: back(u0, v1) };
  return isCleanQuad(trimmed, regionInside(region, width, height, trimmed) / (width * height)) ? trimmed : null;
}

/** How many region pixels fall inside a (convex) quad. */
function regionInside(region: Uint8Array, width: number, height: number, q: BoardQuad): number {
  const p = [q.tl, q.tr, q.br, q.bl].map((c) => ({ x: c.x * width, y: c.y * height }));
  let count = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!region[y * width + x]) continue;
    const px = x + 0.5, py = y + 0.5;
    let inside = true;
    for (let i = 0; i < 4 && inside; i++) {
      const a = p[i], b = p[(i + 1) % 4];
      if ((b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x) < 0) inside = false;
    }
    if (inside) count++;
  }
  return count;
}

const UNIT: Point[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

/** Region growing that stops at edges (the board's frame) and at colour drift. */
function floodFill(lum: Float32Array, sat: Float32Array, width: number, height: number, seed: number): Uint8Array {
  const region = new Uint8Array(width * height);
  const stack = [seed];
  const seedLum = lum[seed];
  region[seed] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width, y = (i / width) | 0;
    const neighbours = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1];
    for (const j of neighbours) {
      if (j < 0 || region[j]) continue;
      if (Math.abs(lum[j] - lum[i]) > 4) continue; // an edge
      if (Math.abs(lum[j] - seedLum) > 45 || lum[j] < 135 || sat[j] > 45) continue;
      region[j] = 1;
      stack.push(j);
    }
  }
  return region;
}

function polygonArea(q: BoardQuad): number {
  const p = [q.tl, q.tr, q.br, q.bl];
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    a += p[i].x * p[j].y - p[j].x * p[i].y;
  }
  return Math.abs(a) / 2;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** True when the corners describe a board we can safely write on. */
export function isCleanQuad(q: BoardQuad, regionFraction: number): boolean {
  const area = polygonArea(q);
  if (area <= 0) return false;
  // The region must fill its corners' outline: a blob or an L shape fails.
  if (regionFraction / area < 0.9) return false;
  const top = dist(q.tl, q.tr), bottom = dist(q.bl, q.br);
  const left = dist(q.tl, q.bl), right = dist(q.tr, q.br);
  if (Math.min(top, bottom, left, right) < 0.2) return false;
  // Not too stretched by perspective, and roughly upright.
  if (Math.max(top, bottom) / Math.min(top, bottom) > 2) return false;
  if (Math.max(left, right) / Math.min(left, right) > 2) return false;
  const aspect = (top + bottom) / (left + right);
  if (aspect < 0.6 || aspect > 3) return false;
  // Convex, corners in order.
  const p = [q.tl, q.tr, q.br, q.bl];
  for (let i = 0; i < 4; i++) {
    const a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) <= 0) return false;
  }
  return true;
}

// ============================================================
// Perspective
// ============================================================

/**
 * The 3x3 homography (as 8 numbers, h33 = 1) taking the four source points
 * to the four destination points.
 */
export function homography(src: Point[], dst: Point[]): number[] {
  const a: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: u, y: v } = dst[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  return solve(a, b);
}

function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    [m[c], m[pivot]] = [m[pivot], m[c]];
    if (Math.abs(m[c][c]) < 1e-12) throw new Error("Degenerate board corners");
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

export function applyHomography(h: number[], p: Point): Point {
  const w = h[6] * p.x + h[7] * p.y + 1;
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

// ============================================================
// Writing
// ============================================================

let markerFont: ArrayBuffer | null = null;
function getMarkerFont(): ArrayBuffer {
  if (markerFont) return markerFont;
  const buf = readFileSync(join(process.cwd(), "src/lib/image/fonts/PermanentMarker-Regular.ttf"));
  markerFont = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return markerFont;
}

/** Intermediate images are never stored, so they skip compression (most of the time was spent compressing them). */
const FAST_PNG = { compressionLevel: 0 } as const;

/** Dark blue marker ink. */
const INK = { r: 22, g: 40, b: 110 };

/** The hook in marker, white on transparent, filling a flat board-shaped area. */
async function renderHandwriting(text: string, width: number, height: number): Promise<Buffer> {
  const font = getMarkerFont();
  const boxW = Math.round(width * 0.84);
  const boxH = Math.round(height * 0.74);
  // First guess from the area the text has to fill, then shrink until it fits.
  let fontSize = Math.min(Math.sqrt((boxW * boxH * 0.6) / Math.max(text.length, 1)) / 0.55, boxH / 2);
  // Taller than the box, so text that overflows shows as too tall and is shrunk.
  const canvasH = Math.round(height * 1.3);
  for (let attempt = 0; attempt < 8; attempt++) {
    const svg = await satori(
      React.createElement(
        "div",
        { style: { display: "flex", width, height: canvasH, alignItems: "flex-start", justifyContent: "center" } },
        React.createElement(
          "div",
          {
            style: {
              display: "flex", width: boxW, justifyContent: "center", textAlign: "center",
              fontFamily: "Marker", fontSize, lineHeight: 1.12, color: "white",
            },
          },
          text,
        ),
      ),
      { width, height: canvasH, fonts: [{ name: "Marker", data: font, weight: 400, style: "normal" as const }] },
    );
    const png = await sharp(Buffer.from(svg)).png(FAST_PNG).toBuffer();
    const trimmed = await sharp(png).trim({ threshold: 1 }).toBuffer({ resolveWithObject: true }).catch(() => null);
    // Nothing drawn (an empty hook, or no glyphs in the font): let the caller use the caption.
    if (!trimmed) throw new Error("The hook rendered as nothing in the marker font.");
    const { width: tw, height: th } = trimmed.info;
    // A long word may run a little past the wrap width; the board's margin absorbs that.
    if ((th <= boxH && tw <= width * 0.9) || attempt === 7) {
      // Centre the written block on the board, a touch above the middle, as people write.
      const left = Math.round((width - tw) / 2);
      const top = Math.max(0, Math.round((height - th) / 2 - height * 0.03));
      const placed = await sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: trimmed.data, left, top }])
        .png(FAST_PNG)
        .toBuffer();
      // A slight slope, as a hand writes; sharp applies composite last, so this is a second pass.
      return sharp(placed)
        .rotate(-1.2, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .resize(width, height, { fit: "cover" })
        .png(FAST_PNG)
        .toBuffer();
    }
    // Text height falls faster than the font size (fewer lines), so the plain ratio converges in one or two steps.
    fontSize *= Math.min(0.95, boxH / th, (width * 0.9) / tw);
  }
  throw new Error("unreachable");
}

/**
 * Writes the hook on the board in `background` (already at its final size).
 * The ink follows the board's perspective, has a little texture and is
 * multiplied into the board, so the board's lighting shows through it.
 */
export async function writeOnBoard(background: Buffer, quad: BoardQuad, text: string): Promise<Buffer> {
  const meta = await sharp(background).metadata();
  const W = meta.width!, H = meta.height!;
  const px = (p: Point) => ({ x: p.x * W, y: p.y * H });
  // Keep the writing off the frame.
  const centre = { x: (quad.tl.x + quad.tr.x + quad.br.x + quad.bl.x) / 4, y: (quad.tl.y + quad.tr.y + quad.br.y + quad.bl.y) / 4 };
  const inset = (p: Point) => px({ x: p.x + (centre.x - p.x) * 0.05, y: p.y + (centre.y - p.y) * 0.05 });
  const corners = [inset(quad.tl), inset(quad.tr), inset(quad.br), inset(quad.bl)];

  const flatW = 1200;
  const boardAspect = (dist(corners[0], corners[1]) + dist(corners[3], corners[2])) / (dist(corners[0], corners[3]) + dist(corners[1], corners[2]));
  const flatH = Math.round(flatW / boardAspect);
  const handwriting = await renderHandwriting(text, flatW, flatH);
  const { data: mask } = await sharp(handwriting).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });

  // Output pixel -> flat writing pixel.
  const toFlat = homography(corners, [{ x: 0, y: 0 }, { x: flatW, y: 0 }, { x: flatW, y: flatH }, { x: 0, y: flatH }]);
  const minX = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x))));
  const maxX = Math.min(W - 1, Math.ceil(Math.max(...corners.map((c) => c.x))));
  const minY = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y))));
  const maxY = Math.min(H - 1, Math.ceil(Math.max(...corners.map((c) => c.y))));

  const ink = Buffer.alloc(W * H * 4);
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const [h0, h1, h2, h3, h4, h5, h6, h7] = toFlat;
  for (let y = minY; y <= maxY; y++) {
    const cy = y + 0.5;
    for (let x = minX; x <= maxX; x++) {
      // applyHomography, inlined: this loop runs for every pixel of the board.
      const cx = x + 0.5;
      const w = h6 * cx + h7 * cy + 1;
      const fx = (h0 * cx + h1 * cy + h2) / w - 0.5;
      const fy = (h3 * cx + h4 * cy + h5) / w - 0.5;
      if (fx < 0 || fy < 0 || fx >= flatW - 1 || fy >= flatH - 1) continue;
      const x0 = fx | 0, y0 = fy | 0, dx = fx - x0, dy = fy - y0;
      const i = y0 * flatW + x0;
      const a = (mask[i] * (1 - dx) + mask[i + 1] * dx) * (1 - dy) + (mask[i + flatW] * (1 - dx) + mask[i + flatW + 1] * dx) * dy;
      if (a < 1) continue;
      const o = (y * W + x) * 4;
      // Marker ink is never perfectly even.
      ink[o] = INK.r; ink[o + 1] = INK.g; ink[o + 2] = INK.b;
      ink[o + 3] = Math.round(a * (0.8 + 0.12 * noise()));
    }
  }
  const blurred = await sharp(ink, { raw: { width: W, height: H, channels: 4 } }).blur(0.6).raw().toBuffer();
  if (quad.visible) {
    // Hide the ink wherever the board is covered. The grid is scaled up and
    // softened so the edge of whoever stands in front stays natural.
    const { width: gw, height: gh, data } = quad.visible;
    const visible = await sharp(Buffer.from(data.map((v) => (v ? 255 : 0))), { raw: { width: gw, height: gh, channels: 1 } })
      .resize(W, H, { fit: "fill", kernel: "cubic" })
      .blur(1.5)
      .extractChannel(0)
      .raw()
      .toBuffer();
    for (let i = 0; i < W * H; i++) blurred[i * 4 + 3] = Math.round((blurred[i * 4 + 3] * visible[i]) / 255);
  }
  const inkLayer = await sharp(blurred, { raw: { width: W, height: H, channels: 4 } }).png(FAST_PNG).toBuffer();
  return sharp(background).composite([{ input: inkLayer, blend: "multiply" }]).png().toBuffer();
}
