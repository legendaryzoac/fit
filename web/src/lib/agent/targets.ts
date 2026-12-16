// Effort and rep targets on a session the coach composed. Normally the
// engine owns effort and load; when the athlete asks for a number ("keep
// RPE at 7", "sets of 10"), the coach writes it on each row and this turns
// it into the row's ghost: the RPE and reps as asked, and a weight moved
// from the last time the lift was logged to that effort and those reps.
//
// The load move is the one the block engine uses (PROGRESSION.md §7): a
// set of N reps at E reps in reserve is roughly an (N+E)-rep max, and
// each step of that max is a few percent of load.

import { isBodyweight } from '../exercises'
import { rirCoefficient } from '../mesocycle'
import type { WeightUnit } from '../units'
import type { Workout } from '../workouts'

export interface CoachTargets {
  rpe?: number
  reps?: number
  weight?: number
}

const KG_PER_LB = 0.45359237

/** A load change of more than this either way is a different lift, not
 * the same one at another effort: the row shows no weight instead. */
const MAX_CUT = 0.7
const MAX_RAISE = 1.1

/** Effort assumed for a logged set with no rating, as the block does. */
const UNRATED_RPE = 9

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null

/** What the coach asked for, inside the ranges a set can have. */
export function readTargets(
  raw: Record<string, unknown>,
): { rpe?: number; reps?: number; clamped: boolean } {
  const out: { rpe?: number; reps?: number; clamped: boolean } = { clamped: false }
  const rpe = num(raw.rpe)
  if (rpe != null && rpe > 0) {
    const v = Math.min(10, Math.max(5, Math.round(rpe * 2) / 2))
    if (v !== rpe) out.clamped = true
    out.rpe = v
  }
  const reps = num(raw.reps)
  if (reps != null && reps > 0) {
    const v = Math.min(30, Math.max(1, Math.round(reps)))
    if (v !== reps) out.clamped = true
    out.reps = v
  }
  return out
}

/** The heaviest logged set of a lift in its latest session, with the unit
 * it was logged in. */
function lastTopSet(
  name: string,
  workouts: Workout[],
): { weight: number; reps: number; rpe?: number; unit: WeightUnit } | null {
  const key = name.trim().toLowerCase()
  const newest = [...workouts].sort((a, b) => (a.start < b.start ? 1 : -1))
  for (const w of newest) {
    if (w.kind !== 'strength') continue
    const ex = w.exercises.find((e) => e.name.trim().toLowerCase() === key)
    if (!ex) continue
    let best: { weight: number; reps: number; rpe?: number } | null = null
    for (const s of ex.sets) {
      if (s.weight == null || s.weight <= 0 || s.reps == null || s.reps < 1) continue
      if (
        !best ||
        s.weight > best.weight ||
        (s.weight === best.weight && s.reps > best.reps)
      ) {
        best = { weight: s.weight, reps: s.reps, ...(s.rpe != null && { rpe: s.rpe }) }
      }
    }
    if (best) return { ...best, unit: w.weightUnit }
  }
  return null
}

/** A load in a real plate step for the unit. */
function snap(weight: number, unit: WeightUnit): number {
  const step = unit === 'kg' ? (weight >= 10 ? 2.5 : 1) : weight >= 25 ? 5 : 2.5
  return Math.max(step, Math.round(weight / step) * step)
}

/**
 * The row's targets: the RPE and reps the coach asked for, and the weight
 * that hits them from the lift's last session. No weight for a bodyweight
 * move, a lift with no logged weight, or a move too far from what was
 * logged to estimate.
 */
export function coachTargets(
  name: string,
  asked: { rpe?: number; reps?: number },
  workouts: Workout[],
  unit: WeightUnit,
): CoachTargets {
  const out: CoachTargets = {
    ...(asked.rpe != null && { rpe: asked.rpe }),
    ...(asked.reps != null && { reps: asked.reps }),
  }
  if (asked.rpe == null && asked.reps == null) return out
  if (isBodyweight(name)) return out
  const anchor = lastTopSet(name, workouts)
  if (!anchor) return out

  const anchorRir = Math.max(0, Math.min(5, 10 - (anchor.rpe ?? UNRATED_RPE)))
  const reps = asked.reps ?? anchor.reps
  const rir = asked.rpe != null ? 10 - asked.rpe : anchorRir
  const steps = anchor.reps + anchorRir - (reps + rir)
  const mult = Math.pow(1 + rirCoefficient(reps), steps)
  if (mult < MAX_CUT || mult > MAX_RAISE) return out

  const from =
    anchor.unit === unit
      ? anchor.weight
      : unit === 'kg'
        ? anchor.weight * KG_PER_LB
        : anchor.weight / KG_PER_LB
  out.weight = snap(from * mult, unit)
  // The weight was worked out for these reps, so they are the target too
  out.reps = reps
  return out
}

/** The card's line for a row: "185 × 10 @ RPE 7", "10 reps @ RPE 7". */
export function targetLine(t: CoachTargets, sets: number): string | undefined {
  if (t.rpe == null && t.reps == null) return undefined
  const effort = t.rpe != null ? ` @ RPE ${t.rpe}` : ''
  if (t.weight != null && t.reps != null) return `${t.weight} × ${t.reps}${effort}`
  if (t.reps != null) return `${sets}×${t.reps}${effort}`
  return `${sets} sets${effort}`
}
