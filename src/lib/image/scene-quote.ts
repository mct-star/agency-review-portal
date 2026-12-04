/**
 * Scene Quote Generator
 *
 * Creates images where hook text appears IN a real-world scene:
 * - Written on a whiteboard in a hospital corridor
 * - Displayed on a billboard in a city
 * - Chalked on a blackboard in a boardroom
 * - Written on a post-it note on a desk
 * - Projected on a screen in a conference room
 *
 * Two-step process:
 * 1. The company image provider generates the scene with a blank surface
 * 2. The hook is written ON the board as marker handwriting (board-text.ts)
 *    when the board can be found; otherwise it goes in a clean framed
 *    caption under the scene. There is no grey box over the photo
 *    (Michael, 4 Dec 2026).
 *
 * The scene context adapts to the company's industry:
 * - Healthcare: hospital whiteboard, clinic waiting room screen
 * - Fintech: trading floor display, bank lobby screen
 * - Construction: site office whiteboard, project board
 * - Generic: coffee shop chalkboard, office post-it, city billboard
 */

import sharp from "sharp";
import satori from "satori";
import React from "react";
import { readFileSync } from "fs";
import { join } from "path";
import { writeOnBoard, type BoardQuad } from "./board-text";

// ============================================================
// Types
// ============================================================

export interface SceneQuoteConfig {
  /** The hook text to overlay */
  text: string;
  /** The background scene image (Buffer or URL) */
  backgroundImage: Buffer;
  /** Accent colour for any decorative elements */
  accentColor?: string;
  /** The blank board's corners in the background, when one was found. */
  board?: BoardQuad | null;
  /** Output dimensions */
  width?: number;
  height?: number;
}

export interface SceneQuoteResult {
  buffer: Buffer;
  mimeType: string;
  width: number;
  height: number;
  /** Where the hook went: written on the board, or the caption fallback. */
  textPlacement: "board" | "caption";
}

// ============================================================
// Scene prompt templates by industry
// ============================================================

export function getScenePrompt(industry?: string, topic?: string): string {
  const topicHint = topic ? ` The scene should subtly relate to: ${topic.slice(0, 80)}.` : "";

  if (industry?.toLowerCase().includes("healthcare") || industry?.toLowerCase().includes("medical") || industry?.toLowerCase().includes("pharma")) {
    // Each asks for one blank, evenly lit whiteboard with all four corners in
    // view, so the hook can be written on it (see board-text.ts).
    const scenes = [
      `A large, completely blank white dry-erase whiteboard on the wall of a busy modern hospital corridor, seen from slightly to one side. The whiteboard is the main subject, in the centre of the frame, covering about half of the image, with a thin aluminium frame and all four corners in view. Its white surface is empty and evenly lit. To one side the corridor recedes, softly out of focus, with a hospital bed, a nurse in scrubs walking away and warm fluorescent ceiling lights. Realistic editorial photography, shallow depth of field.${topicHint}`,
      `A large, completely blank white dry-erase whiteboard on the wall behind a hospital nurses' station, seen from the front. The whiteboard is the main subject, in the centre of the frame, covering about half of the image, with a thin aluminium frame and all four corners in view. Its white surface is empty and evenly lit. Computer screens, folders and staff in scrubs are softly out of focus in the foreground and to the sides. Realistic editorial photography, shallow depth of field.${topicHint}`,
      `A large, completely blank white dry-erase whiteboard on the wall of a modern hospital meeting room, seen from slightly to one side. The whiteboard is the main subject, in the centre of the frame, covering about half of the image, with a thin aluminium frame and all four corners in view. Its white surface is empty and evenly lit. A table with coffee cups and medical folders is softly out of focus in the foreground. Warm natural light. Realistic editorial photography, shallow depth of field.${topicHint}`,
    ];
    return scenes[Math.floor(Math.random() * scenes.length)];
  }

  if (industry?.toLowerCase().includes("fintech") || industry?.toLowerCase().includes("finance") || industry?.toLowerCase().includes("banking")) {
    const scenes = [
      `A large digital display board in a modern financial trading floor. The screen shows a plain dark background, ready for text. Blurred trading screens and city skyline visible through windows. Cool blue lighting.${topicHint}`,
      `A glass-walled meeting room in a modern bank headquarters. A large whiteboard with a clean centre area. City skyline visible through floor-to-ceiling windows. Professional, minimal.${topicHint}`,
    ];
    return scenes[Math.floor(Math.random() * scenes.length)];
  }

  if (industry?.toLowerCase().includes("construction") || industry?.toLowerCase().includes("property") || industry?.toLowerCase().includes("building")) {
    const scenes = [
      `A project planning whiteboard in a construction site office. Hard hats and high-vis vests visible on hooks. The whiteboard has a clean centre area ready for text. Industrial lighting, realistic.${topicHint}`,
      `A large site noticeboard at a construction project entrance. The board has a clean centre section. Cranes and scaffolding visible in the background. Overcast sky, editorial photography.${topicHint}`,
    ];
    return scenes[Math.floor(Math.random() * scenes.length)];
  }

  // Generic / default scenes
  const scenes = [
    `A large chalkboard in a trendy coffee shop. The chalkboard has a clean centre area ready for text. Warm ambient lighting, coffee cups and plants in the soft background. Cosy, editorial photography.${topicHint}`,
    `A city billboard on a building wall, mostly blank with a clean centre area. Urban street scene with pedestrians walking past, blurred. Golden hour lighting. Cinematic photography.${topicHint}`,
    `A large glass window with morning condensation. A finger has cleared a space in the centre of the misted glass. City or nature visible through the cleared area. Warm morning light. Artistic photography.${topicHint}`,
    `A modern office with a large post-it note wall. One oversized post-it in the centre is blank and ready for text. Other colourful post-its around it are blurred. Creative workspace, warm lighting.${topicHint}`,
  ];
  return scenes[Math.floor(Math.random() * scenes.length)];
}

