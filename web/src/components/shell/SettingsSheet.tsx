import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { Api } from '../../lib/api'
import { confirm } from '../../lib/confirm'
import { lockScreenSupported } from '../../lib/lockScreen'
import {
  getRestAlertsPref,
  getSetTimingPref,
  setRestAlertsPref,
  setSetTimingPref,
} from '../../lib/setClock'
import { refreshMe, useMe } from '../../lib/me'
import {
  getThemePref,
  setThemePref,
  subscribeTheme,
  type ThemePref,
} from '../../lib/theme'
import { setStyle, useStyle, type Style } from '../../lib/style'
import { getUnitPref, setUnitPref, subscribeUnit, type WeightUnit } from '../../lib/units'
import { Banner } from '../cadence/Banner'
import { Button } from '../cadence/Button'
import { ListItem } from '../cadence/ListItem'
import { Switch } from '../cadence/Switch'
import { StatusPill } from '../cadence/StatusPill'
import { CoachSettings } from '../coach/CoachSettings'
import { LockScreenSwitch } from '../LockScreenSwitch'
import { Segment } from './Segment'
import { Sheet } from './Sheet'

const THEMES: Array<{ value: ThemePref; label: string }> = [
  { value: 'light', label: 'Dawn' },
  { value: 'dark', label: 'Dusk' },
  { value: 'auto', label: 'Auto' },
]

/** Plate Rack names the themes plainly; Classic keeps Dawn and Dusk. */
const PLATE_THEMES: Array<{ value: ThemePref; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'Auto' },
]

const STYLES: Array<{ value: Style; label: string }> = [
  { value: 'classic', label: 'Classic' },
  { value: 'plates', label: 'Plate Rack' },
]

const UNITS: Array<{ value: WeightUnit; label: string }> = [
  { value: 'lb', label: 'lb' },
  { value: 'kg', label: 'kg' },
]

function fmtDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

/** Connect / status / disconnect for the strap, as a Settings row. */
function StrapRow({ api }: { api: Api }) {
  // The shared profile: a disconnect here hides the strap cards on Today
  // and Trends the moment the refetch lands.
  const me = useMe()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refetch = useCallback(async () => {
    await refreshMe(api)
  }, [api])

  useEffect(() => {
    setError(null)
    void refetch()
  }, [refetch])

  async function connect() {
    setBusy(true)
    setError(null)
    try {
      const res = await api.get('/api/whoop/connect')
      const body = await res.json()
      if (!res.ok) throw new Error(body.error ?? `API responded ${res.status}`)
      window.location.assign(body.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start connect')
      setBusy(false)
    }
  }

  async function disconnect() {
    const ok = await confirm({ title: 'Disconnect the strap?', action: 'Disconnect' })
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      const res = await api.send('DELETE', '/api/whoop')
      if (!res.ok) throw new Error(`API responded ${res.status}`)
      await refetch()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disconnect')
    } finally {
      setBusy(false)
    }
  }

  const isError = me?.whoop.status === 'error'
  const isConnectedActive = !!me?.whoop.connected && !isError

  let caption = 'Loading'
  if (me) {
    if (isConnectedActive) {
      caption = me.whoop.lastSyncAt
        ? `Last synced ${fmtDay(me.whoop.lastSyncAt)}`
        : 'Nothing synced yet'
    } else if (isError) {
      caption = 'Needs attention'
    } else {
      caption = 'Not connected'
    }
  }

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        <div>
          <span className="text-body font-medium text-ink">Strap</span>
          <p className="text-caption text-ink-3">{caption}</p>
        </div>
        {me &&
          (isConnectedActive ? (
            <div className="flex items-center gap-2">
              <StatusPill tone="good" dot>
                Connected
              </StatusPill>
              <Button
                variant="ghost-danger"
                size="sm"
                disabled={busy}
                onClick={disconnect}
              >
                Disconnect
              </Button>
            </div>
          ) : (
            <Button variant="tonal" size="sm" disabled={busy} onClick={connect}>
              {isError ? 'Reconnect' : 'Connect'}
            </Button>
          ))}
      </div>
      {error && <Banner tone="error">{error}</Banner>}
    </>
  )
}

