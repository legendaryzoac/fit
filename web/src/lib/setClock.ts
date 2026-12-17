// Set and rest timing for live sessions.
//
// A lifting session runs one clock with three phases: idle (before the first
// set, or after a long break), work (a set is under way) and rest (between
// sets). Ticking a set off ends it and starts rest; "Start set" ends rest.
// The clock is a timestamp, not a counter, so it survives a locked phone and
// a reload. It rides in the session draft and is stripped before saving;
// what is kept is each set's own setSec and restSec.
//
// The stopwatch timer (free cardio, free stretch) uses the split helpers at
// the bottom: a Work/Rest toggle that records splits on the timer's own
// clock, so paused time is never counted.

import { cue } from './cue'
import { isBarbellCompound } from './mesocycle'
import { storageKey } from './storage'
import type { IntervalSection, WorkoutKind, WorkoutSet } from './workouts'

export type ClockPhase = 'idle' | 'work' | 'rest'

export interface SetClock {
  phase: ClockPhase
  /** Epoch ms the phase began. */
  since: number
  /** Work: the rest that came before this set, to land on it when ticked. */
  restBeforeSec?: number
  /** Rest: the target for this rest, in seconds. */
  targetSec?: number
  /** Rest: the exercise whose set started it, which owns the target. */
  name?: string
}

/** A rest longer than this is a break (chat, bathroom), not rest. */
export const IDLE_AFTER_SEC = 600
/** A set longer than this was forgotten, not performed. */
export const MAX_SET_SEC = 600
/** Checks closer together than this are back-filling, not live sets. */
export const BACKFILL_MS = 5000

const secs = (ms: number) => Math.round(ms / 1000)

/** The phase to show: a rest that has run past the idle cut-off reads idle. */
export function shownPhase(clock: SetClock | undefined, now: number): ClockPhase {
  if (!clock) return 'idle'
  if (clock.phase === 'rest' && now - clock.since > IDLE_AFTER_SEC * 1000) {
    return 'idle'
  }
  return clock.phase
}

/** End rest (or idle) and start timing a set. A set already running stays. */
export function startSet(clock: SetClock | undefined, now: number): SetClock {
  if (clock?.phase === 'work') return clock
  const restMs = clock?.phase === 'rest' ? now - clock.since : null
  return {
    phase: 'work',
    since: now,
    ...(restMs != null &&
      restMs <= IDLE_AFTER_SEC * 1000 && { restBeforeSec: secs(restMs) }),
  }
}

/**
 * A set was ticked off: what it took and what came before it, and the rest
 * that starts now. With no Start set tap, rest is measured check to check.
 */
export function checkSet(
  clock: SetClock | undefined,
  now: number,
  targetSec: number,
  name?: string,
): { clock: SetClock; timing: Pick<WorkoutSet, 'setSec' | 'restSec'> } {
  const timing: Pick<WorkoutSet, 'setSec' | 'restSec'> = {}
  if (clock?.phase === 'work') {
    const setMs = now - clock.since
    if (setMs <= MAX_SET_SEC * 1000) timing.setSec = Math.max(1, secs(setMs))
    if (clock.restBeforeSec != null) timing.restSec = clock.restBeforeSec
  } else if (clock?.phase === 'rest') {
    const gap = now - clock.since
    if (gap >= BACKFILL_MS && gap <= IDLE_AFTER_SEC * 1000) {
      timing.restSec = secs(gap)
    }
  }
  return {
    clock: { phase: 'rest', since: now, targetSec, ...(name && { name }) },
    timing,
  }
}

/** A set's timing, dropped when it is unticked or copied to a new row. */
export function withoutTiming<T extends WorkoutSet>(s: T): T {
  const { setSec: _set, restSec: _rest, ...rest } = s
  return rest as T
}

// ---- rest targets ----

const TARGETS_KEY = 'fit.restTargets'
export const TARGET_STEP_SEC = 15
const MIN_TARGET_SEC = 15
const MAX_TARGET_SEC = 600

/** Sprints need full recovery; heavy barbell lifts more than the rest. */
export function defaultRestSec(name: string, kind: WorkoutKind): number {
  if (kind === 'speed') return 180
  return isBarbellCompound(name) ? 150 : 90
}

function loadTargets(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(storageKey(TARGETS_KEY)) ?? '{}')
  } catch {
    return {}
  }
}

export function restTargetSec(name: string, kind: WorkoutKind): number {
  const own = loadTargets()[name.trim().toLowerCase()]
  return typeof own === 'number' ? own : defaultRestSec(name, kind)
}

/** Save a lifter's own target for an exercise; returns what was stored. */
export function setRestTarget(name: string, sec: number): number {
  const clamped = Math.min(MAX_TARGET_SEC, Math.max(MIN_TARGET_SEC, sec))
  const all = loadTargets()
  all[name.trim().toLowerCase()] = clamped
  localStorage.setItem(storageKey(TARGETS_KEY), JSON.stringify(all))
  return clamped
}

