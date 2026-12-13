import { describe, expect, it } from 'vitest'
import { checkBlock, mesoFromProposal } from '../block'
import { cardioForModel, cardioLine, checkCardio } from '../cardio'
import { makeCatalog } from '../catalog'
import { checkDayPlan } from '../plan'
import { prepare } from '../snapshot'
import { BLOCK, makeCtx, NOW } from './fixtures'

const steady = { warmup_min: 5, work_sec: 2400, rest_sec: 0, rounds: 1, cooldown_min: 5 }
const intervals = { warmup_min: 10, work_sec: 120, rest_sec: 90, rounds: 6, cooldown_min: 5 }
const row = (name: string, sets: number) => ({ name, sets })
const lift = (label: string, weekday: string, exercises: Array<{ name: string; sets: number }>) => ({
  label,
  weekday,
  kind: 'strength',
  exercises,
  cardio: null,
})
const run = (label: string, weekday: string, cardio: unknown) => ({
  label,
  weekday,
  kind: 'cardio',
  exercises: [],
  cardio,
})

describe('checkCardio', () => {
  it('builds a steady session named after the day', () => {
    const errors: string[] = []
    const out = checkCardio(steady, 'Easy run', errors, [])
    expect(errors).toEqual([])
    expect(out).toEqual([
      { label: 'Warm up', durationSec: 300 },
      { label: 'Easy run', durationSec: 2400 },
      { label: 'Cool down', durationSec: 300 },
    ])
    expect(cardioLine(out)).toBe('40 min steady · 5 min warm-up · 5 min cool-down')
  })

  it('builds intervals with rest between bouts, not after the last', () => {
    const out = checkCardio(intervals, 'Hills', [], [])
    expect(out.filter((s) => s.label === 'Work')).toHaveLength(6)
    expect(out.filter((s) => s.label === 'Rest')).toHaveLength(5)
    expect(cardioLine(out)).toBe('6 × 2 min / 1:30 rest · 10 min warm-up · 5 min cool-down')
  })

  it('round-trips through the model form', () => {
    expect(cardioForModel(checkCardio(steady, 'Recovery run', [], []))).toEqual(steady)
    expect(cardioForModel(checkCardio(intervals, 'Hills', [], []))).toEqual(intervals)
  })

  it('clamps what is out of range and refuses what is unusable', () => {
    const adjustments: string[] = []
    checkCardio({ ...intervals, rounds: 50 }, 'Track', [], adjustments)
    expect(adjustments.join(' ')).toMatch(/rounds set to 30/)

    const errors: string[] = []
    expect(checkCardio({ ...steady, work_sec: 0 }, 'Run', errors, [])).toEqual([])
    expect(checkCardio(null, 'Run', errors, [])).toEqual([])
    expect(checkCardio({ ...steady, work_sec: 7200, warmup_min: 20, cooldown_min: 20 }, 'Long', errors, [])).toEqual([])
    expect(errors).toHaveLength(3)
  })
})

describe('propose_block with cardio', () => {
  const ctx = makeCtx({ mesos: [] })
  const catalog = makeCatalog([])

  it('keeps cardio days out of the volume table and times them', () => {
    const { proposal, errors } = checkBlock(
      {
        name: 'Hybrid',
        weeks: 5,
        focus_muscles: [],
        days: [
          lift('Upper', 'mon', [row('bench', 3), row('Barbell row', 3)]),
          run('Easy run', 'tue', steady),
          lift('Lower', 'wed', [row('squat', 3), row('RDL', 3)]),
          run('Intervals', 'fri', intervals),
        ],
        rationale: 'Two lifts, two runs.',
        revise_active_block: false,
      },
      ctx,
      catalog,
    )
    expect(errors).toEqual([])
    expect(proposal?.days.map((d) => d.kind ?? 'strength')).toEqual([
      'strength',
      'cardio',
      'strength',
      'cardio',
    ])
    expect(proposal?.days.map((d) => d.weekday)).toEqual([0, 1, 2, 4])
    expect(proposal?.minutes[1]).toBe(50)
    expect(proposal?.volume.some((v) => v.muscle === 'chest')).toBe(true)
    expect(proposal?.revises).toBeUndefined()
    const meso = mesoFromProposal(proposal!, NOW)
    expect(meso.days[1].sections).toHaveLength(3)
  })

  it('sends a cardio day without a session back as an error', () => {
    const { proposal, errors } = checkBlock(
      {
        name: 'Hybrid',
        weeks: 5,
        focus_muscles: [],
        days: [lift('Upper', 'mon', [row('bench', 3)]), run('Run', 'tue', null)],
        rationale: '',
        revise_active_block: false,
      },
      ctx,
      catalog,
    )
    expect(proposal).toBeNull()
    expect(errors.join(' ')).toMatch(/no cardio plan/)
  })
})

