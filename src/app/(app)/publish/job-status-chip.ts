/** Tone classes for a publishing job status chip. The status words themselves are shown unchanged. */
export function jobStatusChipClass(status: string, needsChecking: boolean): string {
  const base = "inline-block shrink-0 rounded-md px-2 py-0.5 text-xs font-medium first-letter:uppercase";
  if (needsChecking) return `${base} bg-amber-100 text-amber-900`;
  if (status === "published") return `${base} bg-emerald-100 text-emerald-800`;
  if (status === "failed") return `${base} bg-red-50 text-red-800`;
  if (["queued", "scheduled", "running"].includes(status)) return `${base} bg-violet-50 text-violet-900`;
  return `${base} bg-gray-100 text-gray-800`;
}
