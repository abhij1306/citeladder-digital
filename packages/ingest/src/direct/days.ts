import { addDays, LIMITS } from "@citeladder/core";
import { z } from "zod";
import { SourceTooLargeError } from "./http.ts";
import { definePull, smaller, type PulledRecords, type StreamPull } from "./stream.ts";

const rangeSchema = z.object({ since: z.iso.date(), until: z.iso.date() });
export type DayRange = z.infer<typeof rangeSchema>;

const dayStateSchema = z.object({
  todo: z.array(rangeSchema),
  from: z.iso.date().nullable(),
  to: z.iso.date().nullable(),
  step: z.number().int().positive(),
  next: z.string().nullable(),
});
type DayState = z.infer<typeof dayStateSchema>;

export type DayPage = { readonly pulled: readonly PulledRecords[]; readonly next: string | null };

const earlier = (left: string, right: string) => (left < right ? left : right);

export function planDays(
  previous: DayState | null,
  input: { readonly today: string; readonly step: number },
): DayState {
  const { today, step } = input;
  const start = addDays(today, -LIMITS.directBackfillDays);
  const recent = addDays(today, -LIMITS.directAdRecentDays);
  if (previous === null || previous.from === null || previous.to === null) {
    return { todo: [{ since: start, until: today }], from: null, to: null, step, next: null };
  }
  const since = earlier(recent, addDays(previous.to, -LIMITS.directAdRecentDays));
  const older = previous.from > start ? [{ since: start, until: addDays(previous.from, -1) }] : [];
  return { ...previous, todo: [{ since, until: today }, ...older], step, next: null };
}

export function newestWindow(range: DayRange, step: number): DayRange {
  const since = addDays(range.until, 1 - step);
  return { since: since > range.since ? since : range.since, until: range.until };
}

function finishWindow(state: DayState, window: DayRange): DayState {
  const [range, ...rest] = state.todo;
  if (range === undefined) return state;
  const left = window.since > range.since ? [{ since: range.since, until: addDays(window.since, -1) }] : [];
  return {
    ...state,
    todo: [...left, ...rest],
    from: state.from === null ? window.since : earlier(state.from, window.since),
    to: state.to === null || state.to < window.until ? window.until : state.to,
    next: null,
  };
}

export function dayPull(input: {
  readonly name: string;
  readonly today: string;
  readonly step: number;
  readonly read: (window: DayRange, next: string | null) => Promise<DayPage>;
}): StreamPull {
  return definePull({
    name: input.name,
    state: dayStateSchema,
    begin: (previous) => planDays(previous, input),
    page: async (state) => {
      const range = state.todo[0];
      if (range === undefined) return { pulled: [], state, done: true };
      const window = newestWindow(range, state.step);
      try {
        const page = await input.read(window, state.next);
        const after = page.next === null ? finishWindow(state, window) : { ...state, next: page.next };
        return { pulled: page.pulled, state: after, done: after.todo.length === 0 };
      } catch (error) {
        if (!(error instanceof SourceTooLargeError) || window.since === window.until) throw error;
        return { pulled: [], state: { ...state, step: smaller(state.step), next: null }, done: false };
      }
    },
  });
}
