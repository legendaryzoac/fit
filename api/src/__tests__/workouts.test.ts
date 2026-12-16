import { describe, expect, it, vi } from 'vitest'

vi.mock('../db', () => ({ TABLE_NAME: 'test', ddb: { send: vi.fn() } }))

const { parseWorkout } = await import('../workouts')

const base = {
  id: 'w1',
  start: '2026-12-01T10:00:00.000Z',
  kind: 'strength',
  weightUnit: 'lb',
  exercises: [],
}

describe('parseWorkout timing fields', () => {
  it('keeps set and rest times on sets', () => {
    const w = parseWorkout({
      ...base,
      exercises: [
        { name: 'Bench press', sets: [{ weight: 185, reps: 5, setSec: 31.6, restSec: 150 }] },
      ],
    })
    expect(w?.exercises[0].sets[0]).toMatchObject({ setSec: 32, restSec: 150 })
  })

  it('drops timing that is not a sane number of seconds', () => {
    const w = parseWorkout({
      ...base,
      exercises: [{ name: 'Bench press', sets: [{ reps: 5, setSec: -4, restSec: 'x' }] }],
    })
    const set = w?.exercises[0].sets[0]
    expect(set?.setSec).toBeUndefined()
    expect(set?.restSec).toBeUndefined()
  })

  it('keeps actual section times, including a section skipped at once', () => {
    const w = parseWorkout({
      ...base,
      kind: 'speed',
      intervals: [
        { label: 'Work', durationSec: 30 },
        { label: 'Rest', durationSec: 120, actualSec: 50 },
        { label: 'Rest', durationSec: 120, actualSec: 0 },
      ],
    })
    expect(w?.intervals).toEqual([
      { label: 'Work', durationSec: 30 },
      { label: 'Rest', durationSec: 120, actualSec: 50 },
      { label: 'Rest', durationSec: 120, actualSec: 0 },
    ])
  })

  it('takes up to 200 intervals for stopwatch splits', () => {
    const split = { label: 'Work', durationSec: 30 }
    expect(parseWorkout({ ...base, intervals: Array(200).fill(split) })).not.toBeNull()
    expect(parseWorkout({ ...base, intervals: Array(201).fill(split) })).toBeNull()
  })
})
