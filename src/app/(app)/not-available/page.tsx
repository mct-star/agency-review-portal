import Link from "next/link";
import type { Metadata } from "next";
import { NOT_FOR_VENUE } from "@/lib/hospitality/b2b-only";

export const metadata: Metadata = { title: "Not part of your tools | AGENCY" };

/**
 * Where a hospitality venue lands if it types the address of a business-to-business
 * page. The layout sends it here; see lib/hospitality/b2b-only.ts.
 */
export default function NotAvailablePage() {
  return (
    <div className="mx-auto max-w-xl space-y-5 pt-6 md:pt-12">
      <h1 className="workspace-title">{NOT_FOR_VENUE.title}</h1>
      <p className="workspace-description">{NOT_FOR_VENUE.body}</p>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Link
          href="/home"
          className="workspace-button"
        >
          Back to Home
        </Link>
        <Link
          href="/generate/quick"
          className="workspace-button workspace-button-secondary"
        >
          Write a post
        </Link>
      </div>
    </div>
  );
}
