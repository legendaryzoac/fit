// Open training: no block, a workout on demand. The digest has to tell the
// coach what is rested and what is short of its week, from timestamps.
import { describe, expect, it } from 'vitest'
import type { Mesocycle } from '../../mesocycle'
import { builtinReply } from '../builtin'
import { openTraining, readyMuscles, type OpenTraining } from '../open'
import { checkDayPlan } from '../plan'
import { prepare, stateBlock } from '../snapshot'
import type { AgentContext, AgentReply, AssistantBlock } from '../types'
import type { Api } from '../../api'
import { runTurn } from '../turn'
import { BLOCK, NOW, iso, makeCtx, recorder, strength } from './fixtures'

const DAY = 86_400_000

// NOW is Tuesday 07:30: Monday's push ended about 13 hours ago
const PUSH = strength(1, 'Push', [
  ['Bench press', 4, 185, 8],
  ['Incline dumbbell press', 3, 60, 10],
  ['Overhead press', 3, 115, 8],
  ['Triceps pushdown', 3, 60, 12],
])
const LEGS = strength(4, 'Legs', [
  ['Back squat', 4, 225, 6],
  ['Romanian deadlift', 3, 185, 8],
])
const PULL = strength(3, 'Pull', [
  ['Barbell row', 4, 155, 8],
  ['Lat pulldown', 3, 140, 10],
])

const noBlock = (over: Parameters<typeof makeCtx>[0] = {}) =>
  makeCtx({ mesos: [], workouts: [PUSH, PULL, LEGS], ...over })

const row = (open: OpenTraining | null, muscle: string) => {
  const m = open?.muscles.find((x) => x.muscle === muscle)
  if (!m) throw new Error(`no row for ${muscle}`)
  return m
}

describe('openTraining', () => {
  it('rests what Monday’s push trained and offers the rest on Tuesday', () => {
    const open = openTraining(noBlock())
    for (const m of ['chest', 'shoulders', 'triceps']) {
      expect(row(open, m)).toMatchObject({ ready: false, daysSince: 1 })
    }
    expect(row(open, 'chest').last).toMatchObject({
      weekday: 'mon',
      title: 'Push',
      exercises: ['Bench press', 'Incline dumbbell press'],
    })
    expect(row(open, 'chest').weekSets).toBe(7)
    for (const m of ['quads', 'hamstrings', 'back']) {
      expect(row(open, m).ready).toBe(true)
    }
    const ready = readyMuscles(open!).map((m) => m.muscle)
    expect(ready).not.toContain('chest')
    expect(ready).toContain('quads')
    expect(open?.lastSession).toMatchObject({ title: 'Push', weekday: 'mon', daysAgo: 1 })
  })

  it('counts from the last logged session when a day was skipped', () => {
    // Nothing logged Wednesday; now it is Thursday morning
    const open = openTraining(noBlock({ now: NOW + 2 * DAY }))
    expect(row(open, 'chest')).toMatchObject({ daysSince: 3, ready: true })
    expect(open?.lastSession).toMatchObject({ title: 'Push', daysAgo: 3 })
  })

  it('aims a focus muscle at its productive range and the rest at MEV', () => {
    const open = openTraining(noBlock(), ['biceps'])
    expect(row(open, 'biceps')).toMatchObject({
      focus: true,
      target: { min: 10, max: 18 },
    })
    expect(row(open, 'back')).toMatchObject({
      focus: false,
      target: { min: 10, max: 10 },
    })
    // Untrained focus outranks everything else that is ready
    expect(readyMuscles(open!)[0].muscle).toBe('biceps')
  })

  it('takes a muscle at its weekly maximum off the table', () => {
    const heavy = strength(3, 'Pull', [
      ['Barbell row', 13, 155, 8],
      ['Lat pulldown', 13, 140, 10],
    ])
    const open = openTraining(noBlock({ workouts: [PUSH, heavy, LEGS] }))
    expect(row(open, 'back')).toMatchObject({ weekSets: 26, room: 0, ready: false })
    expect(readyMuscles(open!).map((m) => m.muscle)).not.toContain('back')
  })

  it('stays out of the way while a block is running', () => {
    expect(openTraining(makeCtx())).toBeNull()
  })
})

