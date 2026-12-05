"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import type { User } from "@/types/database";
import {
  COMPLEXITY_RANK,
  HOME_HREF,
  PLAN_RANK,
  sectionsFor,
  type StrategyState,
  type ComplexityLevel,
  type NavItem,
  type PlanTier,
} from "@/app/(app)/nav";

export interface SidebarProps {
  user: User;
  platformLogoUrl?: string | null;
  companyPlan?: string;
  complexity?: string;
  /** Which pack of post types the company writes. Hospitality gets a shorter, plainer menu. */
  postPack?: string;
  /** Drafts and photos waiting for approval, shown beside "Waiting for you". */
  waitingCount?: number;
  /** Where the strategy stands. Done or sourced elsewhere takes "1. Strategise" off the menu. */
  strategy?: StrategyState;
  /** Replaces the default desktop layout classes (the phone drawer uses its own). */
  className?: string;
}

// ── Phase colours ────────────────────────────────────────────

// Phase label colours tuned for WCAG AA contrast at 10px text.
// text-*-600 shades (3.0-3.6:1) fail; -700/-800 give ≥4.5:1 on white.
const PHASE_COLORS: Record<number, { dot: string; active: string; label: string }> = {
  1: { dot: "bg-violet-500", active: "bg-violet-50 text-violet-700", label: "text-violet-700" },
  2: { dot: "bg-blue-500", active: "bg-blue-50 text-blue-700", label: "text-blue-700" },
  3: { dot: "bg-amber-500", active: "bg-amber-50 text-amber-700", label: "text-amber-800" },
  4: { dot: "bg-emerald-500", active: "bg-emerald-50 text-emerald-700", label: "text-emerald-700" },
};

// ── SVG icon paths ───────────────────────────────────────────

const icons: Record<string, string> = {
  grid: "M4 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5Zm10 0a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5ZM4 15a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4Zm10 0a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4Z",
  calendar:
    "M6 2a1 1 0 0 0-1 1v1H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-1V3a1 1 0 1 0-2 0v1H7V3a1 1 0 0 0-1-1Zm0 6h12v10H6V8Z",
  building:
    "M4 3a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3Zm4 3h2v2H8V6Zm6 0h-2v2h2V6ZM8 10h2v2H8v-2Zm6 0h-2v2h2v-2ZM8 14h2v2H8v-2Zm4 0h2v2h-2v-2Z",
  users:
    "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM6 8a6 6 0 1 1 12 0A6 6 0 0 1 6 8Zm-2 12a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6 2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z",
  sparkle:
    "M12 2L14.09 8.26L20 9.27L15.55 13.97L16.91 20L12 16.9L7.09 20L8.45 13.97L4 9.27L9.91 8.26L12 2Z",
  calendarView:
    "M8 2v4M16 2v4M3 9h18M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01",
  send: "M2.01 21L23 12 2.01 3 2 10l15 2-15 2z",
  zap: "M13 2L3 14h9l-1 8 10-12h-9l1-8z",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  key: "M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78ZM15.5 7.5l2 2L21 6l-3-3-3.5 3.5 2 2Z",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z",
  shield:
    "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  shieldCheck:
    "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z M9 12l2 2 4-4",
  lock: "M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z",
  chart: "M4 20V10M10 20V4M16 20v-7M2 20h20",
  layout: "M3 4h18v6H3zM3 14h8v6H3zM15 14h6v6h-6z",
  compass: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16Zm3.5-12.5l-5 2-2 5 5-2 2-5Z",
  checkCircle: "M9 12l2 2 4-4m6 2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  quote: "M6 17h3l2-4V7H5v6h3l-2 4Zm8 0h3l2-4V7h-6v6h3l-2 4Z",
  mic: "M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8",
  video:
    "M22 8l-6 4 6 4V8ZM4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z",
  scissors:
    "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12",
  image:
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM21 15l-5-5L5 21",
};

