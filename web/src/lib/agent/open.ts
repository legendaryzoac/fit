// Open training: no block running, and the athlete asks for a workout on
// whatever day suits them. The coach composes the session itself, so it
// needs the one thing a block would otherwise have decided: where each
// muscle stands. This is that digest, per muscle: when it was last
// trained and with what, its sets this week against a weekly target, the
// room left before MRV, and whether it has had the 48 hours it needs.
//
// A skipped day needs nothing here. Everything counts from what was
// logged, so a day with no session simply makes the next one more rested.

import { activeMeso, mesoOverdue, WEEKDAY_SHORT } from '../mesocycle'
import {
  landmarksFor,
  VOLUME_LANDMARKS,
  weeklySetsByMuscle,
} from '../progression'
import { localDay } from '../wellness'
import type { AgentContext } from './types'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** How far back a muscle's last session is looked for. */
const LOOKBACK_DAYS = 28
/** Rest a muscle needs between sessions before it is trained again. */
export const READY_HOURS = 48
/** Exercises named per muscle: enough to say what was done, no more. */
const MAX_EXERCISES = 3

/** Tags with no landmarks of their own: not hypertrophy targets. */
const UNTRACKED = new Set(['speed', 'power', 'full body', 'other'])

export interface OpenMuscle {
  muscle: string
  focus: boolean
  /** Local calendar days since it was last trained; null when not in the
   * lookback window. */
  daysSince: number | null
  /** Hours since that session started, for the readiness rule. */
  hoursSince: number | null
  last: {
    date: string
    weekday: string
    title: string
    exercises: string[]
  } | null
  /** Direct working sets in the trailing 7 days, as volume7d counts them. */
  weekSets: number
  /** Weekly set target: MAV range for focus muscles, MEV otherwise. */
  target: { min: number; max: number }
  /** Sets left this week before MRV. */
  room: number
  /** Rested 48 hours and with room left this week. */
  ready: boolean
}

export interface OpenTraining {
  focus: string[]
  /** The last strength session of any kind, for the rationale. */
  lastSession: { date: string; weekday: string; title: string; daysAgo: number } | null
  /** Ready first, each half ranked by byPriority. */
  muscles: OpenMuscle[]
}

/** Days between two instants counted in local calendar days. */
function calendarDays(fromMs: number, toMs: number): number {
  const a = new Date(fromMs)
  const b = new Date(toMs)
  return Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) -
      Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) /
      DAY,
  )
}

const weekdayOf = (ms: number) =>
  WEEKDAY_SHORT[(new Date(ms).getDay() + 6) % 7].toLowerCase()

/** How far below the bottom of its target a muscle sits this week. */
const gap = (m: OpenMuscle) => m.target.min - m.weekSets

/** Focus muscles first, then the furthest below target, then the longest
 * rested (never trained counts as longest). */
function byPriority(a: OpenMuscle, b: OpenMuscle): number {
  if (a.focus !== b.focus) return a.focus ? -1 : 1
  if (gap(a) !== gap(b)) return gap(b) - gap(a)
  return (b.hoursSince ?? Infinity) - (a.hoursSince ?? Infinity)
}

/**
 * Where each muscle stands for a session composed on demand, or null when
 * a block is running and has sessions left: then the block decides.
 */
