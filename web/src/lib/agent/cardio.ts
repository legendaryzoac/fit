// A cardio session as the coach writes it → the interval sections the timer
// runs. The model describes the shape (warm-up, work, rest, rounds,
// cool-down) rather than a raw section list, so a steady run and a set of
// sprints use one form and the engine can bound both.

import { planFromSections, totalSec } from '../templates'
import type { IntervalSection } from '../workouts'

/** The cardio spec in the tool's own field names. */
export interface CardioSpec {
  warmup_min: number
  work_sec: number
  rest_sec: number
  rounds: number
  cooldown_min: number
}

const LIMITS = {
  warmup_min: [0, 20],
  work_sec: [10, 7200],
  rest_sec: [0, 900],
  rounds: [1, 30],
  cooldown_min: [0, 20],
} as const

/** Longest cardio session the coach may write, warm-up to cool-down. */
export const MAX_CARDIO_MIN = 150

const NOT_WORK = /warm|cool|rest|recover/i

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null

/**
 * Validate a cardio spec and build its sections. A steady effort is one
 * round with no rest; its work section is named after the session so the
 * timer says "Easy run", not "Work".
 */
export function checkCardio(
  raw: unknown,
  where: string,
  errors: string[],
  adjustments: string[],
): IntervalSection[] {
  if (!isObject(raw)) {
    errors.push(
      `${where} is a cardio day but has no cardio plan. Give warmup_min, work_sec, rest_sec, rounds and cooldown_min.`,
    )
    return []
  }
  const spec = {} as CardioSpec
  for (const key of Object.keys(LIMITS) as Array<keyof CardioSpec>) {
    const [lo, hi] = LIMITS[key]
    const asked = num(raw[key])
    const value = Math.min(hi, Math.max(lo, asked ?? lo))
    if (key === 'work_sec' && (asked == null || asked < lo)) {
      errors.push(`${where}: work_sec must be at least ${lo} seconds.`)
      return []
    }
    if (asked != null && value !== asked) {
      adjustments.push(`${where}: ${key.replace('_', ' ')} set to ${value}.`)
    }
    spec[key] = value
  }
  // A name the reverse mapping would read as warm-up, rest or cool-down
  // ("Recovery run") is not used for the work section
  const steadyLabel = NOT_WORK.test(where) ? 'Steady' : where
  const out: IntervalSection[] = []
  if (spec.warmup_min > 0) {
    out.push({ label: 'Warm up', durationSec: spec.warmup_min * 60 })
  }
  for (let i = 0; i < spec.rounds; i++) {
    if (i > 0 && spec.rest_sec > 0) {
      out.push({ label: 'Rest', durationSec: spec.rest_sec })
    }
    out.push({ label: spec.rounds === 1 ? steadyLabel : 'Work', durationSec: spec.work_sec })
  }
  if (spec.cooldown_min > 0) {
    out.push({ label: 'Cool down', durationSec: spec.cooldown_min * 60 })
  }
  const minutes = totalSec(out) / 60
  if (minutes > MAX_CARDIO_MIN) {
    errors.push(
      `${where} runs ${Math.round(minutes)} minutes; keep a cardio session to ${MAX_CARDIO_MIN} or less.`,
    )
    return []
  }
  return out
}

/** Sections back to the spec, so the model can send a day back unchanged. */
export function cardioForModel(sections: IntervalSection[]): CardioSpec {
  const p = planFromSections(sections)
  // A steady session's work section carries the session's name, which
  // planFromSections does not recognise as work: it is the longest one.
  const other = sections.filter((s) => !NOT_WORK.test(s.label))
  const workSec =
    other.length > 0 ? Math.max(...other.map((s) => s.durationSec)) : p.workSec
  return {
    warmup_min: Math.round(p.warmupSec / 60),
    work_sec: workSec,
    rest_sec: p.restSec,
    rounds: Math.max(1, other.length),
    cooldown_min: Math.round(p.cooldownSec / 60),
  }
}

/** Whole minutes of a cardio session, at least one. */
export function cardioMinutes(sections: IntervalSection[]): number {
  return Math.max(1, Math.round(totalSec(sections) / 60))
}

/** "40 min steady" or "6 × 2:00 / 1:30 rest" for cards. */
export function cardioLine(sections: IntervalSection[]): string {
  if (sections.length === 0) return 'Open-ended, stopwatch'
  const spec = cardioForModel(sections)
  const clock = (s: number) =>
    s % 60 === 0 && s >= 60 ? `${s / 60} min` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  const main =
    spec.rounds === 1
      ? `${clock(spec.work_sec)} steady`
      : `${spec.rounds} × ${clock(spec.work_sec)}${spec.rest_sec > 0 ? ` / ${clock(spec.rest_sec)} rest` : ''}`
  const ends = [
    spec.warmup_min > 0 ? `${spec.warmup_min} min warm-up` : null,
    spec.cooldown_min > 0 ? `${spec.cooldown_min} min cool-down` : null,
  ].filter(Boolean)
  return [main, ...ends].join(' · ')
}