// ---- the feature switch ----

const TIMING_KEY = 'fit.setTiming'

/**
 * Set and rest timing as a whole: the two clocks, Start set, rest targets,
 * stopwatch splits and actual section times. Off unless turned on in
 * settings; off, sessions run and save as they did before it existed.
 */
export function getSetTimingPref(): boolean {
  try {
    return localStorage.getItem(storageKey(TIMING_KEY)) === '1'
  } catch {
    return false
  }
}

export function setSetTimingPref(on: boolean): void {
  localStorage.setItem(storageKey(TIMING_KEY), on ? '1' : '0')
}

// ---- rest alert ----

const ALERTS_KEY = 'fit.restAlerts'
/** A target passed longer ago than this (an app reopened late) stays quiet. */
const ALERT_WINDOW_MS = 60_000

/** On unless turned off in settings; only ever heard with timing on. */
export function getRestAlertsPref(): boolean {
  try {
    return localStorage.getItem(storageKey(ALERTS_KEY)) !== '0'
  } catch {
    return true
  }
}

export function setRestAlertsPref(on: boolean): void {
  localStorage.setItem(storageKey(ALERTS_KEY), on ? '1' : '0')
}

let alertedSince: number | null = null

/** Whether a rest has just reached its target and has not alerted yet. */
export function restAlertDue(
  clock: SetClock | undefined,
  now: number,
  already: number | null,
): boolean {
  if (clock?.phase !== 'rest' || clock.targetSec == null) return false
  if (already === clock.since) return false
  const over = now - clock.since - clock.targetSec * 1000
  return over >= 0 && over <= ALERT_WINDOW_MS
}

/**
 * Beep and buzz once when rest reaches its target. Called about once a
 * second from both the app shell (foreground) and the lock-screen driver
 * (background); the module-level mark keeps it to one alert per rest.
 */
export function maybeAlertRest(clock: SetClock | undefined, now: number): void {
  if (!restAlertDue(clock, now, alertedSince)) return
  alertedSince = clock!.since
  if (getSetTimingPref() && getRestAlertsPref()) cue(2)
}

// ---- stopwatch splits ----

export type SplitPhase = 'work' | 'rest'

export interface Splits {
  phase: SplitPhase
  /** Timer-elapsed ms (pauses excluded) when this split began. */
  sinceMs: number
  done: IntervalSection[]
}

/** The most splits a session keeps; the API takes 200 intervals. */
export const MAX_SPLITS = 200

export const SPLIT_LABEL: Record<SplitPhase, string> = {
  work: 'Work',
  rest: 'Rest',
}

/** Close the running split and open the other phase. Before the first
 * toggle the whole session so far counts as work. */
export function toggleSplit(prev: Splits | undefined, elapsedMs: number): Splits {
  const s = prev ?? { phase: 'work', sinceMs: 0, done: [] }
  const sec = secs(elapsedMs - s.sinceMs)
  const done =
    sec >= 1 && s.done.length < MAX_SPLITS - 1
      ? [...s.done, { label: SPLIT_LABEL[s.phase], durationSec: sec }]
      : s.done
  return {
    phase: s.phase === 'work' ? 'rest' : 'work',
    sinceMs: elapsedMs,
    done,
  }
}

/** Every split including the running one, as saved with the session. */
export function closeSplits(s: Splits | undefined, elapsedMs: number): IntervalSection[] {
  if (!s) return []
  const sec = secs(elapsedMs - s.sinceMs)
  return sec >= 1 && s.done.length < MAX_SPLITS
    ? [...s.done, { label: SPLIT_LABEL[s.phase], durationSec: sec }]
    : s.done
}

// ---- planned sections: actual time spent ----

/** Planned sections with the time each actually took, where that differs
 * from the plan. A session ended early never reached its last sections:
 * they took no time at all. */
export function withActuals(
  sections: IntervalSection[],
  actualMs: (number | null)[] | undefined,
): IntervalSection[] {
  if (!actualMs) return sections
  return sections.map((s, i) => {
    const actualSec = Math.round((actualMs[i] ?? 0) / 1000)
    return actualSec === s.durationSec ? s : { ...s, actualSec }
  })
}

// ---- summaries ----

/** Average rest per set over the sets that have one, in seconds. */
export function averageRest(sets: WorkoutSet[]): number | null {
  const rests = sets.map((s) => s.restSec).filter((r): r is number => r != null)
  if (rests.length === 0) return null
  return Math.round(rests.reduce((a, b) => a + b, 0) / rests.length)
}

/** Total timed work and rest across a session, in seconds. */
export function workRestTotals(
  sets: WorkoutSet[],
): { workSec: number; restSec: number } | null {
  let workSec = 0
  let restSec = 0
  let any = false
  for (const s of sets) {
    if (s.setSec != null) {
      workSec += s.setSec
      any = true
    }
    if (s.restSec != null) {
      restSec += s.restSec
      any = true
    }
  }
  return any ? { workSec, restSec } : null
}
