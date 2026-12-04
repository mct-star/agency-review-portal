import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { getImageProvider } from "@/lib/providers";
import { generateSceneQuote } from "./scene-quote";
import { findBoard, type BoardQuad } from "./board-text";

/**
 * Makes a Scene Provocation image: a background scene from the company's own
 * image provider (fal.ai for AGENCY), with the hook composited on it.
 *
 * Until December 2026 the background came from Google's Imagen 3 endpoint,
 * which Google retired. Its fallback asked a text-only Gemini model for an
 * image, so every Scene Provocation came back with no image and the failure
 * was only logged. The company image provider is the same one every other
 * AI image on the platform uses.
 *
 * The hook is written on the scene's whiteboard in marker when the board can
 * be found, and goes in a framed caption otherwise; the result says which.
 */
export interface SceneQuoteImageInput {
  supabase: SupabaseClient;
  companyId: string;
  hook: string;
  scenePrompt: string;
  accentColor: string;
}

/** The hook as it goes on the image: first line, no markdown, at most 12 words. */
export function sceneHook(firstLine: string): string {
  const clean = firstLine
    .replace(/\*\*/g, "")
    .replace(/\*/g, "")
    .replace(/^#+\s*/, "")
    .replace(/^["“”]|["“”]$/g, "")
    .trim();
  const words = clean.split(/\s+/);
  return words.length > 12 ? words.slice(0, 12).join(" ") : clean;
}

export interface SceneBackground {
  image: Buffer;
  /** The blank board's corners, or null when none was found with confidence. */
  board: BoardQuad | null;
  /** How many scenes were generated: 2 when the first had no usable board (Michael, 4 Dec 2026: "Yes, regenerate once"). */
  tries: 1 | 2;
}

/** Where the hook went: the board on the first scene, the board on the regenerated scene, or the caption. */
export type ScenePlacement = "board" | "board_retry" | "caption";

export interface SceneQuoteImage {
  url: string;
  textPlacement: ScenePlacement;
}

/**
 * Background only, so it can start before the post text exists. The board is
 * located here too, so that work also runs while the writer works. When the
 * first scene has no board that can be found reliably, one more scene is
 * generated straight away with the same prompt (the provider picks a new
 * seed); if that has none either, the first scene is used with the caption.
 * There is never a third scene.
 */
export async function generateSceneBackground(companyId: string, scenePrompt: string): Promise<SceneBackground> {
  const { provider, providerName } = await getImageProvider(companyId);
  // The Gemini image provider still calls the retired Imagen 3 endpoint.
  if (providerName === "gemini_imagen") throw new Error("This company's image provider (Gemini Imagen 3) is retired. Choose fal.ai in API Providers.");

  const scene = async (): Promise<Omit<SceneBackground, "tries">> => {
    const result = await provider.generate({
      prompt: `${scenePrompt} No text, letters or numbers anywhere in the image.`,
      style: "editorial_photography",
      aspectRatio: "1:1",
      count: 1,
    });
    const url = result.images[0]?.url;
    if (!url) throw new Error("The image provider returned no image.");
    let image: Buffer;
    if (url.startsWith("data:")) image = Buffer.from(url.split(",")[1], "base64");
    else {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Could not download the generated image (${res.status}).`);
      image = Buffer.from(await res.arrayBuffer());
    }
    // Square it once here, so the board is found on the same pixels it is written on.
    image = await sharp(image).resize(1080, 1080, { fit: "cover" }).png().toBuffer();
    const board = await findBoard(image).catch((err) => {
      console.warn("[scene-quote] Board detection failed:", err);
      return null;
    });
    return { image, board };
  };

  const first = await scene();
  if (first.board) return { ...first, tries: 1 };
  console.info("[scene-quote] No board found in the first scene; generating one more.");
  const second = await scene().catch((err) => {
    console.warn("[scene-quote] The second scene failed:", err);
    return null;
  });
  if (second?.board) return { ...second, tries: 2 };
  return { ...first, tries: 2 };
}

/** Put the hook on a background and store it. Returns the public URL and where the hook went. */
export async function finishSceneQuoteImage(input: Omit<SceneQuoteImageInput, "scenePrompt"> & { background: SceneBackground }): Promise<SceneQuoteImage> {
  const scene = await generateSceneQuote({ text: input.hook, backgroundImage: input.background.image, board: input.background.board, accentColor: input.accentColor });
  const storagePath = `images/${input.companyId}/quick/scene-quote-${Date.now()}.png`;
  const { error } = await input.supabase.storage.from("content-assets").upload(storagePath, scene.buffer, { contentType: "image/png", upsert: true });
  if (error) throw new Error(`Could not store the image: ${error.message}`);
  const textPlacement: ScenePlacement = scene.textPlacement === "caption" ? "caption" : input.background.tries === 2 ? "board_retry" : "board";
  console.info(`[scene-quote] hook placed: ${textPlacement} (scenes generated: ${input.background.tries})`);
  return { url: input.supabase.storage.from("content-assets").getPublicUrl(storagePath).data.publicUrl, textPlacement };
}

export async function generateSceneQuoteImage(input: SceneQuoteImageInput): Promise<SceneQuoteImage> {
  const background = await generateSceneBackground(input.companyId, input.scenePrompt);
  return finishSceneQuoteImage({ ...input, background });
}
