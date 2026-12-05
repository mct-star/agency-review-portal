"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { dateInWeek } from "@/lib/calendar/schedule";
import { UnscheduledCount } from "./CalendarCounts";

/**
 * The planning board (27 Sept 2026): posts sent to review wait in the
 * Unscheduled tray as thumbnails; drag one onto any day of the next four
 * weeks, or back to the tray. On a phone, tap a thumbnail, then tap a day.
 * Placing a post sets its week, day and date together (PATCH
 * /api/calendar/reschedule with a date). Approval stays in Review; the
 * coloured edge shows where each post stands.
 */

interface PlanPiece {
  id: string;
  title: string;
  post_type: string | null;
  approval_status: string;
  week_id: string;
  day_of_week: string | null;
  scheduled_date: string | null;
  markdown_body: string;
  cover_image_url: string | null;
}
interface PlanWeekRow { id: string; week_number: number; date_start: string; date_end: string }

const WEEKS_SHOWN = 4;
const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const EDGE: Record<string, string> = {
  approved: "border-l-4 border-l-green-500",
  changes_requested: "border-l-[6px] border-l-amber-500",
  pending: "border-l-4 border-l-gray-400 [border-left-style:dashed]",
};
const STATUS_LABEL: Record<string, string> = {
  approved: "Approved",
  changes_requested: "Changes requested",
  pending: "Awaiting review",
};

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function addDaysIso(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
}
function mondayOf(date: string): string {
  const js = new Date(`${date}T12:00:00`).getDay();
  return addDaysIso(date, js === 0 ? -6 : 1 - js);
}
function shortDate(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
function firstLine(md: string): string {
  const line = (md || "").split("\n").map((l) => l.replace(/[#*_>`]/g, "").trim()).find(Boolean) || "";
  return line.length > 90 ? `${line.slice(0, 88)}...` : line;
}
function label(slug: string | null): string {
  return (slug || "post").replace(/_/g, " ");
}

function Thumb({ piece, selected, onSelect }: { piece: PlanPiece; selected: boolean; onSelect: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: piece.id, data: { piece } });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={onSelect}
      title={`${label(piece.post_type)}, ${STATUS_LABEL[piece.approval_status] || piece.approval_status}. Tap, then tap a day.`}
      className={`group cursor-grab rounded-md border border-gray-200 ${EDGE[piece.approval_status] || EDGE.pending} shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-1 ${
        selected ? "bg-violet-50 ring-2 ring-violet-600 ring-offset-1" : "bg-white hover:shadow"
      } ${isDragging ? "opacity-40" : ""}`}
    >
      <ThumbBody piece={piece} />
    </div>
  );
}

function ThumbBody({ piece }: { piece: PlanPiece }) {
  return (
    <div className="flex gap-2 p-1.5">
      {piece.cover_image_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={piece.cover_image_url} alt="" className="h-12 w-10 flex-shrink-0 rounded object-cover bg-gray-100" loading="lazy" />
      ) : (
        <div className="flex h-12 w-10 flex-shrink-0 items-center justify-center rounded bg-violet-50 text-xs font-semibold uppercase tracking-wide text-violet-800 ring-1 ring-inset ring-violet-100">
          Text
        </div>
      )}
      <div className="min-w-0">
        <p className="truncate text-xs font-semibold capitalize text-gray-800">{label(piece.post_type)}</p>
        <p className="line-clamp-2 text-xs leading-snug text-gray-600">{firstLine(piece.markdown_body) || piece.title}</p>
      </div>
    </div>
  );
}

function DropZone({ id, date, className, children, onTap }: {
  id: string; date: string | null; className: string; children: React.ReactNode; onTap: () => void;
}) {
  const { isOver, setNodeRef } = useDroppable({ id, data: { date } });
  return (
    <div
      ref={setNodeRef}
      onClick={(e) => { if (e.target === e.currentTarget) onTap(); }}
      className={`${className} ${isOver ? "outline outline-2 outline-dashed outline-violet-500 -outline-offset-2" : ""}`}
    >
      {children}
    </div>
  );
}

export default function PlanBoard({ companyId, companyName }: { companyId: string; companyName: string }) {
  const [start, setStart] = useState(() => mondayOf(iso(new Date())));
  const [weeks, setWeeks] = useState<PlanWeekRow[]>([]);
  const [pieces, setPieces] = useState<PlanPiece[]>([]);
  const [tray, setTray] = useState<PlanPiece[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<PlanPiece | null>(null);
  const today = iso(new Date());

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const end = addDaysIso(start, WEEKS_SHOWN * 7 - 1);
      const res = await fetch(`/api/calendar?companyId=${companyId}&start=${start}&end=${end}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not load the plan");
      setWeeks(json.weeks || []);
      setPieces(json.pieces || []);
      setTray(json.unscheduled || []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the plan");
    } finally {
      setLoading(false);
    }
  }, [companyId, start]);

  useEffect(() => { load(); }, [load]);

  // Each placed post's date: its scheduled date, else its day in its week.
  const byDate = useMemo(() => {
    const weekStart = new Map(weeks.map((w) => [w.id, w.date_start]));
    const map: Record<string, PlanPiece[]> = {};
    for (const p of pieces) {
      const date = p.scheduled_date || dateInWeek(weekStart.get(p.week_id) || "", p.day_of_week);
      if (!date) continue;
      (map[date] ||= []).push(p);
    }
    return map;
  }, [pieces, weeks]);

  const all = useMemo(() => [...tray, ...pieces], [tray, pieces]);

  async function place(pieceId: string, date: string | null) {
    const piece = all.find((p) => p.id === pieceId);
    if (!piece) return;
    setSelected(null);
    const current = piece.scheduled_date || null;
    const inTray = tray.some((p) => p.id === pieceId);
    if ((date === null && inTray) || (date !== null && date === current)) return;

    // Move it on screen straight away; the server's answer settles it.
    const moved = { ...piece, scheduled_date: date, day_of_week: date ? piece.day_of_week : null };
    const before = { tray, pieces };
    if (date === null) {
      setPieces((ps) => ps.filter((p) => p.id !== pieceId));
      setTray((ts) => [moved, ...ts.filter((p) => p.id !== pieceId)]);
    } else {
      setTray((ts) => ts.filter((p) => p.id !== pieceId));
      setPieces((ps) => [...ps.filter((p) => p.id !== pieceId), moved]);
    }
    try {
      const res = await fetch("/api/calendar/reschedule", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pieceId, date }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Could not move it");
      setError(null);
      if (date !== null) {
        setPieces((ps) => ps.map((p) => (p.id === pieceId ? { ...p, week_id: json.week_id, day_of_week: json.day_of_week, scheduled_date: json.scheduled_date } : p)));
      }
    } catch (e) {
      setTray(before.tray);
      setPieces(before.pieces);
      setError(e instanceof Error ? e.message : "Could not move it");
    }
  }

  function onDragStart(e: DragStartEvent) {
    setDragging((e.active.data.current?.piece as PlanPiece) || null);
  }
  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    if (!e.over) return;
    place(String(e.active.id), (e.over.data.current?.date as string | null) ?? null);
  }

  const weekRows = Array.from({ length: WEEKS_SHOWN }, (_, i) => addDaysIso(start, i * 7));
  const weekFor = (monday: string) => weeks.find((w) => w.week_number > 0 && w.date_start <= addDaysIso(monday, 6) && w.date_end >= monday);
  const tapTarget = (date: string | null) => () => { if (selected) place(selected, date); };

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-base font-semibold text-gray-900">{companyName} | Four-week plan | {shortDate(start)} to {new Date(addDaysIso(start, WEEKS_SHOWN * 7 - 1) + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</h2>
            <p className="max-w-prose text-sm text-gray-600" aria-live="polite">
              {selected ? "Now tap a day, or the tray, to place it." : "Drag a post onto a day. On a phone, tap it, then tap a day."}
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white">
            <button onClick={() => setStart(addDaysIso(start, -7))} className="min-h-11 min-w-11 rounded-lg px-2.5 py-1.5 text-sm text-gray-600 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-1" aria-label="Earlier week"><span aria-hidden="true">&larr;</span></button>
            <button onClick={() => setStart(mondayOf(today))} className="min-h-11 rounded-lg px-3 py-1.5 text-sm font-medium text-gray-700 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-1">This week</button>
            <button onClick={() => setStart(addDaysIso(start, 7))} className="min-h-11 min-w-11 rounded-lg px-2.5 py-1.5 text-sm text-gray-600 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-1" aria-label="Later week"><span aria-hidden="true">&rarr;</span></button>
          </div>
        </div>

        <div>
        <div role="alert">
          {error && <p className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>

        <div className="flex flex-col gap-4 lg:flex-row">
          <DropZone
            id="tray"
            date={null}
            onTap={tapTarget(null)}
            className="w-full flex-shrink-0 rounded-lg border border-gray-200 bg-gray-50 p-2 lg:w-60"
          >
            <UnscheduledCount count={tray.length} loading={loading} error={error} />
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-1">
              {tray.map((p) => (
                <Thumb key={p.id} piece={p} selected={selected === p.id} onSelect={() => setSelected(selected === p.id ? null : p.id)} />
              ))}
            </div>
            {tray.length === 0 && !loading && !error && (
              <p className="px-1 py-4 text-xs text-gray-600" onClick={tapTarget(null)}>
                No unscheduled posts to show. Posts you send to review from Quick Generate land here.
              </p>
            )}
          </DropZone>

          <div className="min-w-0 flex-1">
            <div role="status">
              {loading && (
                <p className="mb-3 flex items-center gap-2 text-sm text-gray-600">
                  <span aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-violet-200 border-t-violet-700 motion-reduce:animate-none" />
                  Loading the plan...
                </p>
              )}
            </div>
            <div className="space-y-3" aria-busy={loading}>
            {weekRows.map((monday) => {
              const week = weekFor(monday);
              return (
                <section key={monday} className="rounded-lg border border-gray-200 bg-white">
                  <header className="flex items-center justify-between border-b border-gray-100 px-3 py-2">
                    <h3 className="text-sm font-semibold text-gray-900">
                      {week ? `Week ${week.week_number}` : "No content week yet"}
                      <span className="ml-2 font-normal tabular-nums text-gray-600">{shortDate(monday)} to {shortDate(addDaysIso(monday, 6))}</span>
                    </h3>
                    {week && (
                      <Link href={`/review/${week.id}`} className="-my-2 inline-flex min-h-11 items-center rounded px-2 text-xs font-medium text-violet-800 underline-offset-2 hover:text-violet-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-1">Review this week</Link>
                    )}
                  </header>
                  <div className="grid grid-cols-1 sm:grid-cols-7">
                    {DAY_LABELS.map((day, i) => {
                      const date = addDaysIso(monday, i);
                      const dayPieces = byDate[date] || [];
                      return (
                        <DropZone
                          key={date}
                          id={date}
                          date={date}
                          onTap={tapTarget(date)}
                          className={`min-h-12 border-t border-gray-100 p-1.5 first:border-t-0 sm:min-h-24 sm:border-t-0 sm:border-l first:sm:border-l-0 focus-within:ring-2 focus-within:ring-inset focus-within:ring-violet-500 ${date === today ? "bg-violet-50" : ""} ${date < today ? "bg-gray-50" : ""} ${selected ? "cursor-pointer hover:bg-violet-50" : ""}`}
                        >
                          <p className={`mb-1 text-xs font-medium ${date === today ? "inline-flex rounded-md bg-violet-100 px-1.5 py-0.5 font-semibold text-violet-800" : "text-gray-600"}`} onClick={tapTarget(date)}>
                            {day} {shortDate(date)}
                          </p>
                          <div className="space-y-1.5">
                            {dayPieces.map((p) => (
                              <Thumb key={p.id} piece={p} selected={selected === p.id} onSelect={() => setSelected(selected === p.id ? null : p.id)} />
                            ))}
                          </div>
                        </DropZone>
                      );
                    })}
                  </div>
                </section>
              );
            })}
            <p className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-xs text-gray-600">
              <span className="inline-flex items-center"><span aria-hidden="true" className="mr-1.5 inline-block h-3 w-1 rounded-sm bg-green-500" />Approved</span>
              <span className="inline-flex items-center"><span aria-hidden="true" className="mr-1.5 inline-block h-3 w-1 bg-[repeating-linear-gradient(to_bottom,var(--color-gray-400)_0_3px,transparent_3px_5px)]" />Awaiting review</span>
              <span className="inline-flex items-center"><span aria-hidden="true" className="mr-1.5 inline-block h-3 w-1.5 rounded-sm bg-amber-500" />Changes requested</span>
            </p>
            </div>
          </div>
        </div>
        </div>
      </div>

      <DragOverlay>
        {dragging ? (
          <div className={`w-52 rounded-md border border-gray-200 ${EDGE[dragging.approval_status] || EDGE.pending} bg-white shadow-lg`}>
            <ThumbBody piece={dragging} />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