export function SettingsSheet({
  open,
  onClose,
  demo,
  email,
  onSignOut,
  onExercises,
  onReportBug,
  api,
}: {
  open: boolean
  onClose: () => void
  demo: boolean
  email: string
  onSignOut: () => void
  onExercises?: () => void
  onReportBug?: () => void
  api: Api
}) {
  const pref = useSyncExternalStore(subscribeTheme, getThemePref, getThemePref)
  const style = useStyle()
  const unit = useSyncExternalStore(subscribeUnit, getUnitPref, getUnitPref)

  return (
    <Sheet open={open} onClose={onClose} title="Settings">
      <p className="truncate text-caption text-ink-2">
        {demo ? 'Demo' : email}
      </p>
      {demo && <p className="text-caption text-ink-3">Changes stay in this browser.</p>}

      <div className="mt-6 flex items-center justify-between gap-4">
        <span className="text-body font-medium text-ink">Style</span>
        <Segment
          options={STYLES}
          value={style}
          onChange={setStyle}
          ariaLabel="Style"
        />
      </div>

      <div className="mt-6 h-px bg-hairline" />

      <div className="mt-6 flex items-center justify-between gap-4">
        <span className="text-body font-medium text-ink">Theme</span>
        <Segment
          options={style === 'plates' ? PLATE_THEMES : THEMES}
          value={pref}
          onChange={setThemePref}
          ariaLabel="Theme"
        />
      </div>

      <div className="mt-6 h-px bg-hairline" />

      <div className="mt-6 flex items-center justify-between gap-4">
        <span className="text-body font-medium text-ink">Units</span>
        <Segment
          options={UNITS}
          value={unit}
          onChange={setUnitPref}
          ariaLabel="Units"
        />
      </div>

      <div className="mt-6 h-px bg-hairline" />

      <div className="mt-6 flex flex-col gap-3">
        <TimingSwitches />
      </div>

      {lockScreenSupported() && (
        <>
          <div className="mt-6 h-px bg-hairline" />
          <div className="mt-6">
            <LockScreenSwitch />
          </div>
        </>
      )}

      <div className="mt-6 h-px bg-hairline" />

      <div className="mt-6 flex flex-col gap-3">{open && <StrapRow api={api} />}</div>

      <div className="mt-6 h-px bg-hairline" />

      <div className="mt-6">{open && <CoachSettings api={api} demo={demo} />}</div>

      <div className="mt-6 h-px bg-hairline" />

      <div className="mt-6 -mx-4">
        <ListItem
          title="Exercises"
          sub="Custom exercises and templates"
          chevron
          onClick={onExercises}
        />
        <ListItem
          title="Report a bug"
          sub="Something broken? Tell us what happened"
          chevron
          onClick={onReportBug}
        />
      </div>

      <div className="mt-6 h-px bg-hairline" />

      <button
        type="button"
        onClick={onSignOut}
        className="pressable mt-6 flex h-touch w-full items-center justify-center rounded-pill text-body font-semibold text-ink-2 hover:bg-surface-2"
      >
        {demo ? 'Exit demo' : 'Sign out'}
      </button>
    </Sheet>
  )
}

/**
 * Set and rest timing (off by default) and its rest alert (on once timing
 * is). The alert has its own switch; with timing off there is no rest to
 * alert on.
 */
function TimingSwitches() {
  const [timing, setTiming] = useState(getSetTimingPref)
  const [alerts, setAlerts] = useState(getRestAlertsPref)
  return (
    <>
      <Switch
        checked={timing}
        onChange={(next) => {
          setSetTimingPref(next)
          setTiming(next)
        }}
        label="Set and rest timing"
        help="Time sets, rests and timer splits"
      />
      <Switch
        checked={timing && alerts}
        disabled={!timing}
        onChange={(next) => {
          setRestAlertsPref(next)
          setAlerts(next)
        }}
        label="Rest alerts"
        help="Beep and buzz when rest reaches its target"
      />
    </>
  )
}