describe('revising the running block', () => {
  const ctx = makeCtx()
  const catalog = makeCatalog([])
  const prep = prepare(ctx)

  it('shows the running block day by day in the tool form', () => {
    const block = prep.state.block as { days: Array<Record<string, unknown>> }
    expect(block.days[0]).toMatchObject({
      id: 'block:0',
      label: 'Upper A',
      weekday: 'tue',
      kind: 'strength',
      cardio: null,
    })
  })

  it('keeps the block id, start and logged weeks when saved', () => {
    const block = prep.state.block as { days: unknown[] }
    const { proposal, errors } = checkBlock(
      {
        name: 'Upper lower + run',
        weeks: 5,
        focus_muscles: ['chest'],
        days: [...block.days, run('Easy run', 'sat', steady)],
        rationale: 'Added an easy run on Saturday.',
        revise_active_block: true,
      },
      ctx,
      catalog,
    )
    expect(errors).toEqual([])
    expect(proposal?.revises).toEqual({ mesoId: 'meso-1', name: 'Upper lower', week: 2 })
    const meso = mesoFromProposal(proposal!, NOW, BLOCK)
    expect(meso.id).toBe(BLOCK.id)
    expect(meso.startDate).toBe(BLOCK.startDate)
    expect(meso.days).toHaveLength(3)
    expect(meso.days[2]).toMatchObject({ kind: 'cardio', weekday: 5 })
  })

  it('treats a revision with no running block as a new block', () => {
    const { proposal, adjustments } = checkBlock(
      {
        name: 'New',
        weeks: 4,
        focus_muscles: [],
        days: [lift('Full', 'mon', [row('squat', 3)])],
        rationale: '',
        revise_active_block: true,
      },
      makeCtx({ mesos: [] }),
      catalog,
    )
    expect(proposal?.revises).toBeUndefined()
    expect(adjustments.join(' ')).toMatch(/no running block/)
  })
})

describe('set_day_plan with a composed cardio session', () => {
  const ctx = makeCtx()
  const prep = prepare(ctx)
  const base = { headline: 'Run', rationale: '', custom_session: null }
  const noTrim = { keep_first_exercises: 0, drop_sets_per_exercise: 0, hold_load: false, swaps: [] }

  it('places it where the cardio item is', () => {
    const { plan, errors } = checkDayPlan(
      {
        ...base,
        items: [{ option_id: 'cardio', note: '', trim: noTrim }],
        custom_cardio: { title: 'Easy run', cardio: steady },
      },
      ctx,
      prep.options,
      prep.catalog,
      'live',
    )
    expect(errors).toEqual([])
    expect(plan?.items[0]).toMatchObject({ kind: 'cardio', title: 'Easy run', minutes: 50 })
  })

  it('refuses a cardio session nobody placed', () => {
    const { plan, errors } = checkDayPlan(
      { ...base, items: [], custom_cardio: { title: 'Easy run', cardio: steady } },
      ctx,
      prep.options,
      prep.catalog,
      'live',
    )
    expect(plan).toBeNull()
    expect(errors.join(' ')).toMatch(/custom_cardio was given/)
  })
})

describe('the built-in coach and a running block', () => {
  it('points a change request at the editor instead of building a new block', async () => {
    const { builtinReply } = await import('../builtin')
    const { stateBlock } = await import('../snapshot')
    const ctx = makeCtx()
    const out = builtinReply([
      {
        role: 'user',
        content: [
          { type: 'text', text: stateBlock(prepare(ctx).state) },
          { type: 'text', text: 'I want to change my current block.' },
        ],
      },
    ])
    const calls = out.content.filter((b) => b.type === 'tool_use')
    expect(calls.some((c) => 'name' in c && c.name === 'propose_block')).toBe(false)
    expect(JSON.stringify(out.content)).toMatch(/Edit block/)
  })
})
