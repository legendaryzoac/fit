// A second lift on the same day: allowed when asked for, never on a muscle
// that was already trained today.

import { describe, expect, it } from 'vitest'
import type { Api } from '../../api'
import { builtinReply } from '../builtin'
import { liftedToday, trainedEarlier } from '../open'
import { checkDayPlan } from '../plan'
import { prepare, stateBlock } from '../snapshot'
import { runTurn } from '../turn'
import type { AgentContext, AgentReply, AssistantBlock } from '../types'
import { BLOCK, iso, makeCtx, recorder, strength } from './fixtures'

const NO_TRIM = {
  keep_first_exercises: 0,
  drop_sets_per_exercise: 0,
  hold_load: false,
  swaps: [],
}

/** Chest and triceps this morning (05:00, before the fixtures' 07:30). */
const morningPush = (extra: Parameters<typeof strength>[3] = {}) =>
  strength(
    0,
    'Push',
    [
      ['Bench press', 3, 185, 8],
      ['Incline dumbbell press', 3, 60, 10],
      ['Triceps pushdown', 3, 60, 12],
    ],
    { start: iso(0, 5), end: iso(0, 6), ...extra },
  )

const LEGS = strength(4, 'Legs', [
  ['Back squat', 3, 225, 6],
  ['Romanian deadlift', 3, 185, 8],
])

const noBlock = (over: Partial<AgentContext> = {}) =>
  makeCtx({ mesos: [], workouts: [morningPush(), LEGS], ...over })

const check = (ctx: AgentContext, input: unknown) => {
  const prep = prepare(ctx)
  return checkDayPlan(input, ctx, prep.options, prep.catalog, 'live')
}

const composed = (exercises: Array<{ name: string; sets: number }>) => ({
  headline: 'Session',
  rationale: 'Composed.',
  items: [{ option_id: 'custom', note: '', trim: NO_TRIM }],
  custom_session: { title: 'Evening', exercises },
})

describe('what counts as trained today', () => {
  it('lists the lifts logged today and the muscles they trained', () => {
    expect(liftedToday(noBlock())).toEqual({
      titles: ['Push'],
      muscles: ['chest', 'triceps'],
    })
    expect(liftedToday(makeCtx({ mesos: [], workouts: [LEGS] }))).toBeNull()
  })

  it('treats deadlifts and the hamstrings or glutes as the same muscles', () => {
    expect(trainedEarlier('posterior chain', ['hamstrings'])).toBe('hamstrings')
    expect(trainedEarlier('hamstrings', ['posterior chain'])).toBe('posterior chain')
    expect(trainedEarlier('quads', ['chest', 'triceps'])).toBeUndefined()
  })

  it('shows the coach what this morning’s lift trained', () => {
    const { state } = prepare(noBlock())
    const today = state.today as { trained: Array<{ title: string; muscles?: string[] }> }
    expect(today.trained).toEqual([
      expect.objectContaining({ title: 'Push', muscles: ['chest', 'triceps'] }),
    ])
  })
})

describe('the engine and a second lift', () => {
  it('drops what was trained this morning, keeps the rest and adds the caveats', () => {
    const out = check(
      noBlock(),
      composed([
        { name: 'Back squat', sets: 3 },
        { name: 'Bench press', sets: 3 },
        { name: 'Leg curl', sets: 3 },
      ]),
    )
    expect(out.errors).toEqual([])
    expect(out.plan?.items[0]).toMatchObject({
      kind: 'custom',
      exercises: [
        { name: 'Back squat', sets: 3 },
        { name: 'Leg curl', sets: 3 },
      ],
    })
    expect(out.adjustments).toEqual([
      'Evening: dropped Bench press; chest was already trained today (Push), and a muscle is trained once a day.',
    ])
    expect(out.warnings.join(' ')).toMatch(/Second lift today, after Push/)
    expect(out.warnings.join(' ')).toMatch(/rep or two more in the tank/)
  })

  it('refuses a session made only of what was already trained today', () => {
    const out = check(
      noBlock(),
      composed([
        { name: 'Bench press', sets: 3 },
        { name: 'Skullcrusher', sets: 3 },
      ]),
    )
    expect(out.plan).toBeNull()
    expect(out.errors[0]).toMatch(/already trained today \(Push\)/)
  })

  it('counts a morning RDL against an evening deadlift', () => {
    const hinge = strength(0, 'Hinge', [['Romanian deadlift', 3, 185, 8]], {
      start: iso(0, 5),
      end: iso(0, 6),
    })
    const out = check(
      makeCtx({ mesos: [], workouts: [hinge] }),
      composed([
        { name: 'Deadlift', sets: 2 },
        { name: 'Bench press', sets: 3 },
      ]),
    )
    expect(out.plan?.items[0]).toMatchObject({ exercises: [{ name: 'Bench press', sets: 3 }] })
  })

  it('says nothing extra on a day with no lift logged', () => {
    const out = check(
      makeCtx({ mesos: [], workouts: [LEGS] }),
      composed([{ name: 'Bench press', sets: 3 }]),
    )
    expect(out.adjustments).toEqual([])
    expect(out.warnings).toEqual([])
  })

  it('trims a block day to what is left, and leaves off one that is all repeats', () => {
    const upper = morningPush({ title: 'Upper A · wk 2', mesoId: 'meso-1', mesoDayIndex: 0 })
    const ctx = makeCtx({ workouts: [upper, ...makeCtx().workouts] })
    // Upper A: bench and pushdowns come out, the pulling and pressing stay
    const kept = check(ctx, {
      headline: 'Upper A',
      rationale: '',
      items: [{ option_id: 'block:0', note: '', trim: NO_TRIM }],
      custom_session: null,
    })
    const item = kept.plan?.items[0] as { exercises: Array<{ name: string }> }
    expect(item.exercises.map((e) => e.name)).toEqual([
      'Barbell row',
      'Overhead press',
      'Lat pulldown',
    ])
    expect(kept.adjustments).toHaveLength(2)

    const chestOnly = makeCtx({
      workouts: [upper],
      mesos: [
        {
          ...BLOCK,
          days: [{ label: 'Chest', weekday: 1, exercises: [{ name: 'Bench press', setCount: 3 }] }],
        },
      ],
    })
    const left = check(chestOnly, {
      headline: 'Chest',
      rationale: '',
      items: [{ option_id: 'block:0', note: '', trim: NO_TRIM }],
      custom_session: null,
    })
    expect(left.errors).toEqual([])
    expect(left.plan?.items).toEqual([])
    expect(left.adjustments).toEqual([
      'Chest: left off; everything it trains was already trained today.',
    ])
  })
})

