// Focus without a block: what the athlete says they want to bring up is
// kept, checked, and editable later in settings.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { builtinReply } from '../builtin'
import { prepare, stateBlock } from '../snapshot'
import { clearCoach, getFocus, setFocus } from '../store'
import { runTool } from '../tools'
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
    expect(out.followUp).toBe(false)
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
