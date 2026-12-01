/**
 * Visual style: Classic (the original navy-on-grey look) or Plate Rack
 * (bumper-plate colours, scoreboard type, squarer corners). The choice is
 * a device setting stored unprefixed, like the theme, and lands on
 * <html data-style> where index.css and the `plates:` variant read it.
 * Classic is the default: nothing is set until someone opts in.
 */
import { useSyncExternalStore } from 'react'

export type Style = 'classic' | 'plates'

const KEY = 'fit.style'
const listeners = new Set<() => void>()

export function getStyle(): Style {
  try {
    return localStorage.getItem(KEY) === 'plates' ? 'plates' : 'classic'
  } catch {
    return 'classic'
  }
}

/** Write the current style onto <html>. Called once at boot and on change. */
export function applyStyle(): void {
  const style = getStyle()
  if (style === 'plates') document.documentElement.dataset.style = 'plates'
  else delete document.documentElement.dataset.style
  for (const fn of listeners) fn()
}

export function setStyle(style: Style): void {
  try {
    if (style === 'classic') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, style)
  } catch {
    // storage unavailable — the choice still applies for this page
  }
  applyStyle()
}

export function subscribeStyle(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The current style, re-rendering when it changes. */
export function useStyle(): Style {
  return useSyncExternalStore(subscribeStyle, getStyle, () => 'classic')
}