describe('the built-in coach and a second lift', () => {
  const ask = (text: string, ctx: AgentContext): AgentReply => {
    const { state } = prepare(ctx)
    return builtinReply([
      { role: 'user', content: [{ type: 'text', text: stateBlock(state) }, { type: 'text', text }] },
    ])
  }
  const planOf = (r: AgentReply) => {
    const c = r.content.find(
      (b): b is Extract<AssistantBlock, { type: 'tool_use' }> =>
        b.type === 'tool_use' && b.name === 'set_day_plan',
    )
    if (!c) throw new Error('no day plan in the reply')
    return c.input as {
      headline: string
      rationale: string
      items: Array<{ option_id: string; trim?: { swaps: Array<{ from: string }> } }>
      custom_session: { exercises: Array<{ name: string; sets: number }> } | null
    }
  }
  const textOf = (r: AgentReply) =>
    r.content
      .filter((b): b is Extract<AssistantBlock, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .join(' ')
  const trains = (ctx: AgentContext, r: AgentReply) =>
    planOf(r).custom_session!.exercises.map((e) => ctx.lookup(e.name))

  it('builds legs for later after a morning chest and triceps session', () => {
    const ctx = noBlock()
    for (const text of ['I need to do legs later', 'legs workout tonight']) {
      const r = ask(text, ctx)
      const muscles = trains(ctx, r)
      expect(muscles).toEqual(expect.arrayContaining(['quads', 'hamstrings']))
      for (const m of muscles) expect(['chest', 'triceps']).not.toContain(m)
      expect(textOf(r)).toMatch(/Push is in, so this is a second lift/)
      const out = check(ctx, planOf(r))
      expect(out.errors).toEqual([])
      expect(out.adjustments).toEqual([])
      expect(out.warnings.join(' ')).toMatch(/Second lift today/)
    }
  })

  it('builds a workout when asked, without naming muscles', () => {
    const ctx = noBlock()
    for (const text of ['Build me a workout', 'Can I get another session in?']) {
      const r = ask(text, ctx)
      expect(planOf(r).headline).not.toBe('Training done')
      for (const m of trains(ctx, r)) expect(['chest', 'triceps']).not.toContain(m)
    }
  })

  it('never trains chest twice in a day, even when asked', () => {
    const ctx = noBlock()
    const r = ask('I want to do chest today', ctx)
    const plan = planOf(r)
    expect(plan.rationale).toMatch(/Chest was already trained today in Push/)
    for (const m of plan.custom_session?.exercises.map((e) => ctx.lookup(e.name)) ?? []) {
      expect(['chest', 'triceps']).not.toContain(m)
    }
  })

  it('still calls the day done when nothing more is asked for', () => {
    const r = ask('Plan my day', noBlock())
    expect(planOf(r).headline).toBe('Training done')
    expect(textOf(r)).toMatch(/second lift, ask for it/)
  })

  describe('with a block running', () => {
    // Upper A is Tuesday's block day; it was logged this morning
    const upperDone = () =>
      makeCtx({
        workouts: [
          morningPush({ title: 'Upper A · wk 2', mesoId: 'meso-1', mesoDayIndex: 0 }),
          ...makeCtx().workouts,
        ],
      })

    it('runs the next block day that leaves this morning’s muscles alone', () => {
      const ctx = upperDone()
      const r = ask('legs tonight', ctx)
      const plan = planOf(r)
      expect(plan.items.map((i) => i.option_id)).toContain('block:1')
      expect(plan.rationale).toMatch(/Lower A/)
      const out = check(ctx, plan)
      expect(out.errors).toEqual([])
      expect(out.warnings.join(' ')).toMatch(/Second lift today, after Upper A/)
    })

    it('composes legs instead of repeating chest when chest is asked for', () => {
      const ctx = upperDone()
      const r = ask('chest workout tonight', ctx)
      expect(planOf(r).rationale).toMatch(/Chest was already trained today in Upper A/)
      for (const m of trains(ctx, r)) expect(['chest', 'triceps']).not.toContain(m)
      expect(check(ctx, planOf(r)).errors).toEqual([])
    })
  })

  it('tells the athlete the caveats once the engine has checked the plan', async () => {
    const api: Api = {
      get: async () => new Response('{}', { status: 404 }),
      send: async () => new Response('{}', { status: 404 }),
    }
    const out = await runTurn({
      api,
      history: [],
      text: 'I need to do legs later',
      ctx: noBlock(),
      effects: recorder(),
    })
    const card = out.cards.find((c) => c.type === 'day-plan')
    expect(card?.type === 'day-plan' && card.plan.warnings?.join(' ')).toMatch(
      /Second lift today, after Push/,
    )
    expect(out.text).toMatch(/One thing to know/)
  })
})