describe('open_training in the snapshot', () => {
  it('is absent while a block has sessions left', () => {
    expect(prepare(makeCtx()).state.open_training).toBeUndefined()
  })

  it('is present once the block has run its course', () => {
    const finished: Mesocycle = { ...BLOCK, startDate: new Date(NOW - 40 * DAY).toISOString() }
    const { state } = prepare(makeCtx({ mesos: [finished] }))
    expect((state.readiness as { flags: string[] }).flags).toContain('block_finished')
    expect(state.open_training).toBeDefined()
  })

  it('carries the Tuesday picture in a compact form', () => {
    const { state } = prepare(noBlock({ openFocus: ['chest'] }))
    const open = state.open_training as {
      focus: string[]
      last_session: Record<string, unknown>
      muscles: Array<Record<string, unknown>>
      not_trained_in_4_weeks: string[]
    }
    expect(open.focus).toEqual(['chest'])
    expect(open.last_session).toMatchObject({ title: 'Push', weekday: 'mon', days_ago: 1 })
    const chest = open.muscles.find((m) => m.muscle === 'chest')
    expect(chest).toMatchObject({
      focus: true,
      ready: false,
      days_since: 1,
      week_sets: 7,
      target: '12-20',
      room: 15,
    })
    const quads = open.muscles.find((m) => m.muscle === 'quads')
    expect(quads).toMatchObject({ ready: true, days_since: 4, target: 8, room: 16 })
    expect(quads).not.toHaveProperty('focus')
    // Ready muscles lead the list
    expect(open.muscles[0].ready).toBe(true)
    expect(open.not_trained_in_4_weeks).toContain('calves')
    // It rides on every request, so it has to stay small
    expect(JSON.stringify(open).length).toBeLessThan(1600)
  })
})

const NO_TRIM = {
  keep_first_exercises: 0,
  drop_sets_per_exercise: 0,
  hold_load: false,
  swaps: [],
}

const composed = (exercises: Array<{ name: string; sets: number }>) => ({
  headline: 'Session',
  rationale: 'Composed.',
  items: [{ option_id: 'custom', note: '', trim: NO_TRIM }],
  custom_session: { title: 'Upper', exercises },
})

const check = (ctx: AgentContext, input: unknown) => {
  const prep = prepare(ctx)
  return checkDayPlan(input, ctx, prep.options, prep.catalog, 'live')
}

describe('a composed session and the 48-hour rule', () => {
  it('names a muscle trained inside 48 hours and leaves it in', () => {
    const out = check(
      noBlock(),
      composed([
        { name: 'Bench press', sets: 3 },
        { name: 'Incline dumbbell press', sets: 2 },
        { name: 'Barbell row', sets: 3 },
      ]),
    )
    expect(out.plan?.items[0]).toMatchObject({
      kind: 'custom',
      exercises: [
        { name: 'Bench press', sets: 3 },
        { name: 'Incline dumbbell press', sets: 2 },
        { name: 'Barbell row', sets: 3 },
      ],
    })
    // Once per muscle, only for the one that is not rested, and as a
    // warning: nothing was changed
    expect(out.adjustments).toEqual([])
    expect(out.warnings).toEqual([
      'Upper: Chest was trained 14 hours ago (Push) and has not had its 48 hours of rest.',
    ])
    expect(out.plan?.warnings).toEqual(out.warnings)
  })

  it('says nothing about rested muscles', () => {
    const out = check(noBlock(), composed([{ name: 'Back squat', sets: 3 }]))
    expect(out.warnings).toEqual([])
  })

  it('leaves a block’s composed session to the block', () => {
    const ctx = makeCtx({ workouts: [PUSH] })
    const out = check(ctx, composed([{ name: 'Bench press', sets: 3 }]))
    expect(out.warnings).toEqual([])
  })
})

