// Targets the athlete asks the coach for on a session it composes ("keep
// RPE at 7"): written on the rows, with a load the engine works out.

import { describe, expect, it } from 'vitest'
import { builtinReply, readSetTargets } from '../builtin'
import { checkDayPlan } from '../plan'
import { prepare, stateBlock } from '../snapshot'
import { coachTargets } from '../targets'
import type { AgentContext, AssistantBlock } from '../types'
import { makeCtx, strength } from './fixtures'

const NO_TRIM = {
  keep_first_exercises: 0,
  drop_sets_per_exercise: 0,
  hold_load: false,
  swaps: [],
}

// Fixture sets are logged at RPE 8
const LEGS = strength(4, 'Legs', [
  ['Back squat', 3, 225, 6],
  ['Romanian deadlift', 3, 185, 8],
])
const PUSH = strength(6, 'Push', [['Bench press', 3, 185, 8]])
const noBlock = (over: Partial<AgentContext> = {}) =>
  makeCtx({ mesos: [], workouts: [LEGS, PUSH], ...over })

const check = (ctx: AgentContext, input: unknown) => {
  const prep = prepare(ctx)
  return checkDayPlan(input, ctx, prep.options, prep.catalog, 'live')
}

const composed = (
  exercises: Array<{ name: string; sets: number; rpe: number | null; reps: number | null }>,
) => ({
  headline: 'Legs',
  rationale: 'Composed.',
  items: [{ option_id: 'custom', note: '', trim: NO_TRIM }],
  custom_session: { title: 'Legs', exercises },
})

describe('working out a load for an asked-for effort', () => {
  it('lightens the load for an easier effort at the same reps', () => {
    // 225 × 6 at RPE 8 is ~an 8RM; RPE 7 at 6 reps is one step lighter
    expect(coachTargets('Back squat', { rpe: 7 }, [LEGS], 'lb')).toEqual({
      rpe: 7,
      reps: 6,
      weight: 220,
    })
  })

  it('moves the load for more reps at the same effort', () => {
    const t = coachTargets('Back squat', { rpe: 8, reps: 10 }, [LEGS], 'lb')
    expect(t.reps).toBe(10)
    expect(t.weight).toBeLessThan(225)
    expect(t.weight! % 5).toBe(0)
  })

  it('gives no weight for a bodyweight move or a lift never logged', () => {
    expect(coachTargets('Pull-up', { rpe: 7 }, [LEGS], 'lb')).toEqual({ rpe: 7 })
    expect(coachTargets('Leg press', { rpe: 7, reps: 12 }, [LEGS], 'lb')).toEqual({
      rpe: 7,
      reps: 12,
    })
  })

  it('gives no weight when the jump is too far to estimate', () => {
    expect(coachTargets('Back squat', { rpe: 6, reps: 30 }, [LEGS], 'lb').weight).toBeUndefined()
  })

  it('converts a load logged in the other unit', () => {
    expect(coachTargets('Back squat', { rpe: 8 }, [LEGS], 'kg').weight).toBe(102.5)
  })
})

describe('the engine and asked-for targets', () => {
  it('puts the effort, reps and load on the rows and the card', () => {
    const out = check(
      noBlock(),
      composed([
        { name: 'Back squat', sets: 3, rpe: 7, reps: null },
        { name: 'Leg curl', sets: 3, rpe: 7, reps: 12 },
      ]),
    )
    expect(out.errors).toEqual([])
    expect(out.plan?.items[0]).toMatchObject({
      kind: 'custom',
      exercises: [
        { name: 'Back squat', sets: 3, rpe: 7, reps: 6, weight: 220, target: '220 × 6 @ RPE 7' },
        { name: 'Leg curl', sets: 3, rpe: 7, reps: 12, target: '3×12 @ RPE 7' },
      ],
    })
  })

  it('leaves rows without targets as they were', () => {
    const out = check(noBlock(), composed([{ name: 'Back squat', sets: 3, rpe: null, reps: null }]))
    expect(out.plan?.items[0]).toMatchObject({ exercises: [{ name: 'Back squat', sets: 3 }] })
    const row = (out.plan!.items[0] as { exercises: object[] }).exercises[0]
    expect(row).not.toHaveProperty('rpe')
    expect(row).not.toHaveProperty('target')
  })

  it('keeps targets inside what a set can be, and says so', () => {
    const out = check(noBlock(), composed([{ name: 'Leg curl', sets: 3, rpe: 12, reps: 50 }]))
    expect(out.plan?.items[0]).toMatchObject({ exercises: [{ rpe: 10, reps: 30 }] })
    expect(out.adjustments.join(' ')).toMatch(/RPE 5 to 10/)
  })

  it('shows the coach the targets on the saved plan, so a change keeps them', () => {
    const ctx = noBlock()
    const plan = check(ctx, composed([{ name: 'Back squat', sets: 3, rpe: 7, reps: null }])).plan!
    const { state } = prepare({ ...ctx, dayPlan: plan })
    const today = state.today as {
      plan: { items: Array<{ exercises?: Array<Record<string, unknown>> }> }
    }
    expect(today.plan.items[0].exercises?.[0]).toMatchObject({ rpe: 7, reps: 6 })
  })
})

describe('the built-in coach', () => {
  it('reads an effort or rep target from what was said', () => {
    expect(readSetTargets('build me a hypertrophy focused leg day, keeping rpe at 7')).toEqual({ rpe: 7 })
    expect(readSetTargets('legs at rpe 7.5, sets of 10')).toEqual({ rpe: 7.5, reps: 10 })
    expect(readSetTargets('leave two in the tank')).toEqual({ rpe: 8 })
    expect(readSetTargets('3 reps in reserve please')).toEqual({ rpe: 7 })
    expect(readSetTargets('legs today')).toEqual({})
  })

  it('writes the asked-for RPE on every row of the session it builds', () => {
    const ctx = noBlock()
    const { state } = prepare(ctx)
    const r = builtinReply([
      {
        role: 'user',
        content: [
          { type: 'text', text: stateBlock(state) },
          { type: 'text', text: 'Build me a hypertrophy focused leg day, keeping RPE at 7' },
        ],
      },
    ])
    const call = r.content.find(
      (b): b is Extract<AssistantBlock, { type: 'tool_use' }> =>
        b.type === 'tool_use' && b.name === 'set_day_plan',
    )
    const input = call!.input as {
      custom_session: { exercises: Array<{ rpe: number | null }> }
    }
    expect(input.custom_session.exercises.length).toBeGreaterThan(0)
    for (const e of input.custom_session.exercises) expect(e.rpe).toBe(7)
    const out = check(ctx, input)
    expect(out.errors).toEqual([])
    const rows = (out.plan!.items.find((i) => i.kind === 'custom') as {
      exercises: Array<{ rpe?: number }>
    }).exercises
    for (const e of rows) expect(e.rpe).toBe(7)
  })
})
