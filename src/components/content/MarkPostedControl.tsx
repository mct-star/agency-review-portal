"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";

export type PostedRecord = { url: string | null; at: string | null };

interface Props {
  pieceId: string;
  posted: PostedRecord | null;
  /** Called after the post is recorded, so a list can reload its own status. */
  onMarked?: () => void;
  compact?: boolean;
}

/**
 * Paste the link to a LinkedIn post made by hand. The portal reads the post id,
 * records the post as published and the daily figures job then reads its own
 * figures. This never posts to LinkedIn.
 */
export default function MarkPostedControl({ pieceId, posted, onMarked, compact = false }: Props) {
  const router = useRouter();
  const inputId = useId();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function mark() {
    if (busy || !url.trim()) return;
    setBusy(true); setError(null); setNote(null);
    try {
      const res = await fetch("/api/publish/mark-posted", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pieceId, url: url.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not mark this post as posted.");
      setDone(true);
      if (data.authorChecked === false) setNote("Recorded, but the portal could not confirm this post is from your own profile or page. Check the link is to your own post.");
      onMarked?.();
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not mark this post as posted.");
    } finally { setBusy(false); }
  }

  if (posted || done) {
    const when = posted?.at ? new Date(posted.at).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short" }) : null;
    return (
      <div className={compact ? "text-sm" : "text-sm space-y-1"} data-testid="mark-posted-done">
        <p className="font-medium text-emerald-800">Marked as posted{when ? ` | ${when}` : ""}</p>
        {posted?.url && <a href={posted.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-violet-700 underline">View the post on LinkedIn</a>}
        <p className="text-gray-600">Its figures are read once a day.</p>
        {note && <p role="status" className="text-amber-800">{note}</p>}
      </div>
    );
  }

  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void mark(); }} data-testid="mark-posted-form">
      <label htmlFor={inputId} className="block text-sm font-medium">Link to the LinkedIn post</label>
      <div className="flex flex-wrap gap-2">
        <input id={inputId} type="url" inputMode="url" value={url} onChange={(event) => { setUrl(event.target.value); setError(null); }}
          placeholder="https://www.linkedin.com/posts/..." maxLength={2000} disabled={busy}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 text-sm" />
        <button type="submit" disabled={busy || !url.trim()} className="workspace-button disabled:opacity-50">{busy ? "Saving..." : "Mark as posted"}</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  );
}