export function openTraining(
  ctx: AgentContext,
  focus: string[] = [],
): OpenTraining | null {
  const meso = activeMeso(ctx.mesos)
  if (meso && !mesoOverdue(meso, ctx.now)) return null

  const wanted = focus.filter((m) => !UNTRACKED.has(m))
  const since = new Date(ctx.now - LOOKBACK_DAYS * DAY).toISOString()
  const until = new Date(ctx.now).toISOString()

  // Workouts arrive newest first, so the first hit per muscle is its last
  const last = new Map<string, { start: number; title: string; exercises: string[] }>()
  let lastSession: OpenTraining['lastSession'] = null
  for (const w of ctx.workouts) {
    if (w.kind !== 'strength' || w.start < since || w.start > until) continue
    const start = new Date(w.start).getTime()
    const title = w.title || 'Strength'
    if (!lastSession) {
      lastSession = {
        date: localDay(w.start),
        weekday: weekdayOf(start),
        title,
        daysAgo: calendarDays(start, ctx.now),
      }
    }
    const hit = new Map<string, string[]>()
    for (const e of w.exercises) {
      const m = ctx.lookup(e.name)
      if (!m || UNTRACKED.has(m) || last.has(m)) continue
      const names = hit.get(m) ?? []
      if (!names.includes(e.name)) names.push(e.name)
      hit.set(m, names)
    }
    for (const [m, exercises] of hit) {
      last.set(m, { start, title, exercises: exercises.slice(0, MAX_EXERCISES) })
    }
  }

  const weekly = weeklySetsByMuscle(ctx.workouts, ctx.lookup, ctx.now)
  const names = new Set<string>(wanted)
  for (const m of last.keys()) names.add(m)
  for (const m of Object.keys(weekly)) if (!UNTRACKED.has(m)) names.add(m)
  // Muscles the research gives a minimum to are worth naming even when
  // they have not been trained: that gap is the point
  for (const [m, marks] of Object.entries(VOLUME_LANDMARKS)) {
    if (marks.mev > 0) names.add(m)
  }

  const muscles = [...names].map((muscle): OpenMuscle => {
    const marks = landmarksFor(muscle)
    const isFocus = wanted.includes(muscle)
    const l = last.get(muscle)
    const weekSets = weekly[muscle] ?? 0
    const room = Math.max(0, marks.mrv - weekSets)
    const hoursSince = l ? Math.max(0, Math.round((ctx.now - l.start) / HOUR)) : null
    return {
      muscle,
      focus: isFocus,
      daysSince: l ? calendarDays(l.start, ctx.now) : null,
      hoursSince,
      last: l
        ? {
            date: localDay(new Date(l.start).toISOString()),
            weekday: weekdayOf(l.start),
            title: l.title,
            exercises: l.exercises,
          }
        : null,
      weekSets,
      target: isFocus
        ? { min: marks.mavLo, max: marks.mavHi }
        : { min: marks.mev, max: marks.mev },
      room,
      ready: room > 0 && (hoursSince == null || hoursSince >= READY_HOURS),
    }
  })
  muscles.sort((a, b) => Number(b.ready) - Number(a.ready) || byPriority(a, b))
  return { focus: wanted, lastSession, muscles }
}

/** The muscles a session could train today, best candidates first. */
export function readyMuscles(open: OpenTraining): OpenMuscle[] {
  return open.muscles.filter((m) => m.ready)
}

/**
 * The digest as the model reads it. Muscles nobody has trained in four
 * weeks collapse into one list; the rest carry only what differs from the
 * obvious (focus and last are left out when there is nothing to say).
 */
export function openTrainingState(open: OpenTraining): Record<string, unknown> {
  const rows = open.muscles.filter((m) => m.last || m.focus || m.weekSets > 0)
  const untrained = open.muscles.filter((m) => !rows.includes(m)).map((m) => m.muscle)
  return {
    ...(open.focus.length > 0 && { focus: open.focus }),
    last_session: open.lastSession
      ? {
          date: open.lastSession.date,
          weekday: open.lastSession.weekday,
          title: open.lastSession.title,
          days_ago: open.lastSession.daysAgo,
        }
      : null,
    muscles: rows.map((m) => ({
      muscle: m.muscle,
      ...(m.focus && { focus: true }),
      ready: m.ready,
      days_since: m.daysSince,
      week_sets: m.weekSets,
      target: m.target.min === m.target.max ? m.target.min : `${m.target.min}-${m.target.max}`,
      room: m.room,
      ...(m.last && {
        // days_since already dates it; the weekday is what a rationale cites
        last: {
          weekday: m.last.weekday,
          title: m.last.title,
          exercises: m.last.exercises,
        },
      }),
    })),
    ...(untrained.length > 0 && { not_trained_in_4_weeks: untrained }),
  }
}
