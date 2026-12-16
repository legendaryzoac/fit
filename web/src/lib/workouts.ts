import type { Api } from './api'
import type { SetClock, Splits } from './setClock'
import { storageKey } from './storage'
import { getUnitPref } from './units'

export type WorkoutKind = 'strength' | 'speed' | 'cardio' | 'recovery'

/** Recovery sub-type. Guided ones run a routine in the timer; the rest are
 * quick logs. Mirrors the server whitelist in api/src/workouts.ts. */
export type Modality =
  | 'stretch'
  | 'mobility'
  | 'foamroll'
  | 'breath'
  | 'cold'
  | 'sauna'
  | 'contrast'
  | 'walk'
  | 'massage'
  | 'other'

export interface RecoveryDose {
  tempC?: number
  rounds?: number
  region?: string
}

/** How it felt before/after, 1 (stiff) … 5 (loose). Kept apart from
 * WorkoutFeedback, whose enums the progression engine interprets. */
export interface RecoveryRating {
  pre?: number
  post?: number
}

export interface WorkoutSet {
  weight?: number
  reps?: number
  rpe?: number
  durationSec?: number
  distanceM?: number
  /** Recovery holds: which side (absent = bilateral). */
  side?: 'L' | 'R'
  /** Session-screen check-off state; stripped before the API sees it. */
  done?: boolean
  /** Live sessions: how long the set took, from Start set to its tick. */
  setSec?: number
  /** Live sessions: the rest before this set. */
  restSec?: number
}

export interface WorkoutExercise {
  name: string
  sets: WorkoutSet[]
}

export interface IntervalSection {
  label: string
  durationSec: number
  /** Saved sessions: what the section actually took, where that differs
   * from the plan (cut short by a skip, or restarted). */
  actualSec?: number
}

/** "How did it feel" — RP-style autoregulation input. */
export type DifficultyRating = 'easy' | 'right' | 'hard'
/** "How was the volume" for the muscle group this session. */
export type VolumeRating = 'low' | 'right' | 'high'

export interface MuscleFeedback {
  difficulty: DifficultyRating
  volume: VolumeRating
}

export interface WorkoutFeedback {
  overall?: DifficultyRating
  /** Keyed by muscle group (as resolved by the exercise lookup). */
  muscles: Record<string, MuscleFeedback>
}

export interface Workout {
  id: string
  start: string
  end?: string
  kind: WorkoutKind
  title?: string
  weightUnit: 'lb' | 'kg'
  notes?: string
  exercises: WorkoutExercise[]
  intervals?: IntervalSection[]
  linkedSessionSk?: string
  durationMin?: number
  distanceM?: number
  /** End-of-session ratings driving next-session recommendations. */
  feedback?: WorkoutFeedback
  /** Ties the workout to the mesocycle that prescribed it. */
  mesoId?: string
  /** Which microcycle day this session was (index into the meso's days). */
  mesoDayIndex?: number
  /** Recovery kind only. */
  modality?: Modality
  dose?: RecoveryDose
  rating?: RecoveryRating
  /** Whole-session CR-10 (0–10, half steps); load = rpe × minutes. */
  sessionRpe?: number
  updatedAt?: string
  /** Set when an edit changes start: tells the API to move, not duplicate. */
  previousStart?: string
  /** Live sessions the coach's day plan started. Client-only: it rides in
   * the draft so a reload keeps it, and is stripped before saving. */
  coach?: {
    /** Repeat last time's numbers: no progression is prescribed today. */
    holdLoad?: boolean
  }
  /** Live sessions: the set/rest clock. Client-only, like `coach`. */
  clock?: SetClock
}

/** Drop rows the lifter never filled in and strip client-only flags. */
export function finalizeWorkout(w: Workout): Workout {
  const { coach: _coach, clock: _clock, ...rest } = w
  return {
    ...rest,
    exercises: w.exercises
      .map((e) => ({
        ...e,
        sets: e.sets
          .filter(
            (s) =>
              s.weight != null ||
              s.reps != null ||
              s.durationSec != null ||
              s.distanceM != null,
          )
          .map(({ done: _done, ...rest }) => rest),
      }))
      .filter((e) => e.sets.length > 0),
  }
}

/** Set count and tonnage (weight × reps over every set that has both). */
export function workoutVolume(w: Workout): { sets: number; volume: number } {
  let sets = 0
  let volume = 0
  for (const e of w.exercises) {
    for (const s of e.sets) {
      sets++
      if (s.weight != null && s.reps != null) volume += s.weight * s.reps
    }
  }
  return { sets, volume }
}

export interface SessionRecord {
  sk: string
  sport?: string
  start: string
  end?: string
  timezoneOffset?: string
  strain?: number
  avgHr?: number
  maxHr?: number
  kilojoule?: number
  distanceM?: number
  zoneMin?: {
    z0?: number
    z1?: number
    z2?: number
    z3?: number
    z4?: number
    z5?: number
  }
  scoreState?: string
}

