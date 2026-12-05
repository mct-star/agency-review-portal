import { pieceFeed } from "@/lib/content/feed";
import { toLinkedInText } from "./post-text";

/**
 * Tracking tags for website links in LinkedIn posts and first comments.
 * utm_content is the portal piece id, so GA4 can say which post a visit,
 * signup or download came from. Applied after markdown is stripped and only
 * to what is published or previewed, never to the stored body, so the
 * recorded approval of the text is unaffected.
 */

export type UtmMedium = "social-personal" | "social-company";

export interface UtmContext {
  pieceId: string;
  /** ISO week label, for example 2026-W49. */
  campaign: string;
  medium: UtmMedium;
}

const LONDON_DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });

/** ISO week of a date as `YYYY-Www`, with the ISO year (week 1 holds the first Thursday). The calendar day is the one in London. */
export function isoWeekLabel(date: Date): string {
  const parts = Object.fromEntries(LONDON_DAY.formatToParts(date).map((p) => [p.type, p.value]));
  const d = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The campaign week for a piece: the week of its scheduled date (YYYY-MM-DD), else this week. */
export function campaignWeekFor(scheduledDate: string | null | undefined, now: Date = new Date()): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(scheduledDate || "");
  const day = m ? new Date(`${m[1]}T12:00:00Z`) : null;
  return isoWeekLabel(day && !Number.isNaN(day.getTime()) ? day : now);
}

export function utmMediumFor(platform: string): UtmMedium {
  return platform === "linkedin_company" ? "social-company" : "social-personal";
}

const WEBSITE_HOSTS = new Set(["agencymedicalmarketing.com", "www.agencymedicalmarketing.com"]);
// A link runs through letters, digits and combining marks in any script plus the usual ASCII URL characters.
// It ends at whitespace, a bracket or quote, or any other character (curly quotes, ellipsis, dashes, emoji).
const URL_PATTERN = /https?:\/\/[\p{L}\p{N}\p{M}\\\-._~:/?#[\]@!$&()*+,;=%]+/gu;
const TRAILING = /[.,;:!?)\]]+$/;

function tagOne(raw: string, ctx: UtmContext): string {
  const trail = raw.match(TRAILING)?.[0] ?? "";
  const link = trail ? raw.slice(0, -trail.length) : raw;
  let url: URL;
  try { url = new URL(link); } catch { return raw; }
  if (!WEBSITE_HOSTS.has(url.hostname.toLowerCase())) return raw;
  // If the parser would rewrite the host or path as written (case, backslashes, dot segments), leave the link alone.
  const written = link.match(/^https?:\/\/([^/?#]*)([^?#]*)/);
  if (!written || written[1] !== url.host || (written[2] || "/") !== url.pathname) return raw;
  url.searchParams.set("utm_source", "linkedin");
  url.searchParams.set("utm_medium", ctx.medium);
  url.searchParams.set("utm_campaign", ctx.campaign);
  url.searchParams.set("utm_content", ctx.pieceId);
  return url.toString() + trail;
}

/** Adds the four tags to every agencymedicalmarketing.com link in the text. Other sites are left alone. */
export function tagWebsiteLinks(text: string, ctx: UtmContext): string {
  if (!ctx.pieceId || !ctx.campaign) throw new Error("Tracking tags need a piece id and a campaign");
  return text.replace(URL_PATTERN, (m) => tagOne(m, ctx));
}

/** The LinkedIn feed a post type goes to: the company page for agency_ types, otherwise the spokesperson's own feed. */
export function platformForPostType(postType: string | null | undefined): "linkedin_company" | "linkedin_personal" {
  return pieceFeed(postType) === "company_page" ? "linkedin_company" : "linkedin_personal";
}

/** The context for one piece on one feed, or null when no campaign week was recorded (jobs queued before tagging went live stay as queued). */
export function utmContextFor(pieceId: string, platform: string, campaign: string | null | undefined): UtmContext | null {
  return campaign ? { pieceId, campaign, medium: utmMediumFor(platform) } : null;
}

/** The reader's text (markdown stripped) with tracking tags on its website links; untagged when there is no context. */
export function toTaggedLinkedInText(markdown: string, ctx: UtmContext | null): string {
  const plain = toLinkedInText(markdown);
  return ctx ? tagWebsiteLinks(plain, ctx) : plain;
}