describe('the built-in coach without a block', () => {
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
      items: Array<{ option_id: string }>
      custom_session: { title: string; exercises: Array<{ name: string; sets: number }> } | null
    }
  }
  const muscles = (ctx: AgentContext, rows: Array<{ name: string }>) =>
    rows.map((r) => ctx.lookup(r.name))

  it('rests Monday’s push on Tuesday and trains what was logged', () => {
    const ctx = noBlock()
    const plan = planOf(ask('Plan my day', ctx))
    const rows = plan.custom_session!.exercises
    for (const m of muscles(ctx, rows)) {
      expect(['chest', 'shoulders', 'triceps']).not.toContain(m)
    }
    // Logged lifts first, big muscles ahead of small
    expect(rows.slice(0, 3).map((r) => r.name)).toEqual([
      'Back squat',
      'Romanian deadlift',
      'Barbell row',
    ])
    expect(rows.length).toBeLessThanOrEqual(4)
    for (const r of rows) expect(r.sets).toBeGreaterThanOrEqual(2)
    expect(plan.rationale).toMatch(/Push was yesterday/)
    expect(plan.items.map((i) => i.option_id)).toEqual(['warmup', 'custom', 'cooldown', 'routine:sleep'])
    // The engine takes it as written: nothing capped, nothing unrested
    const out = check(ctx, plan)
    expect(out.errors).toEqual([])
    expect(out.adjustments).toEqual([])
    expect(out.warnings).toEqual([])
  })

  it('puts a focus muscle in, with a set more, even when time is short', () => {
    const ctx = noBlock({ openFocus: ['calves'] })
    const plan = planOf(ask('Only have 20 min, what should I do today?', ctx))
    const rows = plan.custom_session!.exercises
    expect(rows).toContainEqual({ name: 'Calf raise', sets: 4 })
    // 20 minutes is (20 - 5) / 3 = 5 sets, two lifts the floor
    expect(rows).toHaveLength(2)
    expect(rows.reduce((n, r) => n + r.sets, 0)).toBeLessThanOrEqual(5)
    expect(plan.rationale).toMatch(/Calves first/)
  })

  it('calls a rest day when nothing has had its 48 hours', () => {
    const everything = strength(1, 'Full body', [
      ['Bench press', 2, 185, 8],
      ['Barbell row', 2, 155, 8],
      ['Overhead press', 2, 115, 8],
      ['Face pull', 2, 40, 15],
      ['Shrug', 2, 135, 12],
      ['Dumbbell curl', 2, 30, 12],
      ['Triceps pushdown', 2, 60, 12],
      ['Back squat', 2, 225, 6],
      ['Leg curl', 2, 90, 12],
      ['Deadlift', 2, 275, 5],
      ['Calf raise', 2, 135, 12],
    ])
    const plan = planOf(ask('Plan my day', noBlock({ workouts: [everything] })))
    expect(plan.custom_session).toBeNull()
    expect(plan.headline).toMatch(/^Rest day/)
    expect(plan.rationale).toMatch(/48 hours/)
  })

  it('still runs a template the athlete names', () => {
    const plan = planOf(ask('Do the Upper day', noBlock()))
    expect(plan.custom_session).toBeNull()
    expect(plan.items.map((i) => i.option_id)).toContain('template:1')
  })
})

describe('what counts as rested', () => {
  const at = (hour: number) => {
    const d = new Date(NOW)
    d.setHours(hour, 0, 0, 0)
    return d.getTime()
  }

  it('takes the same time every other day, even an hour early', () => {
    // Sunday 18:00 to Tuesday 17:00 is 47 hours
    const sunday = strength(2, 'Upper', [['Bench press', 3, 185, 8]])
    const ctx = noBlock({ workouts: [sunday], now: at(17) })
    expect(row(openTraining(ctx), 'chest')).toMatchObject({ daysSince: 2, hoursSince: 47, ready: true })
    expect(check(ctx, composed([{ name: 'Bench press', sets: 3 }])).warnings).toEqual([])
  })

  it('does not take late one night and early two mornings later', () => {
    // Sunday 23:00 to Tuesday 07:30 is two calendar days but 33 hours
    const late = strength(2, 'Upper', [['Bench press', 3, 185, 8]], { start: iso(2, 23) })
    const ctx = noBlock({ workouts: [late] })
    expect(row(openTraining(ctx), 'chest')).toMatchObject({ daysSince: 2, ready: false })
    expect(check(ctx, composed([{ name: 'Bench press', sets: 3 }])).warnings).toHaveLength(1)
  })
})