export function newWorkout(kind: WorkoutKind): Workout {
  return {
    id: crypto.randomUUID(),
    start: new Date().toISOString(),
    kind,
    weightUnit: getUnitPref(),
    exercises: [],
  }
}

// ---- active-session draft ----
// The in-progress workout survives phone locks and reloads at the gym.

const DRAFT_KEY = 'fit.activeWorkoutDraft'

export function loadDraft(): Workout | null {
  try {
    const raw = localStorage.getItem(storageKey(DRAFT_KEY))
    return raw ? (JSON.parse(raw) as Workout) : null
  } catch {
    return null
  }
}

export function saveDraft(workout: Workout | null): void {
  if (workout === null) localStorage.removeItem(storageKey(DRAFT_KEY))
  else localStorage.setItem(storageKey(DRAFT_KEY), JSON.stringify(workout))
}

// ---- interval-timer draft (speed/cardio sessions) ----

export interface TimerDraft {
  kind: WorkoutKind
  title?: string
  sections: IntervalSection[]
  startEpoch: number
  /** Skipped time gets added to real elapsed so sections jump forward. */
  skipOffsetMs: number
  paused: boolean
  pausedElapsedMs: number
  /** Set when a mesocycle cardio day started this timer — the saved
   * workout carries these so the meso's day tracking sees it. */
  mesoId?: string
  mesoDayIndex?: number
  /** Recovery timers: what kind of session this is (default 'stretch'). */
  modality?: Modality
  /** A warm-up started from inside a strength session: the strength draft
   * stays put and the ledger comes back when this timer ends. */
  resumeStrength?: boolean
  /** Set once the timer has ended (run out or ended early). The draft
   * stays until the session is saved or discarded, so closing the app on
   * the summary screen can't lose it. */
  done?: { elapsedMs: number; at: number }
  /** What has been entered on the summary screen so far. */
  summary?: TimerSummary
  /** Stopwatch timers: the Work/Rest splits, once the toggle is used. */
  splits?: Splits
  /** Planned timers: running time spent in each section, in ms, indexed
   * like `sections` (null where a section was never reached). */
  actualMs?: (number | null)[]
  /** Where the time credited to `actualMs` runs up to. */
  mark?: SectionMark
}

export interface SectionMark {
  index: number
  /** Timer-elapsed ms the credit has reached. */
  atMs: number
}

export interface TimerSummary {
  title?: string
  miles?: string
  notes?: string
  linkedSk?: string
  drills?: WorkoutExercise[]
  rpe?: number
  feel?: number
}

/**
 * Where a running timer draft stands at a wall-clock instant. Mirrors the
 * math inside IntervalSession so the resume bar and the lock-screen widget
 * tick in lockstep with the on-screen countdown.
 */
export interface TimerSnapshot {
  elapsedMs: number
  /** No sections — cardio stopwatch counting up. */
  stopwatch: boolean
  /** All sections exhausted (never true for a stopwatch). */
  finished: boolean
  /** Current section index, clamped to the last section once finished. */
  index: number
  section: IntervalSection | null
  next: IntervalSection | null
  /** Seconds left in the current section (0 once finished). */
  remainingSec: number
  totalSec: number
}

export function timerSnapshot(draft: TimerDraft, nowMs: number): TimerSnapshot {
  const elapsedMs = draft.done
    ? draft.done.elapsedMs
    : draft.paused
      ? draft.pausedElapsedMs
      : nowMs - draft.startEpoch + draft.skipOffsetMs
  const elapsedSec = elapsedMs / 1000
  let acc = 0
  const cumEnd = draft.sections.map((s) => (acc += s.durationSec))
  const stopwatch = draft.sections.length === 0
  const idx = cumEnd.findIndex((end) => elapsedSec < end)
  // An ended timer is finished wherever its clock stopped, stopwatch or not
  const finished = draft.done != null || (!stopwatch && idx === -1)
  const index =
    finished && !stopwatch && idx === -1
      ? draft.sections.length - 1
      : Math.max(idx, 0)
  return {
    elapsedMs,
    stopwatch,
    finished,
    index,
    section: draft.sections[index] ?? null,
    next: finished ? null : (draft.sections[index + 1] ?? null),
    remainingSec: finished || stopwatch ? 0 : cumEnd[index] - elapsedSec,
    totalSec: acc,
  }
}

/**
 * Credit the time run since the mark to the sections it was spent in, and
 * move the mark up to elapsedMs. A clock that went backwards (a restart)
 * credits nothing and just re-marks.
 */
export function creditTo(d: TimerDraft, elapsedMs: number): TimerDraft {
  const sections = d.sections
  if (sections.length === 0) return d
  const mark = d.mark ?? { index: 0, atMs: 0 }
  const actual = [...(d.actualMs ?? [])]
  while (actual.length < sections.length) actual.push(null)
  let i = mark.index
  let pos = mark.atMs
  if (elapsedMs >= pos) {
    let end = 0
    for (let k = 0; k <= i && k < sections.length; k++) {
      end += sections[k].durationSec * 1000
    }
    while (i < sections.length) {
      const upTo = Math.min(end, elapsedMs)
      actual[i] = (actual[i] ?? 0) + Math.max(0, upTo - pos)
      pos = upTo
      if (pos < end || i === sections.length - 1) break
      i += 1
      end += sections[i].durationSec * 1000
    }
  } else {
    i = timerSnapshot({ ...d, done: undefined, paused: true, pausedElapsedMs: elapsedMs }, 0).index
  }
  return { ...d, actualMs: actual, mark: { index: i, atMs: elapsedMs } }
}

