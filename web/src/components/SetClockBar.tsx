import {
  shownPhase,
  TARGET_STEP_SEC,
  type ClockPhase,
  type SetClock,
} from '../lib/setClock'
import { fmtSec } from '../lib/templates'
import { Button } from './cadence/Button'
import { IconButton } from './cadence/IconButton'
import { Progress } from './cadence/SessionBar'
import { IconMinus, IconPlus } from './shell/icons'

const PHASE_LABEL: Record<ClockPhase, string> = {
  idle: 'Ready',
  work: 'Set',
  rest: 'Rest',
}

const PHASE_INK: Record<ClockPhase, string> = {
  idle: 'text-ink-2',
  work: 'text-ember-strong',
  rest: 'text-sky-strong',
}

/**
 * The two clocks of a live session, side by side: the current set or rest
 * on the left, total session time on the right. Before the first set (and
 * after a long break) the left one reads Ready.
 */
export function LiveClocks({
  clock,
  now,
  startMs,
}: {
  clock: SetClock | undefined
  now: number
  startMs: number
}) {
  const phase = shownPhase(clock, now)
  const phaseTime = phase === 'idle' || !clock ? '–:––' : fmtSec((now - clock.since) / 1000)
  return (
    <div className="grid grid-cols-2 gap-3" role="group" aria-label="Session clocks">
      <div className="min-w-0" role="timer" aria-label={`${PHASE_LABEL[phase]} ${phaseTime}`}>
        <p className={`text-eyebrow uppercase ${PHASE_INK[phase]}`}>
          {PHASE_LABEL[phase]}
        </p>
        <p className={`text-numeric-lg tabular-nums ${phase === 'idle' ? 'text-ink-3' : PHASE_INK[phase]}`}>
          {phaseTime}
        </p>
      </div>
      <div className="min-w-0">
        <p className="text-eyebrow uppercase text-ink-2">Total</p>
        <p className="text-numeric-lg text-ink tabular-nums">
          {fmtSec((now - startMs) / 1000)}
        </p>
      </div>
    </div>
  )
}

/**
 * Under the session bar: how the rest is going against its target, the
 * set count, and Start set. A running set has no button: ticking the set
 * off is what ends it.
 */
export function PhaseStrip({
  clock,
  now,
  done,
  total,
  onStartSet,
}: {
  clock: SetClock | undefined
  now: number
  done: number
  total: number
  onStartSet: () => void
}) {
  const phase = shownPhase(clock, now)
  const sets = total > 0 ? `${done} of ${total} sets` : 'No sets yet'
  const restMs = clock && phase === 'rest' ? now - clock.since : 0
  const target = phase === 'rest' ? clock?.targetSec : undefined
  const reached = target != null && restMs >= target * 1000
  return (
    <div className="flex min-h-12 items-center gap-3 px-4 py-2">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {target != null && (
          <Progress
            value={restMs / (target * 1000)}
            tone="rest"
            label="Rest toward target"
          />
        )}
        <p className="truncate text-caption text-ink-2">
          {phase === 'work'
            ? `Tick the set off when you finish · ${sets}`
            : target != null
              ? `${reached ? 'Rest done' : `Target ${fmtSec(target)}`}${
                  clock?.name ? ` · ${clock.name}` : ''
                } · ${sets}`
              : sets}
        </p>
      </div>
      {phase !== 'work' && (
        <Button
          variant={reached ? 'primary' : 'tonal'}
          size="sm"
          onClick={onStartSet}
        >
          Start set
        </Button>
      )}
    </div>
  )
}

/** An exercise's rest target, stepped in 15 s. */
export function RestTarget({
  sec,
  onChange,
}: {
  sec: number
  onChange: (sec: number) => void
}) {
  return (
    <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Rest target">
      <IconButton
        size="sm"
        label="Shorter rest"
        onClick={() => onChange(sec - TARGET_STEP_SEC)}
      >
        <IconMinus className="h-4 w-4" />
      </IconButton>
      <span className="min-w-[68px] text-center text-caption text-ink-2 tabular-nums">
        Rest {fmtSec(sec)}
      </span>
      <IconButton
        size="sm"
        label="Longer rest"
        onClick={() => onChange(sec + TARGET_STEP_SEC)}
      >
        <IconPlus className="h-4 w-4" />
      </IconButton>
    </div>
  )
}
