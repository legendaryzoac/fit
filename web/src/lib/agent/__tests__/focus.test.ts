// Focus without a block: what the athlete says they want to bring up is
// kept, checked, and editable later in settings.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../api'
import { builtinReply } from '../builtin'
import { prepare, stateBlock } from '../snapshot'
import { clearCoach, getFocus, setFocus } from '../store'
import { runTool } from '../tools'
import { runTurn } from '../turn'
import type { AgentReply, AssistantBlock } from '../types'
import { makeCtx, recorder } from './fixtures'

const run = (input: unknown, ctx = makeCtx({ mesos: [] })) => {
  const effects = recorder()
  const out = runTool('set_focus', input, ctx, prepare(ctx), effects, 'live')
  return { out, effects, body: JSON.parse(out.result) as Record<string, unknown> }
}

describe('set_focus', () => {
  it('saves up to three muscles and shows them as a card', () => {
    const { out, effects, body } = run({ muscles: ['Biceps', 'glutes'] })
    expect(out.isError).toBe(false)
    // An input to today's plan, like a check-in: turn.ts decides
    expect(out.followUp).toBe(true)
    expect(effects.focus).toEqual([['biceps', 'glutes']])
    expect(body).toMatchObject({ status: 'saved', focus: ['biceps', 'glutes'] })
    expect(out.card).toEqual({ type: 'focus', muscles: ['biceps', 'glutes'] })
  })

  it('rejects a muscle it does not know and lists the ones it does', () => {
    const { out, effects, body } = run({ muscles: ['biceps', 'forearms'] })
    expect(out.isError).toBe(true)
    expect(effects.focus).toEqual([])
    expect(String((body.errors as string[])[0])).toMatch(/forearms/)
    expect(body.valid).toEqual(expect.arrayContaining(['chest', 'quads', 'calves']))
  })

  it('keeps the first three of more and says so', () => {
    const { out, effects, body } = run({ muscles: ['chest', 'back', 'biceps', 'triceps'] })
    expect(out.isError).toBe(false)
    expect(out.followUp).toBe(true)
    expect(effects.focus).toEqual([['chest', 'back', 'biceps']])
    expect(String((body.engine_changes as string[])[0])).toMatch(/At most 3/)
  })

  it('clears the focus with an empty list', () => {
    const { out, effects, body } = run({ muscles: [] })
    expect(out.isError).toBe(false)
    expect(effects.focus).toEqual([[]])
    expect(body.status).toBe('cleared')
  })
})

describe('focus storage', () => {
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('round-trips, keeps three at most, and goes with the rest of the coach', () => {
    expect(getFocus()).toEqual([])
    setFocus(['back', 'back', 'biceps', 'calves', 'chest'])
    expect(getFocus()).toEqual(['back', 'biceps', 'calves'])
    setFocus([])
    expect(getFocus()).toEqual([])
    setFocus(['quads'])
    clearCoach()
    expect(getFocus()).toEqual([])
  })
})

describe('the built-in coach takes a stated priority as the focus', () => {
  const ask = (text: string, ctx = makeCtx({ mesos: [] })): AgentReply => {
    const { state } = prepare(ctx)
    return builtinReply([
      { role: 'user', content: [{ type: 'text', text: stateBlock(state) }, { type: 'text', text }] },
    ])
  }
  const calls = (r: AgentReply) =>
    r.content.filter((b): b is Extract<AssistantBlock, { type: 'tool_use' }> => b.type === 'tool_use')

  it('sets it with no block running', () => {
    const r = ask('I want to focus on my arms')
    expect(calls(r).map((c) => c.name)).toEqual(['set_focus'])
    expect(calls(r)[0].input).toEqual({ muscles: ['biceps', 'triceps'] })
  })

  it('sets it and plans with it when today is asked for too', () => {
    const r = ask('I want bigger calves, what should I train today?')
    expect(calls(r).map((c) => c.name)).toEqual(['set_focus', 'set_day_plan'])
    const plan = calls(r)[1].input as {
      custom_session: { exercises: Array<{ name: string; sets: number }> }
    }
    expect(plan.custom_session.exercises).toContainEqual({ name: 'Calf raise', sets: 4 })
  })

  it('leaves it to the block while one is running', () => {
    const r = ask('I want to focus on my arms', makeCtx())
    expect(calls(r).some((c) => c.name === 'set_focus')).toBe(false)
  })
})