// ============================================================
// Font loading
// ============================================================

let _fontCache: ArrayBuffer | null = null;
function getFont(): ArrayBuffer {
  if (_fontCache) return _fontCache;
  const fontPath = join(process.cwd(), "src/lib/image/fonts/Poppins-ExtraBold.ttf");
  const buffer = readFileSync(fontPath);
  _fontCache = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  return _fontCache;
}

// ============================================================
// Main generator
// ============================================================

export async function generateSceneQuote(config: SceneQuoteConfig): Promise<SceneQuoteResult> {
  const width = config.width || 1080;
  const height = config.height || 1080;

  const background = await sharp(config.backgroundImage)
    .resize(width, height, { fit: "cover" })
    .png()
    .toBuffer();

  if (!config.text.trim()) throw new Error("A Scene Provocation image needs a hook.");
  if (config.board) {
    try {
      const buffer = await writeOnBoard(background, config.board, config.text);
      return { buffer, mimeType: "image/png", width, height, textPlacement: "board" };
    } catch (err) {
      console.warn("[scene-quote] Writing on the board failed, using the caption:", err);
    }
  }
  const buffer = await captionScene(background, config.text, config.accentColor || "#7C3AED", width, height);
  return { buffer, mimeType: "image/png", width, height, textPlacement: "caption" };
}

/**
 * The fallback when no board was found: the scene keeps its top three
 * quarters and the hook sits in a clean white caption panel under it, with a
 * thin brand-colour rule. Nothing is laid over the photo itself.
 */
async function captionScene(background: Buffer, text: string, accent: string, width: number, height: number): Promise<Buffer> {
  const panelH = Math.round(height * 0.27);
  const words = text.split(/\s+/).length;
  const fontSize = Math.round(width * (words <= 6 ? 0.06 : words <= 9 ? 0.052 : 0.046));
  const panel = React.createElement(
    "div",
    {
      style: {
        display: "flex", flexDirection: "column", width, height: panelH,
        backgroundColor: "#FFFFFF", borderTop: `${Math.max(4, Math.round(height * 0.006))}px solid ${accent}`,
        alignItems: "center", justifyContent: "center", padding: `0 ${Math.round(width * 0.07)}px`,
      },
    },
    React.createElement(
      "div",
      {
        style: {
          display: "flex", textAlign: "center", justifyContent: "center", color: "#111827",
          fontFamily: "Poppins", fontWeight: 800, fontSize, lineHeight: 1.2,
        },
      },
      text,
    ),
  );
  const svg = await satori(panel, {
    width,
    height: panelH,
    fonts: [{ name: "Poppins", data: getFont(), weight: 800, style: "normal" as const }],
  });
  const panelPng = await sharp(Buffer.from(svg)).png().toBuffer();
  const scene = await sharp(background).resize(width, height - panelH, { fit: "cover", position: "centre" }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: "#FFFFFF" } })
    .composite([{ input: scene, left: 0, top: 0 }, { input: panelPng, left: 0, top: height - panelH }])
    .png()
    .toBuffer();
}
