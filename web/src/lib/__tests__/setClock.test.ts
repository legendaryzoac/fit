import { describe, expect, it } from 'vitest'
import {
  averageRest,
  checkSet,
  closeSplits,
  restAlertDue,
  shownPhase,
  startSet,
  toggleSplit,
  withActuals,
  withoutTiming,
  workRestTotals,
  type SetClock,
} from '../setClock'
import {
  backSection,
  creditTo,
  skipSection,
  type TimerDraft,
} from '../workouts'

const S = 1000

describe('the set/rest clock', () => {
  it('times a set from Start set and carries the rest before it', () => {
    const resting: SetClock = { phase: 'rest', since: 0, targetSec: 90 }
    const working = startSet(resting, 95 * S)
    expect(working).toEqual({ phase: 'work', since: 95 * S, restBeforeSec: 95 })
    const { clock, timing } = checkSet(working, 135 * S, 120)
    expect(timing).toEqual({ setSec: 40, restSec: 95 })
    expect(clock).toEqual({ phase: 'rest', since: 135 * S, targetSec: 120 })
  })

  it('measures rest check to check when Start set is never tapped', () => {
    const resting: SetClock = { phase: 'rest', since: 0 }
    expect(checkSet(resting, 150 * S, 90).timing).toEqual({ restSec: 150 })
  })

  it('records nothing for the first set of the session without Start set', () => {
    expect(checkSet(undefined, 10 * S, 90).timing).toEqual({})
  })

  it('times the first set when Start set was tapped, with no rest', () => {
    const working = startSet(undefined, 0)
    expect(working.restBeforeSec).toBeUndefined()
    expect(checkSet(working, 30 * S, 90).timing).toEqual({ setSec: 30 })
  })

  it('gives no times to sets ticked off in quick succession', () => {
    const resting: SetClock = { phase: 'rest', since: 100 * S }
    expect(checkSet(resting, 102 * S, 90).timing).toEqual({})
  })

  it('treats a rest over ten minutes as a break', () => {
    const resting: SetClock = { phase: 'rest', since: 0 }
    expect(shownPhase(resting, 599 * S)).toBe('rest')
    expect(shownPhase(resting, 601 * S)).toBe('idle')
    expect(checkSet(resting, 700 * S, 90).timing).toEqual({})
    expect(startSet(resting, 700 * S).restBeforeSec).toBeUndefined()
  })

  it('drops a set left running over ten minutes', () => {
    const working: SetClock = { phase: 'work', since: 0, restBeforeSec: 60 }
    expect(checkSet(working, 700 * S, 90).timing).toEqual({ restSec: 60 })
  })

  it('leaves a running set alone on a second Start set', () => {
    const working: SetClock = { phase: 'work', since: 5 * S }
    expect(startSet(working, 20 * S)).toBe(working)
  })

  it('strips timing from a copied set', () => {
    expect(withoutTiming({ weight: 100, reps: 5, setSec: 30, restSec: 90 })).toEqual({
      weight: 100,
      reps: 5,
    })
  })
})

describe('the rest alert', () => {
  const clock: SetClock = { phase: 'rest', since: 0, targetSec: 90 }

  it('is due once the target is reached', () => {
    expect(restAlertDue(clock, 89 * S, null)).toBe(false)
    expect(restAlertDue(clock, 90 * S, null)).toBe(true)
  })

  it('fires once per rest', () => {
    expect(restAlertDue(clock, 91 * S, 0)).toBe(false)
  })

  it('stays quiet when the target passed long ago', () => {
    expect(restAlertDue(clock, 200 * S, null)).toBe(false)
  })

  it('never fires during a set', () => {
    expect(restAlertDue({ phase: 'work', since: 0 }, 90 * S, null)).toBe(false)
  })
})

describe('stopwatch splits', () => {
  it('counts the time before the first toggle as work', () => {
    const s = toggleSplit(undefined, 60 * S)
    expect(s.phase).toBe('rest')
    expect(s.done).toEqual([{ label: 'Work', durationSec: 60 }])
  })

  it('closes the running split when the session ends', () => {
    let s = toggleSplit(undefined, 60 * S)
    s = toggleSplit(s, 90 * S)
    expect(closeSplits(s, 150 * S)).toEqual([
      { label: 'Work', durationSec: 60 },
      { label: 'Rest', durationSec: 30 },
      { label: 'Work', durationSec: 60 },
    ])
  })

  it('saves nothing when the toggle was never used', () => {
    expect(closeSplits(undefined, 150 * S)).toEqual([])
  })
})

describe('actual section times', () => {
  const base: TimerDraft = {
    kind: 'speed',
    sections: [
      { label: 'Work', durationSec: 30 },
      { label: 'Rest', durationSec: 120 },
      { label: 'Work', durationSec: 30 },
    ],
    startEpoch: 0,
    skipOffsetMs: 0,
    paused: false,
    pausedElapsedMs: 0,
  }

  it('records the plan for sections that ran their course', () => {
    const d = creditTo(base, 180 * S)
    expect(withActuals(d.sections, d.actualMs)).toEqual(base.sections)
  })

  it('records a rest cut short by a skip', () => {
    // 30 s of work, then 50 s into the rest the next set starts early
    const skipped = skipSection(base, 80 * S)
    // The last work set runs its full 30 s
    const d = creditTo(skipped, 180 * S)
    expect(withActuals(d.sections, d.actualMs)).toEqual([
      { label: 'Work', durationSec: 30 },
      { label: 'Rest', durationSec: 120, actualSec: 50 },
      { label: 'Work', durationSec: 30 },
    ])
  })

  it('adds a restarted section up', () => {
    // 20 s into the first set it restarts, then runs in full
    const restarted = backSection(base, 20 * S)
    const d = creditTo(restarted, 20 * S + 30 * S)
    expect(withActuals(d.sections, d.actualMs)[0]).toEqual({
      label: 'Work',
      durationSec: 30,
      actualSec: 50,
    })
  })

  it('gives sections never reached no time when a session ends early', () => {
    const d = creditTo(base, 10 * S)
    expect(withActuals(d.sections, d.actualMs)).toEqual([
      { label: 'Work', durationSec: 30, actualSec: 10 },
      { label: 'Rest', durationSec: 120, actualSec: 0 },
      { label: 'Work', durationSec: 30, actualSec: 0 },
    ])
  })

  it('leaves a session with nothing recorded as planned', () => {
    expect(withActuals(base.sections, undefined)).toEqual(base.sections)
  })
})

describe('session summaries', () => {
  const sets = [
    { reps: 5 },
    { reps: 5, setSec: 30, restSec: 120 },
    { reps: 5, setSec: 40, restSec: 150 },
  ]

  it('averages rest over the sets that have one', () => {
    expect(averageRest(sets)).toBe(135)
    expect(averageRest([{ reps: 5 }])).toBeNull()
  })

  it('totals work and rest', () => {
    expect(workRestTotals(sets)).toEqual({ workSec: 70, restSec: 270 })
    expect(workRestTotals([{ reps: 5 }])).toBeNull()
  })
})
