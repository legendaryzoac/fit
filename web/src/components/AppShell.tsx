import { useEffect, useRef, useState } from 'react'
import type { Api } from '../lib/api'
import { useCheckins } from '../lib/checkins'
import { strapLinked, useMe } from '../lib/me'
import { maybeResumeLockScreen } from '../lib/lockScreen'
import {
  isInSession,
  isOverlay,
  requestMinimise,
  requestResume,
  subscribeInSession,
  subscribeOverlay,
} from '../lib/sessionBus'
import { fmtSec } from '../lib/templates'
import {
  getSetTimingPref,
  maybeAlertRest,
  shownPhase,
  SPLIT_LABEL,
} from '../lib/setClock'
import {
  loadDraft,
  loadTimerDraft,
  saveTimerDraft,
  skipSection,
  timerSnapshot,
} from '../lib/workouts'
import {
  Dock,
  DOCK_STRIP_PX,
  type DockLive,
  type DockMode,
  type DockTab,
  type DockTimer,
  type TimerTone,
} from './shell/Dock'
import { ConfirmDialog } from './shell/ConfirmDialog'
import { SettingsSheet } from './shell/SettingsSheet'
import { BugReportSheet } from './BugReportSheet'
import { TopBar } from './shell/TopBar'
import { Workouts, type WorkoutsTab } from './Workouts'

type Tab = DockTab

const WORKOUTS_TAB: Record<Tab, WorkoutsTab> = {
  today: 'today',
  log: 'history',
  plan: 'plan',
  trends: 'progress',
}

export function AppShell({
  api,
  email,
  demo = false,
  onSignOut,
}: {
  api: Api
  email: string
  demo?: boolean
  onSignOut: () => void
}) {
  // The WHOOP OAuth redirect (?whoop=connected|error) must land where its
  // result banner lives — Trends, which reads the query itself — not Today.
  const [tab, setTab] = useState<Tab>(() =>
    new URLSearchParams(window.location.search).has('whoop') ? 'trends' : 'today',
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [bugOpen, setBugOpen] = useState(false)
  // Owned by the shell so Today, the ledger and (eventually) the Recovery
  // tab all see the same check-ins.
  const { checkins, save: saveCheckin } = useCheckins(api)
  // Fetched once here; Today, the Log, Trends and Settings read the same
  // copy, so the strap-only parts of the app hide and show together.
  const linked = strapLinked(useMe(api))

  // Tab switches crossfade the content in; reduced motion skips it.
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = contentRef.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const anim = el.animate(
      [
        { opacity: 0, transform: 'translateY(4px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 200, easing: 'cubic-bezier(.2,0,0,1)' },
    )
    return () => anim.cancel()
  }, [tab])

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <TopBar demo={demo} onSettings={() => setSettingsOpen(true)} />

      {/* --dock-strip: the dock grows by a strip while a session is parked */}
      <main className="mx-auto flex max-w-column flex-col gap-4 px-gutter pt-3 pb-[calc(88px+var(--dock-strip,0px)+env(safe-area-inset-bottom))]">
        <div ref={contentRef} className="flex flex-col gap-4">
          {/* One Workouts instance stays mounted across all four tabs so
              drafts and caches survive tab hops. */}
          <Workouts
            api={api}
            tab={WORKOUTS_TAB[tab]}
            checkins={checkins}
            onSaveCheckin={saveCheckin}
            strapLinked={linked}
            demo={demo}
          />
        </div>
      </main>

      <ShellDock
        tab={tab}
        onTab={setTab}
        // The session opens over whichever tab is showing: with the tabs
        // always in reach, minimising it lands back where it was opened
        onOpen={requestResume}
      />

      <SettingsSheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        demo={demo}
        email={email}
        onSignOut={onSignOut}
        onExercises={() => {
          setSettingsOpen(false)
          setTab('plan')
        }}
        onReportBug={() => {
          setSettingsOpen(false)
          setBugOpen(true)
        }}
        api={api}
      />
      <BugReportSheet
        open={bugOpen}
        onClose={() => setBugOpen(false)}
        api={api}
        demo={demo}
        email={email}
      />
      <ConfirmDialog />
    </div>
  )
}

function toneFor(label: string): TimerTone {
  const l = label.toLowerCase()
  if (l.includes('work')) return 'effort'
  if (l.includes('rest')) return 'rest'
  if (l.includes('warm')) return 'caution'
  return 'neutral'
}

function togglePause(): void {
  const d = loadTimerDraft()
  if (!d || timerSnapshot(d, Date.now()).finished) return
  saveTimerDraft(
    d.paused
      ? {
          ...d,
          paused: false,
          startEpoch: Date.now(),
          skipOffsetMs: d.pausedElapsedMs,
        }
      : {
          ...d,
          paused: true,
          pausedElapsedMs: Date.now() - d.startEpoch + d.skipOffsetMs,
        },
  )
}

function skip(): void {
  const d = loadTimerDraft()
  if (!d) return
  saveTimerDraft(skipSection(d, Date.now()))
}

