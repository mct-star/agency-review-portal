"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { postDecision } from "@/lib/content/post-decision";
import type { ApprovalStatus } from "@/types/database";

interface ApprovalButtonsProps {
  pieceId: string;
  weekId: string;
  currentStatus: ApprovalStatus;
  /** Why approval is not allowed yet (an open writer's question), or null. */
  lockReason?: string | null;
}

export default function ApprovalButtons({
  pieceId,
  weekId,
  currentStatus,
  lockReason = null,
}: ApprovalButtonsProps) {
  const [loading, setLoading] = useState(false);
  const [changeComment, setChangeComment] = useState("");
  const [showChangeForm, setShowChangeForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  // The decision goes through the route that records it (version hash, who,
  // when) before the status changes. A refusal is shown, nothing is assumed.
  async function setStatus(status: ApprovalStatus, note?: string): Promise<boolean> {
    if (status !== "approved" && status !== "changes_requested") return false;
    const out = await postDecision(pieceId, status, note);
    if (!out.ok) {
      setError(`Not saved: ${out.error}. Nothing was approved.`);
      return false;
    }
    return true;
  }

  async function handleApprove() {
    setLoading(true);
    setError(null);
    const supabase = createClient();
    if (!(await setStatus("approved"))) { setLoading(false); return; }

    // Check if all pieces in the week are approved
    const { data: pieces } = await supabase
      .from("content_pieces")
      .select("approval_status")
      .eq("week_id", weekId);

    const allApproved = pieces?.every((p) => p.approval_status === "approved");

    if (allApproved) {
      await supabase
        .from("weeks")
        .update({ status: "approved" })
        .eq("id", weekId);
    }

    // Send notification
    await fetch("/api/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "piece_approved",
        weekId,
        contentPieceId: pieceId,
      }),
    });

    router.refresh();
    setLoading(false);
  }

  async function handleRequestChanges() {
    if (!changeComment.trim()) return;
    setLoading(true);
    setError(null);
    const supabase = createClient();
    if (!(await setStatus("changes_requested", changeComment.trim()))) { setLoading(false); return; }

    // Update week status
    await supabase
      .from("weeks")
      .update({ status: "changes_requested" })
      .eq("id", weekId);

    // Add comment
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      await supabase.from("comments").insert({
        content_piece_id: pieceId,
        user_id: user.id,
        body: changeComment,
      });
    }

    // Send notification
    await fetch("/api/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "changes_requested",
        weekId,
        contentPieceId: pieceId,
        comment: changeComment,
      }),
    });

    setShowChangeForm(false);
    setChangeComment("");
    router.refresh();
    setLoading(false);
  }

  return (
    <div className="workspace-panel p-5 sm:p-6">
      <h2 className="workspace-section-title">Your decision</h2>
      <p className="mb-5 mt-2 text-sm text-gray-500">Approve when you are happy with the content. This does not publish it.</p>
      {error && <p role="alert" className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {currentStatus === "approved" ? (
        <div role="status" className="flex items-center gap-2 rounded-lg bg-green-50 p-3 text-sm text-green-800">
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
          This content has been approved
        </div>
      ) : showChangeForm ? (
        <div className="space-y-3">
          <label htmlFor="review-feedback" className="block text-sm font-medium text-gray-700">What needs to change?</label>
          <textarea
            id="review-feedback"
            autoFocus
            value={changeComment}
            onChange={(e) => setChangeComment(e.target.value)}
            placeholder="Describe the changes needed..."
            rows={3}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-3 text-base"
          />
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleRequestChanges}
              disabled={loading || !changeComment.trim()}
              className="workspace-button"
            >
              {loading ? "Sending..." : "Request changes"}
            </button>
            <button
              onClick={() => setShowChangeForm(false)}
              disabled={loading}
              className="workspace-button workspace-button-secondary"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3 xl:flex-col">
          {lockReason && (
            <p id="approval-lock" className="w-full rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {lockReason} <a href="#questions-for-you" className="font-medium underline">Go to the questions</a>
            </p>
          )}
          <button
            onClick={handleApprove}
            disabled={loading || !!lockReason}
            aria-describedby={lockReason ? "approval-lock" : undefined}
            className="workspace-button"
          >
            {loading ? "Approving..." : "Approve content"}
          </button>
          <button
            onClick={() => setShowChangeForm(true)}
            disabled={loading}
            className="workspace-button workspace-button-secondary"
          >
            Request changes
          </button>
        </div>
      )}
    </div>
  );
}