export default function Sidebar({ user, platformLogoUrl, companyPlan = "free", complexity = "advanced", postPack, waitingCount = 0, strategy, className }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isAdmin = user.role === "admin";
  const canPublish = isAdmin || (user.can_publish ?? false);
  const planRank = PLAN_RANK[(companyPlan as PlanTier) || "free"] ?? 0;
  const complexityRank = COMPLEXITY_RANK[(complexity as ComplexityLevel) || "advanced"] ?? 2;

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
  }

  function isActive(href: string): boolean {
    if (pathname === href) return true;
    if (href === "/setup" && /^\/setup\/[^/]+\/social(?:\/|$)/.test(pathname)) return false;
    if (href === "/generate" && pathname.startsWith("/generate/quick")) return false;
    if (pathname.startsWith(href + "/")) return true;
    if (href === "/review" && pathname.startsWith("/content/")) return true;
    if (href === "/compliance" && pathname.startsWith("/compliance/")) return true;
    if (href === "/strategy" && pathname.startsWith("/strategy/")) return true;
    return false;
  }

  const sections = sectionsFor(user, postPack, { strategy });

  function isVisible(item: NavItem): boolean {
    return (
      (!item.adminOnly || isAdmin) &&
      // A publisher-only item needs the publish right and a plan that
      // includes it: it is hidden, not shown locked, otherwise.
      (!item.publisherOnly ||
        (canPublish && (isAdmin || !item.minPlan || planRank >= (PLAN_RANK[item.minPlan] ?? 0)))) &&
      (isAdmin || !item.minComplexity || complexityRank >= COMPLEXITY_RANK[item.minComplexity])
    );
  }

  function isLocked(item: NavItem): boolean {
    return !isAdmin && !!item.minPlan && planRank < (PLAN_RANK[item.minPlan] ?? 0);
  }

  // Only one menu item is highlighted: the longest visible href that matches.
  const activeHref = sections
    .flatMap((section) => section.items)
    .filter((item) => isVisible(item) && !isLocked(item) && isActive(item.href))
    .map((item) => item.href)
    .sort((a, b) => b.length - a.length)[0];

  return (
    <aside className={className ?? "flex h-screen w-[248px] flex-col border-r border-gray-200 bg-white"}>
      {/* Brand */}
      <div className="flex min-h-[96px] items-center border-b border-gray-200 px-5 py-5">
        {platformLogoUrl ? (
          <div>
            <img
              src={platformLogoUrl}
              alt="Platform"
              className="h-7 max-w-[140px] object-contain"
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = "none";
              }}
            />
            <p className="mt-2 text-xs text-gray-500">Content Platform</p>
          </div>
        ) : (
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-gray-900">AGENCY</h2>
            <p className="mt-1 text-xs text-gray-600">Content Platform</p>
          </div>
        )}
      </div>

      {/* Home, journey phases and settings */}
      <nav aria-label="Main navigation" className="flex-1 space-y-3 overflow-y-auto px-3 pt-3 pb-3">
        {/* Home */}
        <div className="space-y-0.5 pt-0">
          <Link
            href={HOME_HREF}
            aria-current={pathname === HOME_HREF ? "page" : undefined}
            className={`workspace-nav-link flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
              pathname === HOME_HREF
                ? "bg-violet-50 text-violet-700"
                : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-4 0a1 1 0 01-1-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 01-1 1h-2z" />
            </svg>
            Home
          </Link>
        </div>
        {sections.map((section) => {
          const visibleItems = section.items.filter(isVisible);
          if (visibleItems.length === 0) return null;

          const phaseColor = section.phase ? PHASE_COLORS[section.phase] : null;

          return (
            <div key={section.title} className="pt-2">
              <div className="flex items-center gap-2 px-3 pb-1.5">
                {phaseColor && (
                  <div className={`h-1.5 w-1.5 rounded-full ${phaseColor.dot}`} />
                )}
                <p className="text-xs font-medium text-gray-500">
                  {section.phase ? `${section.phase}. ${section.title}` : section.title}
                </p>
              </div>
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const active = item.href === activeHref;
                  const locked = !isAdmin && item.minPlan && planRank < (PLAN_RANK[item.minPlan] ?? 0);

                  if (locked) {
                    return (
                      <Link
                        key={item.href}
                        href={`/upgrade?feature=${encodeURIComponent(item.label)}&plan=${item.minPlan || "pro"}`}
                        aria-label={`${item.label}, upgrade required`}
                        className="workspace-nav-link flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-gray-500 hover:bg-gray-50 hover:text-gray-900"
                      >
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                          <path d={icons[item.icon]} />
                        </svg>
                        <span className="flex-1">{item.label}</span>
                        <svg aria-hidden="true" className="h-3.5 w-3.5 text-gray-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d={icons.lock} />
                        </svg>
                      </Link>
                    );
                  }

                  const activeClass = phaseColor
                    ? phaseColor.active
                    : "bg-gray-100 text-gray-900";

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={`workspace-nav-link flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${
                        active
                          ? activeClass
                          : item.highlight
                          ? "text-gray-700 hover:bg-violet-50 hover:text-gray-900 [&>svg]:text-violet-700"
                          : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                      }`}
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                        <path d={icons[item.icon]} />
                      </svg>
                      <span className="flex-1">{item.label}</span>
                      {item.href === "/approvals" && waitingCount > 0 && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" aria-label={`${waitingCount} waiting`}>{waitingCount}</span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* User info + plan badge */}
      <div className="border-t border-gray-200 px-5 py-4">
        <div className="flex items-center justify-between">
          <p className="truncate text-sm font-medium text-gray-900">
            {user.full_name || user.email}
          </p>
          <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${
            isAdmin ? "bg-violet-100 text-violet-800" :
            companyPlan === "agency" ? "bg-violet-100 text-violet-800" :
            companyPlan === "pro" ? "bg-violet-100 text-violet-700" :
            companyPlan === "starter" ? "bg-blue-100 text-blue-700" :
            "bg-gray-100 text-gray-500"
          }`}>
            {isAdmin ? "Admin" : (companyPlan || "free").charAt(0).toUpperCase() + (companyPlan || "free").slice(1)}
          </span>
        </div>
        <p className="truncate text-xs text-gray-500">{user.email}</p>
        <button
          onClick={handleSignOut}
          className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-gray-600 underline-offset-2 hover:text-gray-900 hover:underline"
        >
          Sign out
        </button>
      </div>
    </aside>
  );
}