/**
 * The dock plus the state that picks its face. Owns the once-a-second
 * draft poll so the timer readout never re-renders the whole shell (and
 * whichever tab is open). Bus subscriptions flip the moment a flow
 * opens/closes; the poll catches draft changes inside the Workouts subtree.
 * Seed AFTER subscribing: on a reload with a live draft, Workouts' child
 * effect sets the bus before these effects run, so the initial state is
 * already stale by the time we get here.
 */
function ShellDock({
  tab,
  onTab,
  onOpen,
}: {
  tab: Tab
  onTab: (t: Tab) => void
  onOpen: () => void
}) {
  const [inSession, setInSession] = useState(false)
  const [overlay, setOverlay] = useState(false)
  const [live, setLive] = useState<Omit<DockLive, 'onOpen'> | null>(null)
  const [timer, setTimer] = useState<Omit<
    DockTimer,
    'onOpen' | 'onPauseToggle' | 'onSkip'
  > | null>(null)
  const [timerFinished, setTimerFinished] = useState(false)

  useEffect(() => {
    const un = subscribeInSession(() => setInSession(isInSession()))
    setInSession(isInSession())
    return un
  }, [])
  useEffect(() => {
    const un = subscribeOverlay(() => setOverlay(isOverlay()))
    setOverlay(isOverlay())
    return un
  }, [])

  useEffect(() => {
    const check = () => {
      const td = loadTimerDraft()
      const sd = td ? null : loadDraft()
      if (td) {
        const snap = timerSnapshot(td, Date.now())
        // A stopwatch split into Work and Rest shows the running split
        const split =
          snap.stopwatch && !snap.finished && getSetTimingPref()
            ? td.splits
            : undefined
        const label = snap.finished
          ? 'Done'
          : split
            ? SPLIT_LABEL[split.phase]
            : snap.stopwatch
              ? 'Elapsed'
              : (snap.section?.label ?? 'Work')
        setTimer({
          label,
          tone: snap.finished ? 'neutral' : toneFor(label),
          time: split
            ? fmtSec((snap.elapsedMs - split.sinceMs) / 1000)
            : snap.stopwatch
            ? fmtSec(snap.elapsedMs / 1000)
            : snap.finished
              ? fmtSec(td.done ? td.done.elapsedMs / 1000 : snap.totalSec)
              : fmtSec(Math.ceil(snap.remainingSec)),
          paused: td.paused,
        })
        setTimerFinished(snap.finished)
        setLive(null)
      } else if (sd) {
        const now = Date.now()
        maybeAlertRest(sd.clock, now)
        const phase = getSetTimingPref() ? shownPhase(sd.clock, now) : 'idle'
        const elapsed = (now - new Date(sd.start).getTime()) / 1000
        let done = 0
        let total = 0
        for (const ex of sd.exercises) {
          for (const s of ex.sets) {
            total += 1
            if (s.done) done += 1
          }
        }
        setLive({
          title: sd.title || 'Strength',
          sub:
            (phase !== 'idle' && sd.clock
              ? `${phase === 'rest' ? 'Resting' : 'Set'} ${fmtSec((now - sd.clock.since) / 1000)} · ${fmtSec(elapsed)} total`
              : fmtSec(elapsed)) + ` · ${done} of ${total} sets`,
        })
        setTimer(null)
      } else {
        setTimer(null)
        setLive(null)
      }
      // A reload mid-session lands here with a live draft but no gesture —
      // let the lock-screen widget try to come back up if it was on.
      if (td || sd) maybeResumeLockScreen()
    }
    check()
    const t = setInterval(check, 1000)
    // A session sheet opening or closing is when its draft is most likely
    // to have just changed (discarded, finished): read it now rather than
    // show the old one until the next tick
    const un = subscribeInSession(check)
    return () => {
      clearInterval(t)
      un()
    }
  }, [])

  // A session running off-screen rides on top of the tabs as a strip; on
  // screen (its sheet is open) it needs none.
  const mode: DockMode =
    timer && !inSession ? 'timer' : live && !inSession ? 'live' : 'tabs'

  // The page pads its bottom by the strip's height for as long as a
  // session exists, so the last row of any tab still scrolls clear of the
  // taller dock. Not only while the strip shows: opening the session hides
  // the strip, and a page that shrank under the sheet would come back
  // scrolled with its last row behind the strip.
  const strip = timer != null || live != null
  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--dock-strip', strip ? `${DOCK_STRIP_PX}px` : '0px')
    return () => {
      root.style.removeProperty('--dock-strip')
    }
  }, [strip])

  // Full-screen flows (live session, wizards) own the whole viewport —
  // the dock yields to their action bars.
  if (overlay) return null

  // Over a live session sheet the dock is raised above it; a tab tap parks
  // the session (it becomes the strip above the tabs) and then switches tab.
  const handleTab = (t: Tab) => {
    if (inSession) requestMinimise()
    onTab(t)
  }

  return (
    <Dock
      tab={tab}
      onTab={handleTab}
      raised={inSession}
      mode={mode}
      live={live ? { ...live, onOpen } : undefined}
      timer={
        timer
          ? {
              ...timer,
              onOpen,
              onPauseToggle: timerFinished ? undefined : togglePause,
              onSkip: timerFinished ? undefined : skip,
            }
          : undefined
      }
    />
  )
}
