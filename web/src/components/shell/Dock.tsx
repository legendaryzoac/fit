import type { ReactNode } from 'react'
import {
  IconLog,
  IconPause,
  IconPlan,
  IconPlay,
  IconSkip,
  IconToday,
  IconTrends,
} from './icons'
import { useStyle } from '../../lib/style'

export type DockTab = 'today' | 'log' | 'plan' | 'trends'
export type DockMode = 'tabs' | 'live' | 'timer'
export type TimerTone = 'effort' | 'rest' | 'caution' | 'neutral'

export interface DockLive {
  title: string
  sub: string
  onOpen: () => void
}

export interface DockTimer {
  label: string
  tone: TimerTone
  time: string
  paused: boolean
  onOpen: () => void
  /** Absent once the timer has finished — nothing left to pause. */
  onPauseToggle?: () => void
  onSkip?: () => void
}

const TABS: Array<{ value: DockTab; label: string; icon: ReactNode }> = [
  { value: 'today', label: 'Today', icon: <IconToday className="h-[22px] w-[22px]" /> },
  { value: 'log', label: 'Log', icon: <IconLog className="h-[22px] w-[22px]" /> },
  { value: 'plan', label: 'Plan', icon: <IconPlan className="h-[22px] w-[22px]" /> },
  { value: 'trends', label: 'Trends', icon: <IconTrends className="h-[22px] w-[22px]" /> },
]

const TONE: Record<TimerTone, string> = {
  effort: 'bg-ember-soft text-ember-strong',
  rest: 'bg-sky-soft text-sky-strong',
  caution: 'bg-amber-soft text-amber-strong',
  neutral: 'bg-surface-2 text-ink-2',
}

/** The strip's two faces crossfade in place; the hidden one ignores taps. */
function faceClass(active: boolean): string {
  return `motion-slow absolute inset-0 flex items-center transition-opacity ${
    active ? 'opacity-100' : 'pointer-events-none opacity-0'
  }`
}

/** Height of the strip a parked session adds on top of the tabs. Page
 * content pads its bottom by this much while the strip is up. */
export const DOCK_STRIP_PX = 52

/**
 * The floating bottom dock. The four tabs are always there. A session
 * running off-screen (a parked strength session, an interval timer) rides
 * on top of them as a slim strip, so getting back into it is one tap and
 * so is every other part of the app.
 */
