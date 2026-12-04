import type { SupabaseClient } from "@supabase/supabase-js";
import { getImageProvider } from "@/lib/providers";
import { generateSceneQuote } from "./scene-quote";

/**
 * Makes a Scene Provocation image: a background scene from the company's own
 * image provider (fal.ai for AGENCY), with the hook composited on it.
 *
 * Until December 2026 the background came from Google's Imagen 3 endpoint,
 * which Google retired. Its fallback asked a text-only Gemini model for an
 * image, so every Scene Provocation came back with no image and the failure
 * was only logged. The company image provider is the same one every other
 * AI image on the platform uses.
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

/** Background only, so it can start before the post text exists. */
export async function generateSceneBackground(companyId: string, scenePrompt: string): Promise<Buffer> {
  const { provider, providerName } = await getImageProvider(companyId);
  // The Gemini image provider still calls the retired Imagen 3 endpoint.
  if (providerName === "gemini_imagen") throw new Error("This company's image provider (Gemini Imagen 3) is retired. Choose fal.ai in API Providers.");
  const result = await provider.generate({
    prompt: `${scenePrompt} No text, letters or numbers anywhere in the image.`,
    style: "editorial_photography",
    aspectRatio: "1:1",
    count: 1,
  });
  const url = result.images[0]?.url;
  if (!url) throw new Error("The image provider returned no image.");
  if (url.startsWith("data:")) return Buffer.from(url.split(",")[1], "base64");
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Could not download the generated image (${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

/** Composite the hook onto a background and store it. Returns the public URL. */
export async function finishSceneQuoteImage(input: Omit<SceneQuoteImageInput, "scenePrompt"> & { background: Buffer }): Promise<string> {
  const scene = await generateSceneQuote({ text: input.hook, backgroundImage: input.background, accentColor: input.accentColor });
  const storagePath = `images/${input.companyId}/quick/scene-quote-${Date.now()}.png`;
  const { error } = await input.supabase.storage.from("content-assets").upload(storagePath, scene.buffer, { contentType: "image/png", upsert: true });
  if (error) throw new Error(`Could not store the image: ${error.message}`);
  return input.supabase.storage.from("content-assets").getPublicUrl(storagePath).data.publicUrl;
}

export async function generateSceneQuoteImage(input: SceneQuoteImageInput): Promise<string> {
  const background = await generateSceneBackground(input.companyId, input.scenePrompt);
  return finishSceneQuoteImage({ ...input, background });
}