describe('open_training stays small', () => {
  it('fits a heavy week with three focus muscles', () => {
    const lifts: Array<[string, number, number, number]> = [
      ['Bench press', 4, 185, 8],
      ['Barbell row', 4, 155, 8],
      ['Overhead press', 3, 115, 8],
      ['Face pull', 3, 40, 15],
      ['Shrug', 3, 135, 12],
      ['Dumbbell curl', 3, 30, 12],
      ['Triceps pushdown', 3, 60, 12],
      ['Back squat', 3, 225, 6],
      ['Leg curl', 3, 90, 12],
      ['Deadlift', 3, 275, 5],
      ['Calf raise', 3, 135, 12],
      ['Hip thrust', 3, 185, 10],
      ['Hanging leg raise', 3, 0, 12],
      ['Lat pulldown', 3, 140, 10],
      ['Incline dumbbell press', 3, 60, 10],
      ['Lateral raise', 3, 20, 15],
    ]
    const week = [3, 5, 7, 9, 12].map((d) => strength(d, 'Full body session', lifts))
    const { state } = prepare(
      noBlock({ workouts: week, openFocus: ['chest', 'back', 'biceps'] }),
    )
    const open = state.open_training as {
      muscles: Array<{ last?: { title?: string; exercises: string[] } }>
    }
    // The title is on last_session already; two exercises say enough
    for (const m of open.muscles) {
      expect(m.last?.title).toBeUndefined()
      expect(m.last?.exercises.length ?? 0).toBeLessThanOrEqual(2)
    }
    expect(JSON.stringify(open).length).toBeLessThan(2000)
  })
})