export function Dock({
  tab,
  onTab,
  mode,
  live,
  timer,
  raised,
}: {
  tab: DockTab
  onTab: (t: DockTab) => void
  /** Which strip is up: none ('tabs'), the parked session or the timer. */
  mode: DockMode
  live?: DockLive
  timer?: DockTimer
  /** Lift above session sheets (z-50) so the tabs stay reachable. */
  raised?: boolean
}) {
  const activeIndex = Math.max(
    0,
    TABS.findIndex((t) => t.value === tab),
  )
  const parked = mode !== 'tabs'
  const plates = useStyle() === 'plates'

  return (
    <div
      // Plate Rack's dock is always the dark rack, whatever the page theme:
      // scoping the dark tokens here keeps every colour inside it in step.
      data-theme={plates ? 'dark' : undefined}
      className={`fixed inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))] ${
        raised ? 'z-[60]' : 'z-30'
      }`}
    >
      <div className="mx-auto max-w-column overflow-hidden rounded-xl bg-surface/90 shadow-float backdrop-blur-xl plates:bg-surface/95 plates:text-ink">
        {/* The parked session: grows out of the top of the dock */}
        <div
          className={`motion-slow grid transition-[grid-template-rows] ${
            parked ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
          }`}
        >
          <div className="min-h-0 overflow-hidden" aria-hidden={!parked}>
            <div
              className="relative border-b border-hairline"
              style={{ height: DOCK_STRIP_PX }}
            >
              {/* Live strength session parked off-screen */}
              <div
                aria-hidden={mode !== 'live'}
                className={`${faceClass(mode === 'live')} gap-2 pl-[18px] pr-2.5`}
              >
                <button
                  type="button"
                  onClick={live?.onOpen}
                  aria-label="Open the live session"
                  tabIndex={mode === 'live' ? 0 : -1}
                  className="pressable flex h-full min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span
                    aria-hidden="true"
                    className="animate-live h-2.5 w-2.5 shrink-0 rounded-pill bg-ember"
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-[15px] leading-5 font-semibold text-ink">
                      {live?.title}
                    </span>
                    <span className="truncate text-caption text-ink-2">
                      {live?.sub}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={live?.onOpen}
                  tabIndex={mode === 'live' ? 0 : -1}
                  className="pressable flex h-9 shrink-0 items-center rounded-pill bg-brand-soft px-3.5 text-caption font-semibold text-brand-strong plates:rounded-sm plates:bg-brand plates:text-on-brand"
                >
                  Resume
                </button>
              </div>

              {/* Interval timer running off-screen */}
              <div
                aria-hidden={mode !== 'timer'}
                className={`${faceClass(mode === 'timer')} gap-1 pl-[18px] pr-1.5`}
              >
                <button
                  type="button"
                  onClick={timer?.onOpen}
                  aria-label="Open the timer"
                  tabIndex={mode === 'timer' ? 0 : -1}
                  className="pressable flex h-full min-w-0 flex-1 items-center gap-3 text-left"
                >
                  {/* A long section name gives way; the countdown never does */}
                  <span
                    className={`inline-flex h-7 min-w-0 items-center gap-1.5 rounded-pill px-2.5 text-caption font-semibold ${
                      TONE[timer?.tone ?? 'neutral']
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-pill bg-current"
                    />
                    <span className="truncate">{timer?.label}</span>
                  </span>
                  <span className="shrink-0 text-numeric-lg text-ink">
                    {timer?.time}
                  </span>
                </button>
                {timer?.onPauseToggle && (
                  <button
                    type="button"
                    onClick={timer.onPauseToggle}
                    aria-label={timer.paused ? 'Resume' : 'Pause'}
                    tabIndex={mode === 'timer' ? 0 : -1}
                    className="pressable flex h-touch w-touch shrink-0 items-center justify-center rounded-pill bg-surface-2 text-ink"
                  >
                    {timer.paused ? <IconPlay /> : <IconPause />}
                  </button>
                )}
                {timer?.onSkip && (
                  <button
                    type="button"
                    onClick={timer.onSkip}
                    aria-label="Skip section"
                    tabIndex={mode === 'timer' ? 0 : -1}
                    className="pressable flex h-touch w-touch shrink-0 items-center justify-center rounded-pill text-ink-2"
                  >
                    <IconSkip />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <nav aria-label="Sections" className="h-dock">
          <div className="relative grid h-full w-full grid-cols-4">
            {/* One indicator, a column wide, slides by whole columns */}
            {plates ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-1/4 p-1.5 transition-transform duration-[320ms] ease-out"
                style={{ transform: `translateX(${activeIndex * 100}%)` }}
              >
                <div className="h-full w-full rounded-lg bg-brand" />
              </div>
            ) : (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 flex w-1/4 flex-col items-center justify-center gap-0.5 transition-transform duration-[320ms] ease-out"
                style={{ transform: `translateX(${activeIndex * 100}%)` }}
              >
                <div className="h-7 w-14 rounded-pill bg-brand-soft" />
                {/* Same stack as a tab, so the pill lands on the icon row */}
                <span className="invisible text-micro font-semibold">Today</span>
              </div>
            )}
            {TABS.map((t) => {
              const active = t.value === tab
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => onTab(t.value)}
                  aria-current={active ? 'page' : undefined}
                  className={`pressable relative z-10 flex h-full flex-col items-center justify-center gap-0.5 text-micro transition-colors duration-[200ms] ease-standard ${
                    active
                      ? plates
                        ? 'font-semibold text-on-brand'
                        : 'font-semibold text-brand-strong'
                      : 'text-ink-3'
                  }`}
                >
                  <span className="flex h-7 items-center justify-center">
                    {t.icon}
                  </span>
                  <span>{t.label}</span>
                </button>
              )
            })}
          </div>
        </nav>
      </div>
    </div>
  )
}