describe('what reads as a focus', () => {
  const ask = (text: string, ctx = makeCtx({ mesos: [] })): AgentReply => {
    const { state } = prepare(ctx)
    return builtinReply([
      { role: 'user', content: [{ type: 'text', text: stateBlock(state) }, { type: 'text', text }] },
    ])
  }
  const focusOf = (r: AgentReply) =>
    r.content.find(
      (b): b is Extract<AssistantBlock, { type: 'tool_use' }> =>
        b.type === 'tool_use' && b.name === 'set_focus',
    )?.input.muscles

  it('needs a muscle right after the cue', () => {
    expect(focusOf(ask('I want bigger arms overall'))).toEqual(['biceps', 'triceps'])
    expect(focusOf(ask('I want to prioritise chest over everything else'))).toEqual(['chest'])
    expect(focusOf(ask('I want to get back into lifting and build my strength'))).toBeUndefined()
  })

  it('is not a sentence about being unable to focus, and still logs how they feel', () => {
    const r = ask("I can't focus today, my legs are fried")
    expect(focusOf(r)).toBeUndefined()
    expect(r.content.some((b) => b.type === 'tool_use' && b.name === 'log_checkin')).toBe(true)
  })

  it('is not a request for today', () => {
    expect(focusOf(ask('focus on legs today'))).toBeUndefined()
  })

  it('clears only when asked for no focus', () => {
    expect(focusOf(ask('no focus, keep it balanced'))).toEqual([])
  })

  it('logs a check-in said alongside it', () => {
    const r = ask('I want to bring up my chest, slept badly though')
    const names = r.content.flatMap((b) => (b.type === 'tool_use' ? [b.name] : []))
    expect(names).toEqual(['set_focus', 'log_checkin', 'set_day_plan'])
  })
})

describe('a focus in a live turn', () => {
  const use = (name: string, input: Record<string, unknown>): AssistantBlock => ({
    type: 'tool_use',
    id: `t-${name}`,
    name,
    input,
  })
  const scripted = (replies: AssistantBlock[][]): Api & { calls: number } => {
    let i = 0
    const api = {
      calls: 0,
      get: async () => new Response('{}', { status: 404 }),
      send: async () => {
        api.calls++
        const next = replies[i++] ?? [{ type: 'text', text: 'Done.' }]
        const stopReason = next.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
        return new Response(JSON.stringify({ content: next, stopReason }), { status: 200 })
      },
    }
    return api
  }
  const plan = {
    headline: 'Back and legs',
    rationale: 'Rested.',
    items: [
      {
        option_id: 'custom',
        note: '',
        trim: { keep_first_exercises: 0, drop_sets_per_exercise: 0, hold_load: false, swaps: [] },
      },
    ],
    custom_session: { title: 'Back and legs', exercises: [{ name: 'Barbell row', sets: 3 }] },
  }

  it('goes on to plan today when the focus came alone', async () => {
    const api = scripted([
      [{ type: 'text', text: 'Arms first.' }, use('set_focus', { muscles: ['biceps'] })],
      [use('set_day_plan', plan)],
    ])
    const out = await runTurn({
      api,
      history: [],
      text: 'I want bigger arms, what should I do today?',
      ctx: makeCtx({ mesos: [] }),
      effects: recorder(),
    })
    expect(api.calls).toBe(2)
    expect(out.cards.map((c) => c.type)).toEqual(['focus', 'day-plan'])
  })

  it('needs no second call when the plan came with it', async () => {
    const api = scripted([
      [
        { type: 'text', text: 'Arms first.' },
        use('set_focus', { muscles: ['biceps'] }),
        use('set_day_plan', plan),
      ],
    ])
    await runTurn({
      api,
      history: [],
      text: 'I want bigger arms, what should I do today?',
      ctx: makeCtx({ mesos: [] }),
      effects: recorder(),
    })
    expect(api.calls).toBe(1)
  })
})