/** Move the running clock so overall elapsed lands on targetMs. The jump
 * itself is never credited as time spent. */
function jumpTo(d: TimerDraft, elapsedMs: number, targetMs: number): TimerDraft {
  const credited = creditTo(d, elapsedMs)
  const moved = credited.paused
    ? { ...credited, pausedElapsedMs: targetMs }
    : {
        ...credited,
        skipOffsetMs: credited.skipOffsetMs + (targetMs - elapsedMs),
      }
  const index = timerSnapshot(
    { ...moved, done: undefined, paused: true, pausedElapsedMs: targetMs },
    0,
  ).index
  return { ...moved, mark: { index, atMs: targetMs } }
}

/** Jump to the start of the next section (no-op for stopwatch/finished). */
export function skipSection(d: TimerDraft, nowMs: number): TimerDraft {
  if (d.sections.length === 0 || d.done) return d
  const snap = timerSnapshot(d, nowMs)
  if (snap.finished) return d
  let end = 0
  for (let i = 0; i <= snap.index; i++) end += d.sections[i].durationSec
  return jumpTo(d, snap.elapsedMs, end * 1000)
}

/**
 * Restart the current section — or, within its first 3 seconds, go one
 * section back (music-player prev-track semantics). No-op for stopwatches.
 */
export function backSection(d: TimerDraft, nowMs: number): TimerDraft {
  if (d.sections.length === 0 || d.done) return d
  const snap = timerSnapshot(d, nowMs)
  let start = 0
  for (let i = 0; i < snap.index; i++) start += d.sections[i].durationSec
  // Never double-back on a finished timer: elapsed is past the last
  // section's END there, so the "first 3 seconds" test would pass for any
  // final section shorter than 3s and overshoot by a whole section.
  if (!snap.finished && snap.elapsedMs / 1000 - start <= 3 && snap.index > 0) {
    start -= d.sections[snap.index - 1].durationSec
  }
  return jumpTo(d, snap.elapsedMs, start * 1000)
}

const TIMER_KEY = 'fit.activeTimerDraft'

export function loadTimerDraft(): TimerDraft | null {
  try {
    const raw = localStorage.getItem(storageKey(TIMER_KEY))
    return raw ? (JSON.parse(raw) as TimerDraft) : null
  } catch {
    return null
  }
}

export function saveTimerDraft(draft: TimerDraft | null): void {
  if (draft === null) localStorage.removeItem(storageKey(TIMER_KEY))
  else localStorage.setItem(storageKey(TIMER_KEY), JSON.stringify(draft))
}

// ---- offline write queue ----
// Saves land here first; flush pushes them to the API and drops only entries
// the server can never accept (400/422 = malformed payload). Auth-expiry and
// transient statuses stay queued so a stale token never eats a workout.

const PENDING_KEY = 'fit.pendingWorkouts'
const CACHE_KEY = 'fit.workoutsCache'

export function loadPending(): Workout[] {
  try {
    return JSON.parse(localStorage.getItem(storageKey(PENDING_KEY)) ?? '[]')
  } catch {
    return []
  }
}

function savePending(list: Workout[]): void {
  localStorage.setItem(storageKey(PENDING_KEY), JSON.stringify(list))
}

export function enqueue(workout: Workout): void {
  const list = loadPending().filter((w) => w.id !== workout.id)
  list.push(workout)
  savePending(list)
}

export async function flushQueue(
  api: Api,
): Promise<{ flushed: number; remaining: number }> {
  const pending = loadPending()
  const remaining: Workout[] = []
  let flushed = 0
  for (const workout of pending) {
    try {
      const res = await api.send('POST', '/api/workouts', workout)
      // Drop only on hard validation errors — a malformed payload will never
      // succeed. Keep everything else queued: 401/403 (token to refresh),
      // 404/408/429 and 5xx (transient) all deserve a later retry.
      if (res.ok || res.status === 400 || res.status === 422) {
        flushed += res.ok ? 1 : 0
      } else {
        remaining.push(workout) // retryable — try again later
      }
    } catch {
      remaining.push(workout) // offline
    }
  }
  savePending(remaining)
  return { flushed, remaining: remaining.length }
}

// ---- read cache so the timeline renders offline ----

export function loadWorkoutCache(): Workout[] {
  try {
    return JSON.parse(localStorage.getItem(storageKey(CACHE_KEY)) ?? '[]')
  } catch {
    return []
  }
}

export function saveWorkoutCache(list: Workout[]): void {
  localStorage.setItem(storageKey(CACHE_KEY), JSON.stringify(list))
}