describe('the built-in coach, as reviewed', () => {
  const ask = (text: string, ctx: AgentContext): AgentReply => {
    const { state } = prepare(ctx)
    return builtinReply([
      { role: 'user', content: [{ type: 'text', text: stateBlock(state) }, { type: 'text', text }] },
    ])
  }
  const callsOf = (r: AgentReply) =>
    r.content.filter((b): b is Extract<AssistantBlock, { type: 'tool_use' }> => b.type === 'tool_use')
  const planOf = (r: AgentReply) =>
    callsOf(r).find((c) => c.name === 'set_day_plan')!.input as {
      rationale: string
      custom_session: { exercises: Array<{ name: string; sets: number }> } | null
    }
  const trains = (ctx: AgentContext, r: AgentReply) =>
    planOf(r).custom_session!.exercises.map((e) => ctx.lookup(e.name))

  const legsYesterday = () =>
    noBlock({
      workouts: [
        strength(1, 'Legs', [
          ['Back squat', 4, 225, 6],
          ['Romanian deadlift', 3, 185, 8],
        ]),
        PULL,
      ],
    })

  it('trains the muscles asked for today, rested or not, and does not save them', () => {
    const ctx = legsYesterday()
    const r = ask('I want to do legs today', ctx)
    expect(callsOf(r).some((c) => c.name === 'set_focus')).toBe(false)
    const muscles = trains(ctx, r)
    expect(muscles).toEqual(expect.arrayContaining(['quads', 'hamstrings']))
    for (const m of muscles) expect(['quads', 'hamstrings', 'glutes', 'calves']).toContain(m)
    expect(planOf(r).rationale).toMatch(/You asked for legs/)
  })

  it('says what the engine noted once the plan comes back with a warning', async () => {
    const api: Api = {
      get: async () => new Response('{}', { status: 404 }),
      send: async () => new Response('{}', { status: 404 }),
    }
    const out = await runTurn({
      api,
      history: [],
      text: 'I want to do legs today',
      ctx: legsYesterday(),
      effects: recorder(),
    })
    expect(out.rounds).toBe(2)
    expect(out.text).toMatch(/One thing to know: .*has not had its 48 hours/)
    expect(out.text).not.toMatch(/made one change/)
    const card = out.cards.find((c) => c.type === 'day-plan')
    expect(card?.type === 'day-plan' && card.plan.adjustments).toEqual([])
    expect(card?.type === 'day-plan' && card.plan.warnings?.length).toBeGreaterThan(0)
  })

  it('leaves sore legs out and says sore, not run down', () => {
    const ctx = noBlock()
    const r = ask('my legs are fried, what should I do today?', ctx)
    expect(callsOf(r)[0]).toMatchObject({ name: 'log_checkin' })
    for (const m of trains(ctx, r)) {
      expect(['quads', 'hamstrings', 'glutes', 'calves']).not.toContain(m)
    }
    expect(planOf(r).rationale).toMatch(/sore legs/)
    expect(planOf(r).rationale).toMatch(/You said you are sore/)
    expect(planOf(r).rationale).not.toMatch(/run down/)
  })

  it('keeps a bad back away from rows as well as hinges', () => {
    const ctx = noBlock()
    const muscles = trains(ctx, ask('my back hurts, what can I do today?', ctx))
    for (const m of muscles) {
      expect(['back', 'hamstrings', 'posterior chain']).not.toContain(m)
    }
  })

  it('names only what is resting, not what is full for the week', () => {
    const heavy = strength(3, 'Pull', [
      ['Barbell row', 13, 155, 8],
      ['Lat pulldown', 13, 140, 10],
    ])
    const r = ask('Plan my day', noBlock({ workouts: [PUSH, heavy, LEGS] }))
    const line = planOf(r).rationale
    expect(line).toMatch(/still resting/)
    expect(line).not.toMatch(/back/i)
  })

  it('holds a short session to the clock', () => {
    const plan = planOf(ask('I have 20 min, plan my day', noBlock()))
    const sets = plan.custom_session!.exercises.reduce((n, e) => n + e.sets, 0)
    expect(sets).toBeLessThanOrEqual(5)
  })

  describe('cardio in the morning, lifting at night', () => {
    const rope = {
      id: 'w-rope',
      start: iso(0, 6),
      end: iso(0, 7),
      kind: 'cardio' as const,
      title: 'Jump Rope',
      weightUnit: 'lb' as const,
      exercises: [],
    }
    const withRope = () => noBlock({ workouts: [PUSH, PULL, LEGS, rope] })

    it('still plans a lift once only cardio is logged', () => {
      for (const text of [
        'Build me a hypertrophy focused upper body workout for today.',
        "That's my cardio done, I want to do a strength workout too",
        'Will you not let me plan a workout on top of it?',
        'Plan my day',
      ]) {
        const r = ask(text, withRope())
        const plan = planOf(r) as ReturnType<typeof planOf> & { headline: string }
        expect(plan.headline).not.toBe('Training done')
        expect(plan.custom_session?.exercises.length).toBeGreaterThan(0)
        expect(plan.rationale).toMatch(/Jump Rope is already logged/)
      }
    })

    it('builds upper body from upper-body muscles', () => {
      const ctx = withRope()
      const r = ask('Build me a hypertrophy focused upper body workout for today.', ctx)
      for (const m of trains(ctx, r)) {
        expect(['chest', 'back', 'shoulders', 'biceps', 'triceps']).toContain(m)
      }
    })

    it('calls the day done once the lift is in too', () => {
      const lift = strength(0, 'Legs', [['Back squat', 3, 225, 6]], {
        start: iso(0, 5),
        end: iso(0, 6),
      })
      const r = ask('Plan my day', noBlock({ workouts: [PUSH, PULL, rope, lift] }))
      expect((planOf(r) as { headline?: string }).headline).toBe('Training done')
    })
  })
})
