"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useCallback } from "react";

const FILTER_OPTIONS = [
  { label: "All", value: "" },
  { label: "Awaiting review", value: "pending" },
  { label: "Approved", value: "approved" },
  { label: "Changes requested", value: "changes_requested" },
] as const;

export default function ReviewFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const requestedFilter = searchParams.get("status") || "";
  const currentFilter = FILTER_OPTIONS.some(option => option.value === requestedFilter) ? requestedFilter : "";
  const currentSearch = searchParams.get("q") || "";

  const updateParams = useCallback(
    (key: string, value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value) {
        params.set(key, value);
      } else {
        params.delete(key);
      }
      router.push(`${pathname}?${params.toString()}`);
    },
    [router, pathname, searchParams]
  );

  return (
    <div className="workspace-panel flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4">
      {/* Search */}
      <form className="relative w-full sm:max-w-sm sm:flex-1" onSubmit={(e) => { e.preventDefault(); updateParams("q", new FormData(e.currentTarget).get("q") as string); }}>
        <svg
          className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
          />
        </svg>
        <input
          key={currentSearch}
          name="q"
          type="search"
          aria-label="Search weeks and posts"
          placeholder="Search weeks and posts"
          defaultValue={currentSearch}
          className="min-h-12 w-full rounded-lg border border-gray-200 bg-white py-2 pl-10 pr-[4.5rem] text-ellipsis text-base text-gray-900 placeholder-gray-500"
        />
        <button type="submit" className="absolute right-1 top-1/2 -translate-y-1/2 min-h-11 rounded-md px-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100">Search</button>
      </form>

      {/* Filter buttons */}
      <div className="-mx-1 flex w-full gap-1 overflow-x-auto py-1.5 pl-1 pr-6 [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)] sm:mx-0 sm:w-auto sm:flex-wrap sm:px-0 sm:pr-0 sm:[mask-image:none]" aria-label="Filter by status">
        {FILTER_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={currentFilter === option.value}
            onClick={() => updateParams("status", option.value)}
            className={`min-h-11 shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              currentFilter === option.value
                ? "bg-violet-100 text-violet-900"
                : "text-gray-600 hover:bg-gray-100"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      {(currentFilter || currentSearch) && <button type="button" className="workspace-button workspace-button-quiet" onClick={() => router.push(pathname)}>Clear filters</button>}
    </div>
  );
}
