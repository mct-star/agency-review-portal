/**
 * Per-stage wall-clock timings for a generation request.
 *
 * Each lap records the time since the previous lap, so a route that runs its
 * stages one after another reads as a list of where the seconds went.
 */
export interface StageTiming {
  stage: string;
  ms: number;
  detail?: string;
}

export interface StageTimer {
  /** Record the time since the previous lap (or the start) under this stage name. */
  lap(stage: string, detail?: string): void;
  /** Time one awaited step on its own, without moving the lap clock. */
  time<T>(stage: string, fn: () => Promise<T>, detail?: string): Promise<T>;
  summary(): { totalMs: number; stages: StageTiming[] };
}

export function createStageTimer(now: () => number = Date.now): StageTimer {
  const start = now();
  let last = start;
  const stages: StageTiming[] = [];
  const push = (stage: string, ms: number, detail?: string) =>
    stages.push(detail ? { stage, ms, detail } : { stage, ms });
  return {
    lap(stage, detail) {
      const t = now();
      push(stage, t - last, detail);
      last = t;
    },
    async time(stage, fn, detail) {
      const t = now();
      try {
        return await fn();
      } finally {
        push(stage, now() - t, detail);
      }
    },
    summary() {
      return { totalMs: now() - start, stages: [...stages] };
    },
  };
}
