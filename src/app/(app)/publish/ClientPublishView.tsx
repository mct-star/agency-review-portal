"use client";

import MetricoolExportButton from "@/components/weeks/MetricoolExportButton";
import PublishingWorkspace from "@/components/publishing/PublishingWorkspace";

type Piece = { id: string; title: string | null; content_type: string; week_id: string | null };
type Week = { id: string; date_start: string; date_end: string };
// Week dates are plain YYYY-MM-DD; noon keeps the day stable in every time zone.
const shortDate = (date: string, withYear = false) => new Date(date + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" as const } : {}) });

/** Company publishers share the content-first flow; approved downloads remain available to reviewers. */
export default function ClientPublishView({ userId, companyId, canPublish, weeks, pieces, isHospitality = false, downloadsUnavailable = false }: {
  userId: string; companyId: string; canPublish: boolean; weeks: Week[]; pieces: Piece[]; isHospitality?: boolean; downloadsUnavailable?: boolean;
}) {
  return <div className="space-y-6">
    <div><p className="workspace-eyebrow">Review and publish</p><h1 className="workspace-title">Publish content</h1></div>
    <PublishingWorkspace key={companyId} userId={userId} companyId={companyId} canPublish={canPublish} isHospitality={isHospitality} />
    <section className="workspace-panel space-y-3 p-5 sm:p-6">
      <h2 className="workspace-section-title">Download approved posts</h2>
      {downloadsUnavailable ? <p role="alert" className="text-sm text-amber-800">Approved downloads could not be loaded. Reload this page to try again.</p> : weeks.length === 0 ? <p className="text-sm text-gray-600">No approved weekly downloads are available.</p> : <ul className="space-y-3">{weeks.map((week) => <li key={week.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 px-4 py-3 text-sm"><span>{shortDate(week.date_start, week.date_start.slice(0, 4) !== week.date_end.slice(0, 4))} to {shortDate(week.date_end, true)} | <span className="tabular-nums text-gray-600">{pieces.filter((piece) => piece.week_id === week.id).length} approved posts</span></span><MetricoolExportButton weekId={week.id} draft={false} /></li>)}</ul>}
    </section>
  </div>;
}
